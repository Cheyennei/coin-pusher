import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { AccountAdminError } from './accounts.mjs';
import { wealthOddsMultiplier } from '../js/jackpots.js';
import { machineAnalysis } from './machine-analysis.mjs';
import { AttemptGate, passwordMatches, requestClient, sha256, validCredential } from './auth-security.mjs';

const files = new Map([
  ['/', ['admin.html', 'text/html']],
  ['/admin.css', ['admin.css', 'text/css']],
  ['/admin.js', ['admin.js', 'text/javascript']],
]);

export function createAdminServer(arcade, { publicOrigin, user, credential } = {}) {
  if (publicOrigin && (!/^https:\/\/[^/]+$/.test(publicOrigin) || !/^[a-z0-9_-]{3,32}$/.test(user ?? '') ||
      credential?.scheme !== 'scrypt-v2' || !validCredential(credential))) {
    throw new Error('Public admin must have a configured HTTPS origin and a strong password hash');
  }
  const attempts = new AttemptGate(15 * 60_000);
  const publicHost = publicOrigin ? new URL(publicOrigin).host : null;
  let validatedDigest;
  let validatedUntil = 0;
  let activeChecks = 0;
  const assets = new Map([...files].map(([url, [file, mime]]) => [
    url, { bytes: readFileSync(new URL('./admin/' + file, import.meta.url)), mime },
  ]));
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    const { host, origin } = req.headers;
    const expectedOrigin = publicOrigin ?? 'http://' + host;
    if ((publicOrigin ? host !== publicHost : !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '')) ||
        (origin && origin !== expectedOrigin) || (publicOrigin && req.method === 'POST' && origin !== expectedOrigin)) {
      return json(403, { error: '请从指定的管理页面发起操作。' });
    }
    if (publicOrigin) {
      const authorization = req.headers.authorization;
      const challenge = () => {
        res.setHeader('WWW-Authenticate','Basic realm="Starlight Arcade Admin", charset="UTF-8"');
        return json(401,{error:'管理后台需要独立账号和密码。'});
      };
      if (typeof authorization !== 'string' || !/^Basic [A-Za-z0-9+/=]{4,240}$/.test(authorization)) return challenge();
      const digest = sha256(authorization);
      if (digest !== validatedDigest || validatedUntil <= Date.now()) {
        const ip = requestClient(req,true);
        if (!attempts.check(ip,6) || activeChecks >= 2) {
          res.setHeader('Retry-After','900');
          return json(429,{error:'尝试次数过多，请稍后重试。'});
        }
        const pair = Buffer.from(authorization.slice(6),'base64').toString('utf8');
        const split = pair.indexOf(':');
        activeChecks++;
        let matches;
        try {
          matches = await passwordMatches(pair.slice(split + 1),credential);
        } catch {
          return json(503,{error:'后台认证暂不可用。'});
        } finally {
          activeChecks--;
        }
        if (split < 0 || pair.slice(0,split) !== user || !matches) return challenge();
        attempts.clear(ip);
        validatedDigest = digest;
        validatedUntil = Date.now() + 10*60_000;
      }
    }
    const asset = assets.get(req.url);
    if (asset && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': asset.mime + '; charset=utf-8' });
      return res.end(asset.bytes);
    }
    const [route, query] = req.url.split('?');
    if (route !== '/api/accounts' && route !== '/api/machine-analysis') {
      return json(404, { error: '找不到这个页面。' });
    }
    if (req.headers['x-arcade-admin'] !== '1') return json(403, { error: '请从管理页面发起操作。' });
    if (route === '/api/machine-analysis') {
      if (req.method !== 'GET') return json(405, { error: '不支持此请求。' });
      const period = new URLSearchParams(query).get('period') ?? 'all';
      if (!['all','today','week'].includes(period)) return json(400, { error: '请选择有效统计区间。' });
      return json(200, machineAnalysis(arcade,period));
    }
    if (req.method === 'GET') {
      const online = new Map();
      const seatTray = new Map();
      for (const guest of arcade.guests.values()) {
        if (guest.ws?.readyState === 1) online.set(guest.accountId, (online.get(guest.accountId) ?? 0) + 1);
        if (guest.seat !== null) {
          const tray = arcade.unitCache[guest.seat]?.trayCount ?? 0;
          seatTray.set(guest.accountId, (seatTray.get(guest.accountId) ?? 0) + tray);
        }
      }
      const accounts = arcade.accounts.adminAccounts().map(account => {
        const accountId = 'login:' + account.name;
        const tray = seatTray.get(accountId) ?? 0;
        const totalAssets = account.balance + account.carried + tray;
        const oddsMultiplier = Math.round(wealthOddsMultiplier(totalAssets) * 1000) / 1000;
        return {
          ...account,
          online: online.get(accountId) ?? 0,
          seatTray: tray,
          totalAssets,
          oddsMultiplier,
        };
      });
      const machines = arcade.unitCache.map((unit, index) => {
        const occ = arcade.occupantOf(index);
        const totalAssets = occ ? arcade._accountWalletAssets(occ.accountId) + unit.trayCount : null;
        return {
          ready: unit.ready,
          seated: Boolean(occ),
          occupant: occ ? occ.displayName : null,
          tray: unit.trayCount,
          totalAssets,
          oddsMultiplier: totalAssets === null ? null : Math.round(wealthOddsMultiplier(totalAssets) * 1000) / 1000,
        };
      });
      return json(200, { accounts, machines });
    }
    if (req.method !== 'POST') return json(405, { error: '不支持此请求。' });
    if (req.headers['content-type'] !== 'application/json') return json(415, { error: '请求格式无效。' });
    let body = '';
    req.setEncoding('utf8');
    try {
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4096) return json(413, { error: '输入内容过长。' });
      }
      const input = JSON.parse(body);
      if (!input || typeof input !== 'object' || Array.isArray(input)) return json(400, { error: '请求格式无效。' });
      const { id, revoke } = arcade.accounts.administer(input);
      if (revoke) arcade.revokeAccount(id);
      else if (input.action === 'balance') arcade.sendWallet(id);
      return json(200, { ok: true });
    } catch (error) {
      if (error instanceof AccountAdminError) return json(400, { error: error.message });
      if (error instanceof SyntaxError) return json(400, { error: '请求格式无效。' });
      console.error('Admin account operation failed:', error);
      return json(500, { error: '操作无法保存。请刷新列表核对结果。' });
    }
  });
}
