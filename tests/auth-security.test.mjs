import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { Accounts, LOGIN_IDLE_MS, LOGIN_MAX_MS } from '../server/accounts.mjs';
import { AttemptGate, passwordCredential, sha256 } from '../server/auth-security.mjs';
import { createAdminServer } from '../server/admin.mjs';

test('password attempts are limited and checked independently per key', () => {
  const gate = new AttemptGate(1000);
  assert.equal(gate.check('ip/name',2,0),true);
  assert.equal(gate.check('ip/name',2,10),true);
  assert.equal(gate.check('ip/name',2,20),false);
  assert.equal(gate.check('other/name',2,20),true);
  assert.equal(gate.check('ip/name',2,1000),true);
});

test('hashed legacy seeds still log in and browser sessions expire at the absolute limit', async () => {
  const accounts = new Accounts();
  const login = 'sample-player';
  const id = 'login:' + login;
  const pass = 'Example-Password.123';
  accounts.register(login,sha256(pass));
  assert.equal(accounts.state(id).verifier,undefined);
  assert.equal(accounts.state(id).credential.scheme,'sha256-scrypt-v2');
  assert.equal(await accounts.authenticate(login,pass),id);
  assert.equal(await accounts.authenticate(login,'bad'),null);
  assert.throws(() => accounts.administer({action:'password',name:login,password:'password123456'}),/新密码须为/);
  const now = Date.now();
  const token = accounts.remember(id,now);
  assert.equal(accounts.resumeLogin(token,now+LOGIN_IDLE_MS-1000),id);
  assert.equal(accounts.resumeLogin(token,now+LOGIN_MAX_MS-2000),id);
  assert.equal(accounts.resumeLogin(token,now+LOGIN_MAX_MS),null);
});

test('public admin gates all paths with its own password and rejects cross-origin writes', async () => {
  const accounts = new Accounts();
  const origin = 'https://arcade.example';
  const admin = createAdminServer({accounts,guests:new Map(),unitCache:[],occupantOf:()=>null},{
    publicOrigin:origin,user:'arcade-admin',credential:passwordCredential('test-admin-unique-secret'),
  });
  try {
    await new Promise(resolve => admin.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:' + admin.address().port;
    const headers = { host:'arcade.example' };
    const send = (path,method = 'GET',body) => new Promise((resolve,reject) => {
      const req = request(base+path,{method,headers},res => {
        res.resume();
        res.on('end',() => resolve(res.statusCode));
        res.on('error',reject);
      });
      req.on('error',reject);
      req.end(body);
    });
    const get = path => send(path);
    assert.equal(await get('/'),401);
    assert.equal(await get('/admin.js'),401);
    assert.equal(await get('/api/accounts'),401);
    headers.Authorization = 'Basic ' + Buffer.from('arcade-admin:wrong').toString('base64');
    for (let i=0;i<6;i++) assert.equal(await get('/'),401);
    assert.equal(await get('/'),429);
    headers['X-Arcade-Client-IP'] = '192.0.2.1';
    headers.Authorization = 'Basic ' + Buffer.from('arcade-admin:test-admin-unique-secret').toString('base64');
    assert.equal(await get('/'),200);
    assert.equal(await get('/api/accounts'),403);
    headers['X-Arcade-Admin'] = '1';
    assert.equal(await get('/api/accounts'),200);
    headers['Content-Type'] = 'application/json';
    const body = JSON.stringify({action:'create',name:'new-account',password:'Test-Long-Password.82'});
    headers.Origin = 'https://another.example';
    assert.equal(await send('/api/accounts','POST',body),403);
    assert.equal(accounts.state('login:new-account'),undefined);
    headers.Origin = origin;
    assert.equal(await send('/api/accounts','POST',body),200);
  } finally {
    await new Promise(resolve => admin.close(resolve));
  }
});
