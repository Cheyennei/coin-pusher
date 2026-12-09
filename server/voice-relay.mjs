import { randomBytes } from 'node:crypto';
import { VOICE_FRAME_BYTES, VOICE_RATE, VOICE_SAMPLES } from '../js/voice-codec.js';

const ROOM_LIMIT = 8;
const RETRY_MS = 1250;
const TICKET_LIFETIME_MS = 20000;
const FRAME_RATE = VOICE_RATE / VOICE_SAMPLES;

export class VoiceRelay {
  constructor() {
    this.tickets = new Map();
    this.members = new Map();
  }

  issue(guest, request) {
    const now = Date.now();
    const previous = this.tickets.get(guest.id);
    if (previous?.main === guest.ws && now - previous.at < RETRY_MS) {
      return { type: 'voice_error', request, text: '请稍等片刻再加入语音。' };
    }
    const key = randomBytes(24).toString('base64url');
    this.tickets.set(guest.id, { key, guest, main: guest.ws, at: now });
    return { type: 'voice_ticket', request, key };
  }

  disconnect(guest, main) {
    if (this.tickets.get(guest.id)?.main === main) this.tickets.delete(guest.id);
    const member = this.members.get(guest.id);
    if (!member || member.main !== main) return;
    this.members.delete(guest.id);
    member.ws.close(1000, 'Hall disconnected');
    this.broadcastRoster();
  }

  broadcastRoster() {
    const roster = JSON.stringify({ type: 'voice_roster', ids: [...this.members.keys()] });
    for (const member of this.members.values()) {
      if (member.guest.ws === member.main && member.main.readyState === 1) member.ws.send(roster);
    }
  }

  bind(ws) {
    let member = null;
    const timeout = setTimeout(() => ws.close(1008, 'Voice ticket required'), 5000);
    ws.on('message', raw => {
      if (ws.readyState !== 1) return;
      if (!member) {
        let hello;
        try { if (typeof raw === 'string') hello = JSON.parse(raw); } catch {}
        const ticket = this.tickets.get(hello?.id);
        if (!ticket?.key || hello.key !== ticket.key || ticket.at + TICKET_LIFETIME_MS < Date.now() ||
            ticket.main !== ticket.guest.ws || ticket.main.readyState !== 1) {
          ws.close(1008, 'Invalid voice ticket');
          return;
        }
        const id = ticket.guest.id;
        ticket.key = null;
        if (this.members.size >= ROOM_LIMIT && !this.members.has(id)) {
          ws.send(JSON.stringify({ type: 'voice_error', text: '大厅语音已满（8 人）。' }));
          ws.close(1000, 'Voice room full');
          return;
        }
        const previous = this.members.get(id);
        member = { guest: ticket.guest, main: ticket.main, ws, allowance: 10, tick: performance.now() };
        this.members.set(id, member);
        previous?.ws.close(1000, 'Voice rejoined');
        clearTimeout(timeout);
        this.broadcastRoster();
        return;
      }

      if (member.guest.ws !== member.main || member.main.readyState !== 1 ||
          this.members.get(member.guest.id) !== member) {
        ws.close(1000, 'Hall disconnected');
        return;
      }
      const now = performance.now();
      member.allowance = Math.min(10, member.allowance + (now - member.tick) * (FRAME_RATE + 4) / 1000);
      member.tick = now;
      if (member.allowance < 1) return;
      member.allowance--;
      if (!Buffer.isBuffer(raw) || raw.length !== VOICE_FRAME_BYTES || this.members.size < 2) return;

      const packet = Buffer.allocUnsafe(4 + VOICE_FRAME_BYTES);
      packet.writeUInt32BE(member.guest.id);
      raw.copy(packet, 4);
      for (const recipient of this.members.values()) {
        if (recipient === member || recipient.guest.ws !== recipient.main || recipient.main.readyState !== 1) continue;
        if (recipient.ws.socket.writableLength < 8192) recipient.ws.sendBinary(packet);
      }
    });
    ws.once('close', () => {
      clearTimeout(timeout);
      const id = member?.guest.id;
      if (!member || this.members.get(id) !== member) return;
      this.members.delete(id);
      this.broadcastRoster();
    });
  }
}
