/**
 * 零依赖轻量级 RFC 6455 WebSocket 服务端实现（原生 Node.js http + crypto）
 * 支持文本帧、分片续帧、掩码解码、大包长度（16/64-bit）、Ping/Pong 心跳与规范关闭握手。
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function buildFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export class WSClient extends EventEmitter {
  constructor(socket, { maxMsgSize = 16384 } = {}) {
    super();
    this.socket = socket;
    this.maxMsgSize = maxMsgSize;
    this.readyState = 1; // 1 = OPEN, 2 = CLOSING, 3 = CLOSED
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragBytes = 0;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('error', () => this._cleanup());
  }

  send(text) {
    if (this.readyState !== 1 || this.socket.destroyed) return false;
    // 若客户端发送缓冲区积压超过 256KB，丢弃旧广播帧防止慢网手机撑爆服务端内存
    if (this.socket.writableLength > 262144) return false;
    const payload = Buffer.from(text, 'utf8');
    try {
      this.socket.write(buildFrame(0x1, payload));
      return true;
    } catch {
      this._cleanup();
      return false;
    }
  }

  sendBinary(buf) {
    if (this.readyState !== 1 || this.socket.destroyed) return false;
    if (this.socket.writableLength > 262144) return false;
    try {
      this.socket.write(buildFrame(0x2, buf));
      return true;
    } catch {
      this._cleanup();
      return false;
    }
  }

  ping() {
    if (this.readyState !== 1 || this.socket.destroyed) return;
    try {
      this.socket.write(buildFrame(0x9, Buffer.alloc(0)));
    } catch {
      this._cleanup();
    }
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    try {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      this.socket.end(buildFrame(0x8, payload));
    } catch {
      this.socket.destroy();
    }
  }

  terminate() {
    this._cleanup();
    if (!this.socket.destroyed) this.socket.destroy();
  }

  _cleanup() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.buffer = Buffer.alloc(0);
    this.fragChunks.length = 0;
    this.emit('close');
  }

  _onData(chunk) {
    if (this.readyState !== 1) return;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(this.maxMsgSize)) {
          this.close(1009, 'Message too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > this.maxMsgSize) {
        this.close(1009, 'Message too big');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameEnd = offset + maskLen + payloadLen;
      if (this.buffer.length < frameEnd) return;

      let payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const m0 = this.buffer[offset];
        const m1 = this.buffer[offset + 1];
        const m2 = this.buffer[offset + 2];
        const m3 = this.buffer[offset + 3];
        const start = offset + 4;
        for (let i = 0; i < payloadLen; i++) {
          const m = (i & 3) === 0 ? m0 : (i & 3) === 1 ? m1 : (i & 3) === 2 ? m2 : m3;
          payload[i] = this.buffer[start + i] ^ m;
        }
      } else {
        this.buffer.copy(payload, 0, offset, frameEnd);
      }

      this.buffer = frameEnd === this.buffer.length ? Buffer.alloc(0) : this.buffer.subarray(frameEnd);
      this.alive = true;

      if (opcode === 0x8) {
        // Close frame
        this.close(1000);
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        if (!this.socket.destroyed) this.socket.write(buildFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) {
        // Pong
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emit('message', opcode === 0x1 ? payload.toString('utf8') : payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.length;
        }
      } else if (opcode === 0x0 && this.fragOpcode) {
        this.fragBytes += payload.length;
        if (this.fragBytes > this.maxMsgSize) {
          this.close(1009, 'Message too big');
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragBytes = 0;
          this.emit('message', op === 0x1 ? full.toString('utf8') : full);
        }
      }
    }
  }
}

export function upgradeWebSocket(req, socket, head, { maxMsgSize = 16384 } = {}) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  const client = new WSClient(socket, { maxMsgSize });
  if (head && head.length > 0) client._onData(head);
  return client;
}
