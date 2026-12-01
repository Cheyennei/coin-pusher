import { JACKPOT_BASE, JACKPOT_KEYS } from '../js/jackpots.js';

const bases = Int32Array.from(JACKPOT_KEYS, key => JACKPOT_BASE[key] * 100);

export class JackpotBank {
  constructor({ cents, buffer } = {}) {
    this.buffer = buffer ?? new SharedArrayBuffer(bases.byteLength);
    this.amounts = new Int32Array(this.buffer);
    if (!buffer) this.amounts.set(cents ?? bases);
  }

  add(index, cents) {
    Atomics.add(this.amounts, index, cents);
  }

  claim(key) {
    const index = JACKPOT_KEYS.indexOf(key);
    // Only the first worker gets the accumulated amount. Later wins start at the base.
    return Math.floor(Atomics.exchange(this.amounts, index, bases[index]) / 100);
  }

  snapshot() {
    return Array.from(this.amounts, (_, index) => Atomics.load(this.amounts, index));
  }

  display() {
    return this.snapshot().map(cents => Math.floor(cents / 100));
  }
}
