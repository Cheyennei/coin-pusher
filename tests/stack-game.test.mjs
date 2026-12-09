import test from 'node:test';
import assert from 'node:assert/strict';
import { STACK_COST, STACK_PRIZES, STACK_RADII, stackAction } from '../js/stack-game.js';
import { createCloudServer } from '../server/cloud-arcade.mjs';
import { SERVICE } from '../js/service-layout.js';

test('stack rewards the cleared level, blocks repeats and preserves stored progress', () => {
  const rng=()=>.5;
  assert.equal(STACK_COST,500);
  assert.equal(STACK_PRIZES.at(-1),2800);
  const opened=stackAction({carried:1000},{action:'start',serial:0},1000,rng);
  assert.equal(opened.next.carried,1000-STACK_COST);
  let account=opened.next;
  assert.equal(stackAction(account,{action:'start',serial:0},1500,rng).next,undefined);
  assert.equal(stackAction(account,{action:'drop',id:1,level:0},1499,rng).next,undefined);
  for(let level=0;level<STACK_RADII.length;level++) {
    const round=account.stackRound;
    const request={action:'drop',id:round.id,level};
    const hit=stackAction(account,request,round.readyAt,rng);
    assert.ok(hit.reply.round.lastDrop.landed);
    account=JSON.parse(JSON.stringify(hit.next));
    assert.equal(stackAction(account,request,round.readyAt,rng).next,undefined);
  }
  assert.equal(account.stackRound.finished,'clear');
  assert.equal(account.carried,1000-STACK_COST+STACK_PRIZES.at(-1));
});

test('a large lateral miss and an idle timeout pay only previously cleared levels', () => {
  const rng=()=>.5;
  let {next:account}=stackAction({carried:750},{action:'start',serial:0},1000,rng);
  for(let level=0;level<2;level++) {
    ({next:account}=stackAction(account,{action:'drop',id:1,level},account.stackRound.readyAt,level===1 ? ()=>.25 : rng));
  }
  const round=account.stackRound;
  const failed=stackAction(account,{action:'drop',id:1,level:2},round.readyAt,rng);
  assert.equal(failed.reply.round.finished,'miss');
  assert.equal(failed.payout,STACK_PRIZES[2]);
  const expired=stackAction(account,{action:'status'},round.deadlineAt,rng);
  assert.equal(expired.reply.round.finished,'timeout');
  assert.equal(expired.payout,STACK_PRIZES[2]);
  assert.equal(stackAction(expired.next,{action:'drop',id:1,level:2},round.deadlineAt+1,rng).next,undefined);
  const {prizeMultiplier,...legacy}=round;
  assert.equal(stackAction({...account,stackRound:legacy},{action:'status'},round.deadlineAt).payout,4);
});

test('cloud validates cabinet proximity, persists progress and accounts for stack tokens once', async () => {
  const app=createCloudServer();
  try {
    await app.ready;
    const game=app.arcade, guest=game.join(null,null), id=guest.accountId;
    const act=fields=>game.handleAction(guest,{type:'stack_request',...fields});
    game.accounts.change(id,0,650);
    const start={action:'start',serial:0};
    assert.match(act(start).error,/机前/);
    Object.assign(guest,{x:SERVICE.stack.x+720,z:SERVICE.stack.z});
    assert.equal(act(start).round.id,1);
    assert.equal(act(start).round.id,1);
    assert.equal(game.wallet(guest).carried,150);
    const totals=game.accounts.state(id).machineActivity.stack.totals;
    assert.deepEqual(totals,{input:500,payout:0,entries:1,redeemed:0});
    const saved=game.accounts.state(id);
    assert.equal(game.applyStackAction(id,{action:'status'},saved.stackRound.deadlineAt).round.finished,'timeout');
    assert.equal(game.stackDeadlines.has(id),false);
    assert.equal(game.wallet(guest).carried,150);
  } finally { await app.close(); }
});
