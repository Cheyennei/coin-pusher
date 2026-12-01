import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const emptyTotals = () => ({ tray: 0, carried: 0, free: 0, front: 0, side: 0, awarded: 0, spins: 0, collected: 0 });
const PAGE_SIZE = 10;
const REWARD_PAGE_SIZE = 20;

export class PlayLedger {
  constructor(file, machineCount) {
    this.file = file;
    this.totals = Array.from({ length: machineCount }, emptyTotals);
    this.sessions = new Map();
    this.byAccount = new Map();
    this.jackpots = undefined;
    this.lastAt = 0;
    if (!file) return;

    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) return;
    const data = fs.readFileSync(file);
    const end = data.lastIndexOf(10) + 1;
    // A power loss can interrupt the last append. Replay only complete rows.
    if (end < data.length) fs.truncateSync(file, end);
    for (const line of data.subarray(0, end).toString('utf8').split('\n')) {
      if (!line) continue;
      this.apply(JSON.parse(line));
    }
  }

  apply({ at, machine, events, jackpots }) {
    this.lastAt = Math.max(this.lastAt, at);
    this.jackpots = jackpots;
    const total = this.totals[machine];
    for (const event of events) {
      const { type, id, amount } = event;
      if (type === 'begin') {
        const { user } = event;
        const play = { id, machine, startedAt: at, endedAt: null, counts: emptyTotals(), rewards: [] };
        this.sessions.set(id, { user, play });
        if (!this.byAccount.has(user)) this.byAccount.set(user, []);
        this.byAccount.get(user).push(play);
        continue;
      }

      if (type === 'jackpot') continue;
      const play = this.sessions.get(id)?.play;
      if (type === 'end') {
        if (play) play.endedAt = at;
      } else if (type === 'reward' || type === 'bonus') {
        if (type === 'reward') {
          total.awarded += amount;
          if (play) play.counts.awarded += amount;
        }
        if (play) play.rewards.push({ at, title: event.title, amount, parts: event.parts });
      } else {
        total[type] += amount;
        if (play) play.counts[type] += amount;
      }
    }
  }

  record(machine, events, jackpots, at = Date.now()) {
    if (!events.length) return;
    const row = { at, machine, events, jackpots };
    if (this.file) fs.appendFileSync(this.file, JSON.stringify(row) + '\n', { mode: 0o600 });
    this.apply(row);
  }

  begin(user, machine, jackpots) {
    const id = randomUUID();
    this.record(machine, [{ type: 'begin', id, user }], jackpots);
    return id;
  }

  end(id, jackpots, at) {
    const play = this.sessions.get(id)?.play;
    if (play && play.endedAt === null) this.record(play.machine, [{ type: 'end', id }], jackpots, at);
  }

  closeInterrupted() {
    for (const { play } of this.sessions.values()) {
      this.end(play.id, this.jackpots, this.lastAt);
    }
  }

  history(user, offset = 0) {
    const list = this.byAccount.get(user) ?? [];
    const start = Math.min(offset, list.length);
    const end = Math.max(0, list.length - start);
    const sessions = list.slice(Math.max(0, end - PAGE_SIZE), end).reverse()
      .map(({ rewards, ...play }) => ({ ...play, rewardCount: rewards.length }));
    const next = start + sessions.length;
    return {
      sessions, totals: this.totals,
      previous: start > 0 ? Math.max(0, start - PAGE_SIZE) : null,
      next: next < list.length ? next : null,
    };
  }

  rewards(user, id, offset = 0) {
    const session = this.sessions.get(id);
    if (!session || session.user !== user) return null;
    const list = session.play.rewards;
    const rewards = list.slice(offset, offset + REWARD_PAGE_SIZE);
    const next = offset + rewards.length;
    return {
      id, rewards,
      previous: offset > 0 ? Math.max(0, offset - REWARD_PAGE_SIZE) : null,
      next: next < list.length ? next : null,
    };
  }
}
