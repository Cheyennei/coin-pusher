import fs from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

export const INITIAL_COINS = 200;
export const BASKET_LIMIT = 1000;

export class Accounts {
  constructor(file) {
    this.file = file;
    this.records = new Map();
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (fs.existsSync(file)) {
      this.records = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8'))));
    }
  }

  open(key) {
    const id = createHash('sha256').update(key).digest('hex');
    if (!this.records.has(id)) {
      this.write(id, { balance: INITIAL_COINS, carried: 0, basket: 0 });
    }
    return id;
  }

  resume(key) {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return null;
    const id = createHash('sha256').update(key).digest('hex');
    return this.records.has(id) ? id : null;
  }

  register(name, verifier) {
    if (!/^[a-z0-9_-]{3,32}$/.test(name) || !/^[0-9a-f]{64}$/.test(verifier)) {
      throw new Error('Invalid account seed');
    }
    const id = 'login:' + name;
    if (!this.records.has(id)) {
      this.write(id, { balance: INITIAL_COINS, carried: 0, basket: 0, verifier });
    }
  }

  authenticate(name, code) {
    if (typeof name !== 'string' || typeof code !== 'string' || code.length > 96) return null;
    const id = 'login:' + name.trim().toLowerCase();
    const account = this.state(id);
    if (!account?.verifier) return null;
    return timingSafeEqual(Buffer.from(account.verifier, 'hex'),
      createHash('sha256').update(code.trim()).digest()) ? id : null;
  }

  state(id) {
    return this.records.get(id);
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

  change(id, balance = 0, carried = 0, basket = 0) {
    const previous = this.state(id);
    return this.write(id, {
      ...previous,
      balance: previous.balance + balance,
      carried: previous.carried + carried,
      basket: previous.basket + basket,
    });
  }
}
