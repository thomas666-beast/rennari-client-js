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

// Close code the server uses for "unauthorized". The client does not retry on it.
const CLOSE_UNAUTHORIZED = 4001;

export class Rennari {
  constructor(url, opts = {}) {
    this.url = url;
    this.serializer = resolveSerializer(opts.serializer);
    this.maxBytes = opts.maxBytes ?? 64 * 1024;
    this.defaultAckTimeout = opts.ackTimeout ?? 5000;
    this.defaultRetries = opts.retries ?? 3;
    this.defaultNamespace = '/';

    // Auth. `headers` works in Node (ws) only. `auth` works everywhere.
    this.headers = opts.headers ?? null;
    this.auth = opts.auth ?? null;
    this.authEvent = opts.authEvent ?? 'auth';

    this.maxOutbox = opts.maxOutbox ?? 1000;

    this.reconnection = opts.reconnection ?? true;
    this.reconnectionDelay = opts.reconnectionDelay ?? 1000;
    this.reconnectionDelayMax = opts.reconnectionDelayMax ?? 5000;
    this.reconnectionAttempts = opts.reconnectionAttempts ?? Infinity;
    this.reconnectionJitter = opts.reconnectionJitter ?? 0.5;

    this.recovery = opts.recovery ?? true;
    this.recoveryWindow = opts.recoveryWindow ?? 120000;

    this._transport = null;
    this._handlers = new Map();
    this._namespaces = new Map();
    this._namespaces.set('/', this._makeNamespace('/'));

    this._nextId = 0;
    this._pending = new Map();

    this._lastOffset = -1;
    this._sessionId = null;
    this._sessionExpiresAt = 0;

    this._connectQueue = [];
    this._outbox = [];
    this._intentionalDisconnect = false;
    this._reconnectAttempts = 0;
    this._reconnectTimer = null;
    this._connected = false;
  }

  on(event, cb) { this._onEvent('/', event, cb); return this; }
  off(event, cb) { this._offEvent('/', event, cb); return this; }
  emit(event, payload) { return this._emit('/', event, payload, null); }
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

  get sessionId() { return this._sessionId; }
  get lastOffset() { return this._lastOffset; }
  get connected() { return this._connected; }

  connect() {
    this._intentionalDisconnect = false;
    return this._open();
  }

  disconnect(code = 1000, reason = 'client_disconnect') {
    this._intentionalDisconnect = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    for (const [id, entry] of this._pending) {
      clearTimeout(entry.timer);
      this._pending.delete(id);
      entry.reject(new Error('rennari: disconnected'));
    }
    this._outbox = [];
    if (this._transport) this._transport.close(code, reason);
    this._connected = false;
  }

  _newTransport() {
    return new Transport(this.url, { headers: this.headers });
  }

  _open() {
    return new Promise((resolve, reject) => {
      const transport = this._newTransport();
      this._transport = transport;
      let opened = false;
      const stale = () => this._transport !== transport;

      transport.on('open', () => {
        if (stale()) return;
        opened = true;
        this._connected = true;
        this._reconnectAttempts = 0;

        // First-message auth must be the very first frame on the socket.
        if (this.auth) {
          try {
            const payload = typeof this.auth === 'function'
              ? this.auth()
              : this.auth;
            transport.send(encodeFrame(this.authEvent, payload, {
              serializer: this.serializer.name,
            }));
          } catch (e) {
            this._fireLocal('/', 'error', e);
            transport.close(CLOSE_UNAUTHORIZED, 'auth_failed');
            reject(e);
            return;
          }
        }

        const useResume = this.recovery
          && this._sessionId
          && Date.now() <= this._sessionExpiresAt;
        if (useResume) {
          transport.send(encodeFrame('rennari_resume', {
            session_id: this._sessionId,
            offset: this._lastOffset,
          }, { serializer: this.serializer.name }));
        }

        for (const [name] of this._namespaces) {
          if (name === '/') continue;
          transport.send(encodeFrame('rennari_nsp', { name }, {
            serializer: this.serializer.name,
          }));
        }

        const queued = this._outbox;
        this._outbox = [];
        for (const op of queued) {
          try { op(transport); } catch (e) {
            this._fireLocal('/', 'error', e);
          }
        }

        for (const fn of this._connectQueue) fn();
        this._connectQueue = [];

        this._fireLocal('/', 'connect');
        resolve();
      });

      transport.on('message', (bytes) => {
        if (stale()) return;
        this._onMessage(bytes);
      });

      transport.on('close', (code, reason) => {
        if (stale()) return;
        this._connected = false;
        if (this._sessionId) {
          this._sessionExpiresAt = Date.now() + this.recoveryWindow;
        }
        this._fireLocal('/', 'disconnect', { code, reason });

        if (!opened) {
          reject(new Error(`rennari: connection closed before open (${code})`));
        }

        if (
          !this._intentionalDisconnect
          && this.reconnection
          && code !== CLOSE_UNAUTHORIZED
        ) {
          this._scheduleReconnect();
        }
      });

      transport.on('error', (err) => {
        if (stale()) return;
        this._fireLocal('/', 'error', err);
        if (!opened) reject(err);
      });

      transport.connect();
    });
  }

