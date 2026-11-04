import { Transport, setWebSocket } from './transport.js';
import { resolveSerializer } from './serializer.js';
import {
  encodeFrame,
  decodeFrame,
  validEventName,
} from './protocol.js';

export { setWebSocket };

const LOCAL_EVENTS = new Set([
  'connect',
  'disconnect',
  'error',
  'ack_timeout',
  'reconnect_attempt',
  'reconnect_failed',
  'recovered',
]);

export class Rennari {
  constructor(url, opts = {}) {
    this.url = url;
    this.serializer = resolveSerializer(opts.serializer);
    this.maxBytes = opts.maxBytes ?? 64 * 1024;
    this.defaultAckTimeout = opts.ackTimeout ?? 5000;
    this.defaultRetries = opts.retries ?? 3;
    this.defaultNamespace = '/';

    this._transport = null;
    this._handlers = new Map();
    this._namespaces = new Map();
    this._namespaces.set('/', this._makeNamespace('/'));

    this._nextId = 0;
    this._pending = new Map();

    this._lastOffset = -1;
    this._sessionId = null;

    this._connectQueue = [];
  }

  on(event, cb) {
    this._onEvent('/', event, cb);
    return this;
  }

  off(event, cb) {
    this._offEvent('/', event, cb);
    return this;
  }

  emit(event, payload) {
    return this._emit('/', event, payload, null);
  }

  emitWithAck(event, payload, opts = {}) {
    return this._emitWithAck('/', event, payload, opts);
  }

  of(name) {
    let ns = this._namespaces.get(name);
    if (!ns) {
      ns = this._makeNamespace(name);
      this._namespaces.set(name, ns);
    }
    return ns;
  }

  get sessionId() {
    return this._sessionId;
  }

  get lastOffset() {
    return this._lastOffset;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const transport = new Transport(this.url);
      this._transport = transport;

      transport.on('open', () => {
        this._fireLocal('/', 'connect');
        for (const [, ns] of this._namespaces) {
          if (ns.name !== '/') {
            transport.send(encodeFrame('rennari_nsp', { name: ns.name }, {
              serializer: this.serializer.name,
            }));
          }
        }
        for (const fn of this._connectQueue) fn();
        this._connectQueue = [];
        resolve();
      });

      transport.on('message', (bytes) => this._onMessage(bytes));
      transport.on('close', (code, reason) => {
        this._fireLocal('/', 'disconnect', { code, reason });
      });
      transport.on('error', (err) => {
        this._fireLocal('/', 'error', err);
        reject(err);
      });

      transport.connect();
    });
  }

  disconnect(code = 1000, reason = 'client_disconnect') {
    if (this._transport) this._transport.close(code, reason);
  }

  _makeNamespace(name) {
    const self = this;
    return {
      name,
      on(event, cb) { self._onEvent(name, event, cb); return this; },
      off(event, cb) { self._offEvent(name, event, cb); return this; },
      emit(event, payload) { return self._emit(name, event, payload, null); },
      emitWithAck(event, payload, opts) {
        return self._emitWithAck(name, event, payload, opts);
      },
    };
  }

  _onEvent(nsp, event, cb) {
    if (!LOCAL_EVENTS.has(event) && !validEventName(event)) {
      throw new Error(`invalid event name '${event}'`);
    }
    if (typeof cb !== 'function') throw new Error('handler must be a function');
    const key = `${nsp}\u0000${event}`;
    let list = this._handlers.get(key);
    if (!list) {
      list = [];
      this._handlers.set(key, list);
    }
    list.push(cb);
  }

  _offEvent(nsp, event, cb) {
    const key = `${nsp}\u0000${event}`;
    const list = this._handlers.get(key);
    if (!list) return;
    if (!cb) { this._handlers.delete(key); return; }
    const i = list.indexOf(cb);
    if (i >= 0) list.splice(i, 1);
  }

  _fireLocal(nsp, event, ...args) {
    const list = this._handlers.get(`${nsp}\u0000${event}`) || [];
    for (const cb of list.slice()) {
      try { cb(...args) } catch (e) { console.error('rennari handler error', e); }
    }
  }

  _emit(nsp, event, payload, id) {
    if (!validEventName(event)) {
      throw new Error(`invalid event name '${event}'`);
    }
    if (!this._transport || !this._transport.isOpen()) {
      throw new Error('rennari: not connected');
    }
    const bytes = encodeFrame(event, payload, {
      serializer: this.serializer.name,
      id,
    });
    this._transport.send(bytes);
  }

  _emitWithAck(nsp, event, payload, opts = {}) {
    return new Promise((resolve, reject) => {
      const timeout = opts.timeout ?? this.defaultAckTimeout;
      const retries = opts.retries ?? this.defaultRetries;
      const id = ++this._nextId;
      const entry = {
        nsp,
        event,
        payload,
        id,
        timeout,
        retries,
        attempt: 0,
        resolve,
        reject,
        timer: null,
      };
      this._pending.set(id, entry);
      this._sendPending(id);
    });
  }

  _sendPending(id) {
    const entry = this._pending.get(id);
    if (!entry) return;
    if (entry.attempt > entry.retries) {
      this._pending.delete(id);
      this._fireLocal('/', 'ack_timeout', {
        event: entry.event,
        payload: entry.payload,
      });
      entry.reject(new Error(`ack timeout for '${entry.event}'`));
      return;
    }
    entry.attempt++;
    try {
      this._emit(entry.nsp, entry.event, entry.payload, entry.id);
    } catch (e) {
      this._pending.delete(id);
      entry.reject(e);
      return;
    }
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      this._sendPending(id);
    }, entry.timeout);
  }

  _onMessage(bytes) {
    const frame = decodeFrame(bytes, {
      serializer: this.serializer.name,
      max_bytes: this.maxBytes,
    });
    if (!frame) {
      this._fireLocal('/', 'error', new Error('bad frame'));
      return;
    }

    if (frame.o !== undefined && frame.o > this._lastOffset) {
      this._lastOffset = frame.o;
    }

    if (frame.e === 'rennari_session') {
      this._sessionId = frame.d.id;
      return;
    }
    if (frame.e === 'rennari_nsp_ok') {
      return;
    }
    if (frame.e === 'rennari_ack') {
      const entry = this._pending.get(frame.d.id);
      if (entry) {
        clearTimeout(entry.timer);
        this._pending.delete(frame.d.id);
        entry.resolve(frame.d);
      }
      return;
    }

    this._fireLocal(this.defaultNamespace, frame.e, frame.d, frame);
  }
}

export default Rennari;
