import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lotteryAction } from '../js/lottery.js';
import { TICKET_TYPES } from '../js/lottery-tickets.js';
import { SERVICE, SCRATCH_TABLES } from '../js/service-layout.js';
import { Accounts } from '../server/accounts.mjs';
import { createCloudServer } from '../server/cloud-arcade.mjs';

test('all six original tickets generate scratchable faces and coin rewards', () => {
  assert.equal(TICKET_TYPES.length, 6);
  assert.deepEqual(TICKET_TYPES.map(type => type.price), [20,50,100,200,300,500]);
  for (const type of TICKET_TYPES) {
    for (let i=0; i<50; i++) {
      const ticket = type.generate();
      assert.ok(Number.isSafeInteger(ticket.totalWin) && ticket.totalWin >= 0);
      assert.equal(ticket.totalWin % 2,0);
      const face = ticket.renderHTML();
      assert.match(face, /data-foil-spot="1"/);
      assert.doesNotMatch(face, /[¥￥]/);
    }
  }
});

test('a new matching ticket shows and awards twice its base prize', t => {
  const [lucky] = TICKET_TYPES;
  let seed = 42, rolls = 0;
  t.mock.method(Math,'random',() => {
    if (++rolls === 1) return .7; // The standard three-of-a-kind tier with a base prize of two.
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed / 2**32;
  });
  const ticket = lucky.generate();
  assert.equal(ticket.totalWin,4);
  assert.match(ticket.renderHTML(), /data-win="1"[^>]*>\s*<span class="cell-symbol">4 币/);
});

test('issued tickets keep their printed rules and original payout', () => {
  const account = { carried:5, lottery:{ tickets:[
    { id:1,type:'goldminer',html:'500 币',win:500,summary:'' },
  ], receipts:[] } };
  const opened = lotteryAction(account,{ action:'open',id:1 }).reply;
  assert.match(opened.ticket.ruleText,/500 币/);
  const redeemed = lotteryAction(account,{ action:'redeem',id:1 });
  assert.equal(redeemed.next.carried,505);
});

test('batch purchase and payout each update the pocket and wallet once across a reload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lottery-'));
  const stateFile = path.join(dir,'accounts.json');
  const app = createCloudServer({ stateFile });
  try {
    await app.ready;
    const g = app.arcade.join(null, null);
    const account = g.accountId;
    app.arcade.accounts.change(account,-100,150);
    const request = { type:'lottery_request', action:'buy', ticket:'lucky3', quantity:5, unitPrice:20, order:'1'.repeat(32) };
    assert.equal(app.arcade.handleAction(g,request).type,'lottery_error');
    const { x, z } = SERVICE.lottery;
    Object.assign(g,{x:x-100,z});
    assert.equal(app.arcade.handleAction(g,request).type,'lottery_error');
    Object.assign(g,{x:x+1450,z});
    assert.equal(app.arcade.handleAction(g,{...request,quantity:11}).type,'lottery_error');
    assert.equal(app.arcade.handleAction(g,{...request,unitPrice:2}).type,'lottery_error');
    assert.equal(new Accounts(stateFile).state(account).carried,150);
    const bought = app.arcade.handleAction(g,request);
    assert.equal(bought.cost,100);
    assert.equal(bought.pocket.length,5);
    assert.deepEqual(Object.keys(bought.pocket[0]).sort(),['id','type']);
    assert.equal(new Accounts(stateFile).state(account).carried,50);
    assert.equal(app.arcade.handleAction(g,request).pocket.length,5);
    assert.equal(new Accounts(stateFile).state(account).machineActivity.lottery.totals.input,100);
    const id = bought.pocket[0].id;
    const open = { type:'lottery_request', action:'open', id };
    const table = SCRATCH_TABLES[0];
    Object.assign(g,{x:table.x + 620,z:table.z});
    assert.equal(app.arcade.handleAction(g,{...request,order:'2'.repeat(32)}).type,'lottery_error');
    assert.deepEqual(app.arcade.handleAction(g,{type:'lottery_request',action:'pocket'}).pocket,bought.pocket);
    const peer = app.arcade.join(null, null);
    Object.assign(peer,{x:g.x,z:g.z});
    assert.equal(app.arcade.handleAction(peer,open).type,'lottery_error');
    assert.match(app.arcade.handleAction(g,open).ticket.html,/data-foil-spot/);
    const persisted = new Accounts(stateFile).state(account);
    assert.equal(persisted.lottery.tickets.length,5);
    const redeem = { type:'lottery_request', action:'redeem', id };
    const reply = app.arcade.handleAction(g,redeem);
    assert.equal(reply.pocket.length,4);
    assert.equal(reply.win,persisted.lottery.tickets[0].win);
    const reloaded = new Accounts(stateFile).state(account);
    assert.equal(reloaded.carried,50+reply.win);
    assert.equal(reloaded.machineActivity.lottery.totals.payout,reply.win);
    assert.equal(lotteryAction(reloaded,redeem).next,undefined);
    assert.equal(lotteryAction(reloaded,redeem).reply.win,reply.win);
  } finally {
    await app.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