  _scheduleReconnect() {
    if (this._reconnectTimer) return;
    if (this._reconnectAttempts >= this.reconnectionAttempts) {
      this._fireLocal('/', 'reconnect_failed');
      return;
    }
    this._reconnectAttempts++;
    const base = Math.min(
      this.reconnectionDelay * Math.pow(2, this._reconnectAttempts - 1),
      this.reconnectionDelayMax
    );
    const jitter = base * this.reconnectionJitter * (Math.random() * 2 - 1);
    const delay = Math.max(
      0,
      Math.min(Math.floor(base + jitter), this.reconnectionDelayMax)
    );

    this._fireLocal('/', 'reconnect_attempt', {
      attempt: this._reconnectAttempts,
      delay,
    });

    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._open().catch(() => { /* errors already reported via 'error' */ });
    }, delay);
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
      try { cb(...args); } catch (e) { console.error('rennari handler error', e); }
    }
  }

  _makeWriter(nsp, event, payload, id) {
    return (transport) => {
      const bytes = encodeFrame(event, payload, {
        serializer: this.serializer.name,
        id,
        namespace: nsp,
      });
      transport.send(bytes);
    };
  }

  // Sends now if open, otherwise queues. `entry` (optional) limits an ack
  // retry to one queued copy.
  _dispatch(writer, entry = null) {
    if (this._transport && this._transport.isOpen()) {
      writer(this._transport);
      return;
    }
    if (!this.reconnection) {
      throw new Error('rennari: not connected');
    }
    if (entry) {
      if (entry.queued) return;
      entry.queued = true;
      const inner = writer;
      writer = (t) => { entry.queued = false; inner(t); };
    }
    if (this._outbox.length >= this.maxOutbox) {
      if (entry) entry.queued = false;
      throw new Error('rennari: outbox full');
    }
    this._outbox.push(writer);
  }

  _emit(nsp, event, payload, id) {
    if (!validEventName(event)) {
      throw new Error(`invalid event name '${event}'`);
    }
    this._dispatch(this._makeWriter(nsp, event, payload, id));
  }

  _emitWithAck(nsp, event, payload, opts = {}) {
    if (!validEventName(event)) {
      return Promise.reject(new Error(`invalid event name '${event}'`));
    }
    return new Promise((resolve, reject) => {
      const timeout = opts.timeout ?? this.defaultAckTimeout;
      const retries = opts.retries ?? this.defaultRetries;
      const id = ++this._nextId;
      const entry = {
        nsp, event, payload, id, timeout, retries,
        attempt: 0, queued: false, resolve, reject, timer: null,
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
      this._dispatch(
        this._makeWriter(entry.nsp, entry.event, entry.payload, entry.id),
        entry
      );
    } catch (e) {
      this._pending.delete(id);
      entry.reject(e);
      return;
    }
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this._sendPending(id), entry.timeout);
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

    const d = frame.d && typeof frame.d === 'object' ? frame.d : {};

    if (frame.e === 'rennari_session') {
      if (d.id !== undefined) {
        this._sessionId = d.id;
        this._sessionExpiresAt = Date.now() + this.recoveryWindow;
      }
      return;
    }
    if (frame.e === 'rennari_resumed') {
      if (d.session_id) {
        this._sessionId = d.session_id;
        this._sessionExpiresAt = Date.now() + this.recoveryWindow;
      }
      this._fireLocal('/', 'recovered', { offset: d.offset });
      return;
    }
    if (frame.e === 'rennari_resume_failed') {
      this._sessionId = null;
      this._sessionExpiresAt = 0;
      this._lastOffset = -1;
      return;
    }
    if (frame.e === 'rennari_nsp_ok') {
      return;
    }
    if (frame.e === 'rennari_ack') {
      const entry = this._pending.get(d.id);
      if (entry) {
        clearTimeout(entry.timer);
        this._pending.delete(d.id);
        entry.resolve(frame.d);
      }
      return;
    }

    const nsp = frame.n ?? '/';
    this._fireLocal(nsp, frame.e, frame.d, frame);
  }
}

export default Rennari;
