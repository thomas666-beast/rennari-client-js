export class Transport {
  constructor(url, opts = {}) {
    this.url = url;
    this.headers = opts.headers ?? null;
    this.socket = null;
    this.listeners = { open: [], message: [], close: [], error: [] };
  }

  on(event, cb) {
    if (!this.listeners[event]) throw new Error(`unknown transport event '${event}'`);
    this.listeners[event].push(cb);
    return this;
  }

  emit(event, ...args) {
    for (const cb of this.listeners[event] || []) {
      try { cb(...args); } catch (_e) { /* listener errors do not break transport */ }
    }
  }

  connect() {
    const Ctor = pickWebSocketCtor();
    if (this.headers && typeof document !== 'undefined') {
      throw new Error('rennari: headers are not supported in browsers; use the auth option');
    }
    const socket = this.headers
      ? new Ctor(this.url, { headers: this.headers })
      : new Ctor(this.url);
    if ('binaryType' in socket) socket.binaryType = 'arraybuffer';

    socket.addEventListener('open', () => this.emit('open'));
    socket.addEventListener('message', (e) => {
      try {
        const bytes = toBytes(e.data);
        if (bytes instanceof Promise) {
          bytes.then((b) => this.emit('message', b), (err) => this.emit('error', err));
        } else {
          this.emit('message', bytes);
        }
      } catch (err) { this.emit('error', err); }
    });
    socket.addEventListener('close', (e) => this.emit('close', e.code, e.reason));
    socket.addEventListener('error', (e) => this.emit('error', e));

    this.socket = socket;
    return this;
  }

  send(bytes) {
    if (!this.socket) throw new Error('transport not connected');
    this.socket.send(bytes);
  }

  close(code, reason) {
    const s = this.socket;
    if (!s) return;
    this.socket = null;
    try { s.close(safeCloseCode(code), reason); } catch (_e) { /* already closed */ }
  }

  isOpen() {
    return !!(this.socket && this.socket.readyState === 1);
  }
}

function safeCloseCode(code) {
  if (code === undefined) return 1000;
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data && typeof data.arrayBuffer === 'function') {
    return data.arrayBuffer().then((ab) => new Uint8Array(ab));
  }
  throw new Error('unsupported message data type');
}

function pickWebSocketCtor() {
  if (typeof globalThis.WebSocket === 'function') return globalThis.WebSocket;
  throw new Error('no WebSocket implementation available; install the ws package and call setWebSocket');
}

export function setWebSocket(ctor) {
  globalThis.WebSocket = ctor;
}
