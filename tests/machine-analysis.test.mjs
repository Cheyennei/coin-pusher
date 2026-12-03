import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Accounts } from '../server/accounts.mjs';
import { createAdminServer } from '../server/admin.mjs';
import { PlayLedger } from '../server/play-ledger.mjs';
import { machineAnalysis } from '../server/machine-analysis.mjs';

test('machine analysis replays lifetime counts and rolls over days at Beijing midnight', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'machine-analysis-'));
  const now = Date.now();
  const midnight = Math.floor((now + 8*3_600_000)/86_400_000)*86_400_000 - 8*3_600_000;
  const ledgerFile = path.join(dir,'ledger.jsonl');
  const accountFile = path.join(dir,'accounts.json');
  const ledger = new PlayLedger(ledgerFile,2);
  const accounts = new Accounts(accountFile);
  const player = accounts.open('testing-analysis');
  accounts.change(player,-120,120);
  const count = (type,amount) => ({type,amount});
  ledger.record(0,[count('carried',100)],[],midnight-8*86_400_000);
  ledger.record(0,[count('carried',20),count('front',20)],[],midnight-1);
  ledger.record(0,[count('carried',50),count('tray',10),count('front',40),
    count('reward',70),count('reward',0),count('side',16),count('collected',33)],[],midnight);
  ledger.record(1,[count('front',4)],[],midnight);
  accounts.change(player,0,-60,{game:'lottery',input:60,entries:3,at:midnight-1});
  accounts.change(player,0,18,{game:'lottery',payout:18,redeemed:1,at:midnight});
  const arcade = {
    unitCache:[{ ready:true,trayCount:7 },{ ready:true,trayCount:4 }],
    accounts:new Accounts(accountFile),
    ledger:new PlayLedger(ledgerFile,2),
    occupantOf: () => null,
  };
  const admin = createAdminServer(arcade);
  try {
    const all = machineAnalysis(arcade,'all',now);
    assert.equal(all.machines[0].input,180);
    assert.equal(all.machines[0].net,120);
    assert.equal(all.machines[1].net,-4);
    assert.equal(all.machines[1].margin,null);
    assert.equal(machineAnalysis(arcade,'week',now).machines[0].input,80);
    const today = machineAnalysis(arcade,'today',now);
    assert.deepEqual(today.machines[0], {
      id:1, occupant:null, ready:true, trayBalance:7, tray:10, carried:50, free:0,
      front:40, side:16, awarded:70, wins:1, spins:0, collected:33, input:60, net:20, margin:1/3,
    });
    const lottery = all.games.find(game => game.id === 'lottery');
    assert.deepEqual([lottery.input,lottery.payout,lottery.entries,lottery.redeemed,lottery.net], [60,18,3,1,42]);
    assert.equal(today.games.find(game => game.id === 'lottery').input,0);

    await new Promise(resolve => admin.listen(0,'127.0.0.1',resolve));
    const url = `http://127.0.0.1:${admin.address().port}/api/machine-analysis`;
    assert.equal((await fetch(url)).status,403);
    const headers = {'X-Arcade-Admin':'1'};
    assert.equal((await fetch(url+'?period=unknown',{headers})).status,400);
    const response = await fetch(url+'?period=today',{headers});
    assert.equal(response.status,200);
    assert.equal((await response.json()).machines[0].net,20);
  } finally {
    await new Promise(resolve => admin.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
