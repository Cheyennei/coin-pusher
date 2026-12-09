const DAY_MS = 86_400_000;
const CHINA_OFFSET_MS = 8 * 3_600_000;
export const ACTIVITY_GAMES = {
  derby: '黄金皇家赛马机',
  drop: '超级落球大转盘',
  lottery: '星光彩票售卖机',
  stack: '汉堡叠叠乐',
};

export const activityDay = at => Math.floor((at + CHINA_OFFSET_MS) / DAY_MS);
export const activityTotals = () => ({ input: 0, payout: 0, entries: 0, redeemed: 0 });

function sumActivity(first, second) {
  const totals = activityTotals();
  for (const key of Object.keys(totals)) totals[key] = (first?.[key] ?? 0) + (second?.[key] ?? 0);
  return totals;
}

export function trackArcadeActivity(account, { game, at = Date.now(), ...delta }) {
  const previous = account.machineActivity?.[game];
  const today = activityDay(at);
  const days = Object.fromEntries(Object.entries(previous?.days ?? {}).filter(([day]) => Number(day) >= today - 6));
  days[today] = sumActivity(days[today], delta);
  return { ...account, machineActivity: {
    ...account.machineActivity,
    [game]: { totals: sumActivity(previous?.totals, delta), days, since: previous?.since ?? at },
  } };
}

function result(input, output) {
  return { net: input - output, margin: input > 0 ? (input - output) / input : null };
}

export function machineAnalysis(arcade, period, now = Date.now()) {
  const firstDay = period === 'all' ? null : activityDay(now) - (period === 'week' ? 6 : 0);
  const machines = arcade.unitCache.map((unit, index) => {
    const totals = arcade.ledger.machineTotals(index, firstDay);
    const input = totals.tray + totals.carried;
    return {
      id: index + 1,
      occupant: arcade.occupantOf(index)?.displayName ?? null,
      ready: unit.ready,
      trayBalance: unit.trayCount,
      ...totals,
      input,
      ...result(input, totals.front),
    };
  });
  const games = Object.entries(ACTIVITY_GAMES).map(([id, name]) => ({ id,name,since:null,...activityTotals() }));
  for (const account of arcade.accounts.records.values()) {
    for (const game of games) {
      const saved = account.machineActivity?.[game.id];
      if (!saved) continue;
      game.since = Math.min(game.since ?? saved.since, saved.since);
      if (firstDay === null) {
        Object.assign(game, sumActivity(game, saved.totals));
        continue;
      }
      for (const [day, totals] of Object.entries(saved.days)) {
        if (Number(day) >= firstDay) Object.assign(game, sumActivity(game, totals));
      }
    }
  }
  for (const game of games) Object.assign(game, result(game.input, game.payout));
  return { period, updatedAt: now, machines, games };
}
