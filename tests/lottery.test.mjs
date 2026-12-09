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

test('all seven tickets generate scratchable faces and coin rewards', () => {
  assert.equal(TICKET_TYPES.length, 7);
  assert.deepEqual(TICKET_TYPES.map(type => type.price), [20,50,100,200,300,500,20]);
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

test('Frost Seven prints twenty spots, applies each printed multiplier and adds winning spots', t => {
  const type=TICKET_TYPES.find(ticket=>ticket.id==='frost-seven');
  let roll=.97, first=true;
  t.mock.method(Math,'random',()=>{ if (first) { first=false; return roll; } return .4; });
  for (const [outcome,total,expected] of [[.1,0,[]],[.7,20,['7']],[.9,40,['77']],
    [.97,80,['7','777']],[.99999,10000,['7']]]) {
    roll=outcome; first=true;
    const ticket=type.generate(), html=ticket.renderHTML();
    assert.equal((html.match(/data-foil-spot="1"/g) ?? []).length,20);
    assert.equal(ticket.totalWin,total);
    const wins=[...html.matchAll(/data-win="1"[^>]*>\s*<b>(7+)<\/b><span>([\d,]+)<\/span>/g)];
    assert.deepEqual(wins.map(hit=>hit[1]).sort(),expected);
    assert.equal(wins.reduce((sum,hit)=>sum+hit[1].length*Number(hit[2].replaceAll(',','')),0),total);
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

test('paid paper stays in its owner’s tray until pickup and is only paid after scratching and scanning', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lottery-tray-'));
  const stateFile = path.join(dir,'accounts.json');
  const app = createCloudServer({stateFile});
  try {
    await app.ready;
    const player=app.arcade.join(null,null);
    const peer=app.arcade.join(null,null);
    const machine={x:SERVICE.lottery.x+1100,z:SERVICE.lottery.z};
    const table={x:SCRATCH_TABLES[0].x+620,z:SCRATCH_TABLES[0].z};
    Object.assign(player,machine);
    Object.assign(peer,machine);
    app.arcade.accounts.change(player.accountId,0,100);
    const act=(action,fields={},guest=player)=>app.arcade.handleAction(guest,{type:'lottery_request',action,...fields});
    const order='a'.repeat(32);
    const cart={ticket:'lucky3',quantity:2,unitPrice:20,order};
    assert.equal(act('vend',cart).tray.quantity,2);
    assert.equal(act('vend',cart).pocket.length,0);
    assert.equal(act('vend',{...cart,order:'b'.repeat(32)}).type,'lottery_error');
    assert.equal(act('pocket',{},peer).tray,null);
    const saved=()=>new Accounts(stateFile).state(player.accountId);
    assert.equal(saved().carried,60);
    assert.equal(saved().lottery.tickets[0].stage,'tray');
    assert.equal(act('collect',{order:'wrong'}).tray.quantity,2);
    Object.assign(player,table);
    assert.equal(act('collect',{order}).type,'lottery_error');
    Object.assign(player,machine);
    const id=act('collect',{order}).pocket[0].id;
    assert.equal(act('collect',{order}).pocket.length,2);
    assert.equal(act('redeem',{id}).type,'lottery_error');
    Object.assign(player,table);
    assert.equal(act('open',{id}).ticket.scratched,false);
    assert.equal(act('reveal',{id}).pocket[0].scratched,true);
    assert.equal(act('open',{id}).ticket.scratched,true);
    assert.equal(act('redeem',{id}).type,'lottery_error');
    Object.assign(player,machine);
    const win=act('redeem',{id}).win;
    assert.equal(act('redeem',{id}).win,win);
    assert.equal(saved().carried,60+win);
    assert.equal(saved().machineActivity.lottery.totals.input,40);
    assert.equal(saved().machineActivity.lottery.totals.redeemed,1);
  } finally {
    await app.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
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

test('quick purchase saves tickets in the pocket and recovers an old paid tray without a second charge', () => {
  const request={ticket:'lucky3',quantity:1,unitPrice:20};
  const old=lotteryAction({carried:90},{...request,action:'vend',order:'c'.repeat(32)});
  assert.equal(old.reply.tray.quantity,1);
  const bought=lotteryAction(old.next,{...request,action:'buy',autoCollect:true,order:'d'.repeat(32)});
  assert.equal(bought.next.carried,50);
  assert.equal(bought.reply.tray,null);
  assert.equal(bought.reply.pocket.length,2);
  assert.ok(bought.next.lottery.tickets.every(t=>t.stage==='pocket'));
  const retry=lotteryAction(bought.next,{...request,action:'buy',autoCollect:true,order:'d'.repeat(32)});
  assert.equal(retry.next,undefined);
  const recovered=lotteryAction(old.next,{action:'pocket',autoCollect:true});
  assert.equal(recovered.next.carried,70);
  assert.equal(recovered.reply.pocket.length,1);
});
