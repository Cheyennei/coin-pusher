import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const hardened = { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 };
export const sha256 = text => createHash('sha256').update(text).digest('hex');

export function passwordCredential(value, scheme = 'scrypt-v2') {
  const salt = randomBytes(16).toString('hex');
  return { scheme, salt, digest: scryptSync(value,salt,32,hardened).toString('hex') };
}

export function validCredential(credential) {
  return Boolean(credential && /^[a-f0-9]{32}$/.test(credential.salt) &&
    /^[a-f0-9]{64}$/.test(credential.digest) &&
    [undefined,'scrypt-v2','sha256-scrypt-v2'].includes(credential.scheme));
}

export async function passwordMatches(value, credential) {
  if (!validCredential(credential)) return false;
  const input = credential.scheme === 'sha256-scrypt-v2' ? sha256(value) : value;
  const candidate = await derive(input,credential.salt,32,credential.scheme ? hardened : {});
  return timingSafeEqual(candidate,Buffer.from(credential.digest,'hex'));
}

const unsafeWords = /^(?:password|admin|qwerty|letmein|123456|welcome)/i;
export function strongPassword(value, username) {
  return value.length >= 12 && value.length <= 96 && !unsafeWords.test(value) &&
    new Set(value.toLowerCase()).size >= 6 && !value.toLowerCase().includes(username);
}

export function requestClient(req, viaGateway) {
  const address = req.socket.remoteAddress;
  const forwarded = req.headers['x-arcade-client-ip'];
  return viaGateway && address === '127.0.0.1' && typeof forwarded === 'string' && isIP(forwarded)
    ? forwarded : (address ?? 'unknown');
}

export class AttemptGate {
  constructor(windowMs, maxEntries = 4096) {
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
    this.slots = new Map();
  }

  check(key, max, now = Date.now()) {
    let slot = this.slots.get(key);
    if (!slot || slot.end <= now) {
      if (!slot && this.slots.size >= this.maxEntries) {
        for (const [entry,value] of this.slots) if (value.end <= now) this.slots.delete(entry);
        if (this.slots.size >= this.maxEntries) return false;
      }
      slot = { count:0, end:now+this.windowMs };
      this.slots.set(key,slot);
    }
    if (slot.count >= max) return false;
    slot.count++;
    return true;
  }

  clear(key) {
    this.slots.delete(key);
  }
}
