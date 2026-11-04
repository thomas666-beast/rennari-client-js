export class Transport {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.listeners = {
      open: [],
      message: [],
      close: [],
      error: [],
    };
  }

  on(event, cb) {
    if (!this.listeners[event]) throw new Error(`unknown transport event '${event}'`);
    this.listeners[event].push(cb);
    return this;
  }

  emit(event, ...args) {
    for (const cb of this.listeners[event] || []) {
      try { cb(...args) } catch (_e) { /* listener errors do not break transport */ }
    }
  }

  connect() {
    const Ctor = pickWebSocketCtor();
    const socket = new Ctor(this.url);
    if ('binaryType' in socket) socket.binaryType = 'arraybuffer';

    socket.addEventListener('open', () => this.emit('open'));
    socket.addEventListener('message', (e) => this.emit('message', toBytes(e.data)));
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
    if (!this.socket) return;
    try { this.socket.close(code, reason) } catch (_e) { /* already closed */ }
    this.socket = null;
  }

  isOpen() {
  return !!(this.socket && this.socket.readyState === 1);
  }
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
