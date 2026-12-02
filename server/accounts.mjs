import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const INITIAL_COINS = 200;
export const LOGIN_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME = /^[a-z0-9_-]{3,32}$/;
const deriveKey = promisify(scrypt);

export class AccountAdminError extends Error {}

function passwordCredential(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, digest: scryptSync(password, salt, 32).toString('hex') };
}

function sessionKey(token) {
  const match = typeof token === 'string' && /^([a-z0-9_-]{3,32})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  return { id: 'login:' + match[1], digest: createHash('sha256').update(match[2]).digest('hex') };
}

export class Accounts {
  constructor(file) {
    this.file = file;
    this.records = new Map();
    this.passwordChecks = 0;
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [id, rec] of Object.entries(raw)) {
        if (rec && typeof rec === 'object') {
          const carried = (rec.carried ?? 0) + (rec.basket > 0 ? rec.basket : 0);
          const { basket: _drop, ...clean } = rec;
          this.records.set(id, { ...clean, carried });
        }
      }
    }
  }

  open(key) {
    const id = createHash('sha256').update(key).digest('hex');
    if (!this.records.has(id)) {
      this.write(id, { balance: INITIAL_COINS, carried: 0 });
    }
    return id;
  }

  resume(key) {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return null;
    const id = createHash('sha256').update(key).digest('hex');
    return this.records.has(id) ? id : null;
  }

  register(name, verifier) {
    if (!USERNAME.test(name) || !/^[a-f0-9]{64}$/.test(verifier)) {
      throw new Error('Invalid account seed');
    }
    const id = 'login:' + name;
    if (!this.records.has(id)) {
      this.write(id, { balance: INITIAL_COINS, carried: 0, verifier });
    }
  }

  async authenticate(name, code) {
    if (typeof name !== 'string' || typeof code !== 'string' || code.length > 96) return null;
    const id = 'login:' + name.trim().toLowerCase();
    const account = this.state(id);
    if (!account || account.status === 'disabled' || account.status === 'deleted') return null;
    const { credential, verifier } = account;
    if (!credential && !verifier) return null;
    const expected = Buffer.from(credential?.digest ?? verifier, 'hex');
    if (!credential) return timingSafeEqual(expected, createHash('sha256').update(code.trim()).digest()) ? id : null;
    if (this.passwordChecks >= 4) return null;
    this.passwordChecks++;
    try {
      const actual = await deriveKey(code.trim(), credential.salt, 32);
      const current = this.state(id);
      return current.credential === credential && current.status !== 'disabled' && current.status !== 'deleted' &&
        timingSafeEqual(expected, actual) ? id : null;
    } finally {
      this.passwordChecks--;
    }
  }

  remember(id, now = Date.now()) {
    const token = id.slice(6) + '.' + randomBytes(32).toString('base64url');
    const { digest } = sessionKey(token);
    const account = this.state(id);
    const sessions = Object.fromEntries(Object.entries(account.sessions ?? {})
      .filter(([, expires]) => expires > now));
    sessions[digest] = now + LOGIN_IDLE_MS;
    this.write(id, { ...account, sessions });
    return token;
  }

  resumeLogin(token, now = Date.now()) {
    const key = sessionKey(token);
    if (!key) return null;
    const { id, digest } = key;
    const account = this.state(id);
    if (!(account?.sessions?.[digest] > now) || account.status === 'disabled' || account.status === 'deleted') return null;
    const sessions = { ...account.sessions, [digest]: now + LOGIN_IDLE_MS };
    this.write(id, { ...account, sessions });
    return id;
  }

  forgetLogin(token) {
    const key = sessionKey(token);
    if (!key) return;
    const { id, digest } = key;
    const account = this.state(id);
    if (!account?.sessions?.[digest]) return;
    const sessions = { ...account.sessions };
    delete sessions[digest];
    this.write(id, { ...account, sessions });
  }

  state(id) {
    return this.records.get(id);
  }

  adminAccounts() {
    return [...this.records.entries()].filter(([id]) => id.startsWith('login:')).map(([id, account]) => ({
      name: id.slice(6),
      label: account.label ?? '',
      status: account.status ?? 'active',
      balance: account.balance,
      carried: account.carried,
      activity: account.adminHistory ?? [],
    }));
  }

  administer(input) {
    const { action } = input;
    const name = typeof input.name === 'string' ? input.name.trim().toLowerCase() : '';
    if (!USERNAME.test(name)) throw new AccountAdminError('账号须为 3–32 位英文字母、数字、下划线或连字符。');
    const id = 'login:' + name;
    const previous = this.state(id);
    if (action === 'create' ? Boolean(previous) : !previous) {
      throw new AccountAdminError(action === 'create' ? '该账号已存在。' : '找不到该账号。');
    }
    if (previous?.status === 'deleted' && action !== 'enable') throw new AccountAdminError('请先恢复该账号。');
    const next = previous ? { ...previous } : { balance: INITIAL_COINS, carried: 0 };
    const details = {};
    let revoke = false;
    switch (action) {
      case 'create':
      case 'password': {
        const password = typeof input.password === 'string' ? input.password.trim() : '';
        if (password.length < 8 || password.length > 96) throw new AccountAdminError('新密码须为 8–96 个字符。');
        next.credential = passwordCredential(password);
        delete next.verifier;
        if (action === 'create' && typeof input.label === 'string') {
          if (input.label.trim().length > 48) throw new AccountAdminError('备注最多 48 个字符。');
          next.label = input.label.trim();
        }
        revoke = action === 'password';
        break;
      }
      case 'profile': {
        if (typeof input.label !== 'string' || input.label.trim().length > 48) throw new AccountAdminError('备注最多 48 个字符。');
        next.label = input.label.trim();
        details.label = next.label;
        break;
      }
      case 'balance': {
        const { delta } = input;
        const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
        if (!Number.isSafeInteger(delta) || !delta || Math.abs(delta) > 1_000_000 ||
            !Number.isSafeInteger(next.balance + delta) || next.balance + delta < 0 ||
            !reason || reason.length > 100) throw new AccountAdminError('请输入有效的代币变动量及原因。');
        next.balance += delta;
        Object.assign(details, { delta, reason, balance: next.balance });
        break;
      }
      case 'disable':
      case 'delete':
      case 'enable':
        if (action === 'delete' && input.confirm !== name) throw new AccountAdminError('请准确输入账号确认删除。');
        next.status = { disable: 'disabled', delete: 'deleted', enable: 'active' }[action];
        revoke = action !== 'enable';
        break;
      default:
        throw new AccountAdminError('未知的账户操作。');
    }
    if (revoke) delete next.sessions;
    next.adminHistory = [{ action, at: Date.now(), ...details }, ...(next.adminHistory ?? [])].slice(0, 100);
    this.write(id, next);
    return { id, revoke };
  }

  write(id, next) {
    const previous = this.records.get(id);
    this.records.set(id, next);
    if (!this.file) return next;
    const temp = this.file + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify(Object.fromEntries(this.records)), { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (error) {
      if (previous) this.records.set(id, previous);
      else this.records.delete(id);
      throw error;
    }
    return next;
  }

  change(id, balance = 0, carried = 0) {
    const previous = this.state(id);
    return this.write(id, {
      ...previous,
      balance: previous.balance + balance,
      carried: previous.carried + carried,
    });
  }
}
