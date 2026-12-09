import fs from 'node:fs';

const STATE_VERSION = 1;
const BOARD_FIELDS = [
  'feedQueue', 'nextCoinId', 'lastFeedWasReward', 'wiperTime', 'wiperLocked', 'wiperAngle',
  'spinX', 'spinDir', 'spinFlash', 'ledPhase', 'litSlots', 'currentOutSymbols',
  'outRound', 'outWarmup', 'outPaused', 'holeFlash', 'allHolesActive', 'relightTimer', 'payoutQueue', 'payoutTimer',
];
const PUSHER_FIELDS = [
  'pusherTime', 'pusherPhase', 'pusherY', 'prevPusherY', 'deckRemainder', 'fallingCoins',
  'pickupCoins', 'sideLostCount', 'intakeCoins', 'landingQueue',
  'dispenserQueue', 'dispenserTimer', 'outletJammed', 'levelRequested', 'nextLevelTime',
];
const UNIT_FIELDS = ['pools', 'queuedSpins', 'restoredGrid', 'waitingForResume', 'spinPlayId'];

function fields(source, keys) {
  return Object.fromEntries(keys.map(key => [key, source[key]]));
}

export function readMachineState(file) {
  if (!file) return null;
  let state;
  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (state.version !== STATE_VERSION) throw new Error(`Unsupported machine snapshot at ${file}`);
  return state;
}

export function saveMachineState(file, unit) {
  const { board, pusher, screen } = unit;
  const { callbacks, ...screenState } = screen;
  const coinIndices = new Map(pusher.coins.map((coin, i) => [coin, i]));
  const state = {
    version: STATE_VERSION,
    unit: fields(unit, UNIT_FIELDS),
    food:unit.food,
    screen: screenState,
    board: {
      ...fields(board, BOARD_FIELDS),
      coins: board.coins.map(({ body, ...coin }) => ({
        coin,
        position: { ...body.getPosition() },
        velocity: { ...body.getLinearVelocity() },
        angularVelocity: body.getAngularVelocity(),
        gravityScale: body.getGravityScale(),
      })),
    },
    pusher: {
      ...fields(pusher, PUSHER_FIELDS),
      coins: pusher.coins.map(({ carrier, ...coin }) => ({
        ...coin, carrierIndex: coinIndices.get(carrier),
      })),
      trayCoins: pusher.trayCoins,
    },
  };
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(temp, file);
}

function restoreOut(board, state) {
  board.outRound = state.outRound ?? 0;
  board.outWarmup = state.outWarmup ?? (board.currentOutSymbols.length ? 1.5 : 0);
  board.outPaused = state.outPaused ?? false;
  board.litHoles = new Set(board.litSlots);
  board.outDangerHoles = new Set(board.currentOutSymbols);
}

export function restoreMachineState(unit, state) {
  Object.assign(unit, fields(state.unit, UNIT_FIELDS));
  const { board, pusher, screen } = unit;
  unit.food?.restore(state.food);
  const { callbacks: _, ...screenState } = state.screen;
  Object.assign(screen, screenState);
  Object.assign(board, fields(state.board, BOARD_FIELDS));
  board.holeFlash.length = board.holeCount;
  restoreOut(board,state.board);
  for (const arm of board.arms) arm.setTransform(arm.getPosition(), -board.wiperAngle);
  for (const { coin, position, velocity, angularVelocity, gravityScale } of state.board.coins) {
    board.addCoinBody(coin, position, velocity, angularVelocity, gravityScale);
  }

  Object.assign(pusher, fields(state.pusher, PUSHER_FIELDS));
  pusher.resumeStroke();
  pusher.coins = state.pusher.coins.map(({ carrierIndex, _cid, ...coin }) => coin);
  state.pusher.coins.forEach(({ carrierIndex }, i) => {
    pusher.coins[i].carrier = pusher.coins[carrierIndex] ?? null;
  });
  for (const coin of [...pusher.fallingCoins, ...pusher.intakeCoins, ...pusher.pickupCoins]) delete coin._cid;
  replaceTray(pusher, state.pusher.trayCoins);
}

function replaceTray(pusher, coins) {
  for (const bucket of pusher.trayGrid) bucket.length = 0;
  pusher.trayCoins = coins;
  for (const coin of coins) pusher.indexTrayCoin(coin);
}

// The previous release only exposed these fields in its live snapshots.
export function importMachineSeed(unit, seed) {
  const { pusher, board, screen } = unit;
  unit.pools = seed.pools;
  Object.assign(pusher, { pusherY: seed.pusherY, prevPusherY: seed.pusherY, pusherTime: seed.pusherTime });
  pusher.pusherPhase = undefined;
  pusher.resumeStroke();
  pusher.coins = seed.deck.map(({ x, y, z, tint, rot }) => ({
    ...pusher.makeCoin(x, y, z, tint, y <= pusher.pusherY && z >= pusher.PUSHER_Z - 0.2),
    rot,
  }));
  replaceTray(pusher, seed.tray);
  Object.assign(board, {
    wiperLocked: seed.wiperLocked, wiperAngle: seed.wiperAngle, spinX: seed.spinX,
    litSlots: seed.lit, litHoles: new Set(seed.lit), currentOutSymbols: seed.out,
    outDangerHoles: new Set(seed.out), holeFlash: seed.holeFlash,
  });
  board.holeFlash.length = board.holeCount;
  restoreOut(board,{});
  for (const arm of board.arms) arm.setTransform(arm.getPosition(), -board.wiperAngle);
  Object.assign(screen, {
    grid: seed.grid, displayGrid: seed.displayGrid,
    lastWinAmount: seed.lastWin, winningLines: seed.winningLines,
  });
}
