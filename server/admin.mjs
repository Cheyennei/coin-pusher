import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { AccountAdminError } from './accounts.mjs';

const files = new Map([
  ['/', ['admin.html', 'text/html']],
  ['/admin.css', ['admin.css', 'text/css']],
  ['/admin.js', ['admin.js', 'text/javascript']],
]);

export function createAdminServer(arcade) {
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
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '') || (origin && origin !== 'http://' + host)) {
      return json(403, { error: '请从本机 SSH 隧道打开管理页面。' });
    }
    const asset = assets.get(req.url);
    if (asset && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': asset.mime + '; charset=utf-8' });
      return res.end(asset.bytes);
    }
    if (req.url !== '/api/accounts') return json(404, { error: '找不到这个页面。' });
    if (req.headers['x-arcade-admin'] !== '1') return json(403, { error: '请从管理页面发起操作。' });
    if (req.method === 'GET') {
      const online = new Map();
      for (const guest of arcade.guests.values()) {
        if (guest.ws?.readyState === 1) online.set(guest.accountId, (online.get(guest.accountId) ?? 0) + 1);
      }
      const accounts = arcade.accounts.adminAccounts().map(account => ({
        ...account, online: online.get('login:' + account.name) ?? 0,
      }));
      const machines = arcade.unitCache.map((unit, index) => ({
        ready: unit.ready, seated: Boolean(arcade.occupantOf(index)), tray: unit.trayCount,
      }));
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
