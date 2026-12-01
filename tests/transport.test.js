import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transport, setWebSocket } from '../src/transport.js';

class FakeSocket {
  static last = null;
  binaryType = 'blob';
  constructor(url, opts) {
    this.url = url;
    this.opts = opts;
    this.readyState = 0;
    this.sent = [];
    this.closed = null;
    this.listeners = {};
    FakeSocket.last = this;
  }
  addEventListener(type, cb) { (this.listeners[type] ??= []).push(cb); }
  fire(type, event = {}) { for (const cb of this.listeners[type] || []) cb(event); }
  send(bytes) { this.sent.push(bytes); }
  close(code, reason) { this.closed = { code, reason }; }
}

function withGlobal(name, value, fn) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    value, configurable: true, writable: true,
  });
  try {
    return fn();
  } finally {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete globalThis[name];
  }
}

function withFakeSocket(fn) {
  return withGlobal('WebSocket', FakeSocket, fn);
}

// --- construction ---------------------------------------------------

test('cannot send before connect', () => {
  const t = new Transport('ws://x');
  assert.throws(() => t.send(new Uint8Array()), /not connected/);
});

test('rejects unknown transport event name', () => {
  const t = new Transport('ws://x');
  assert.throws(() => t.on('bogus', () => {}), /unknown transport event/);
});

test('isOpen is false before connect', () => {
  assert.equal(new Transport('ws://x').isOpen(), false);
});

test('throws when no WebSocket implementation exists', () => {
  withGlobal('WebSocket', undefined, () => {
    const t = new Transport('ws://x');
    assert.throws(() => t.connect(), /no WebSocket implementation/);
  });
});

test('setWebSocket installs the constructor', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  try {
    setWebSocket(FakeSocket);
    assert.equal(globalThis.WebSocket, FakeSocket);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'WebSocket', saved);
    else delete globalThis.WebSocket;
  }
});

// --- headers --------------------------------------------------------

test('without headers the constructor gets only the url', () => {
  withFakeSocket(() => {
    new Transport('ws://x').connect();
    assert.equal(FakeSocket.last.url, 'ws://x');
    assert.equal(FakeSocket.last.opts, undefined);
  });
});

test('headers are forwarded to the WebSocket constructor', () => {
  withFakeSocket(() => {
    const headers = { 'X-Rennari-App-Token': 'test-value' };
    new Transport('ws://x', { headers }).connect();
    assert.deepEqual(FakeSocket.last.opts, { headers });
  });
});

test('headers are rejected in a browser', () => {
  withGlobal('document', {}, () => {
    withFakeSocket(() => {
      const t = new Transport('ws://x', { headers: { a: 'b' } });
      assert.throws(() => t.connect(), /not supported in browsers/);
    });
  });
});

// --- events and data ------------------------------------------------

test('binaryType is set to arraybuffer', () => {
  withFakeSocket(() => {
    new Transport('ws://x').connect();
    assert.equal(FakeSocket.last.binaryType, 'arraybuffer');
  });
});

test('open event is forwarded and isOpen follows readyState', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x');
    let opened = false;
    t.on('open', () => { opened = true; });
    t.connect();
    assert.equal(t.isOpen(), false);
    FakeSocket.last.readyState = 1;
    FakeSocket.last.fire('open');
    assert.equal(opened, true);
    assert.equal(t.isOpen(), true);
  });
});

test('message data is converted to Uint8Array', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x');
    const got = [];
    t.on('message', (b) => got.push(b));
    t.connect();
    const s = FakeSocket.last;
    s.fire('message', { data: new Uint8Array([1, 2]) });
    s.fire('message', { data: new Uint8Array([3, 4]).buffer });
    s.fire('message', { data: 'ab' });
    assert.ok(got.every((b) => b instanceof Uint8Array));
    assert.deepEqual(Array.from(got[0]), [1, 2]);
    assert.deepEqual(Array.from(got[1]), [3, 4]);
    assert.deepEqual(Array.from(got[2]), [97, 98]);
  });
});

test('Blob-like message data is converted asynchronously', async () => {
  const bytes = await withFakeSocket(() => {
    const t = new Transport('ws://x');
    const result = new Promise((resolve) => t.on('message', resolve));
    t.connect();
    FakeSocket.last.fire('message', {
      data: { arrayBuffer: async () => new Uint8Array([9]).buffer },
    });
    return result;
  });
  assert.deepEqual(Array.from(bytes), [9]);
});

test('unsupported message data emits error', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x');
    let err = null;
    t.on('error', (e) => { err = e; });
    t.connect();
    FakeSocket.last.fire('message', { data: 42 });
    assert.match(err.message, /unsupported message data type/);
  });
});

test('close event carries code and reason', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x');
    let info = null;
    t.on('close', (code, reason) => { info = { code, reason }; });
    t.connect();
    FakeSocket.last.fire('close', { code: 4001, reason: 'unauthorized' });
    assert.deepEqual(info, { code: 4001, reason: 'unauthorized' });
  });
});

test('send passes bytes to the socket', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x').connect();
    const bytes = new Uint8Array([1]);
    t.send(bytes);
    assert.equal(FakeSocket.last.sent[0], bytes);
  });
});

test('a throwing listener does not break other listeners', () => {
  withFakeSocket(() => {
    const t = new Transport('ws://x');
    let second = false;
    t.on('open', () => { throw new Error('boom'); });
    t.on('open', () => { second = true; });
    t.connect();
    FakeSocket.last.fire('open');
    assert.equal(second, true);
  });
});

// --- close codes ----------------------------------------------------

test('close keeps allowed codes', () => {
  withFakeSocket(() => {
    for (const code of [1000, 3000, 4001, 4999]) {
      const t = new Transport('ws://x').connect();
      t.close(code, 'why');
      assert.deepEqual(FakeSocket.last.closed, { code, reason: 'why' });
    }
  });
});

test('close replaces reserved codes with 1000', () => {
  withFakeSocket(() => {
    for (const code of [1006, 1005, 999, 5000]) {
      const t = new Transport('ws://x').connect();
      t.close(code, 'why');
      assert.equal(FakeSocket.last.closed.code, 1000);
    }
  });
});

test('close without a socket does nothing', () => {
  assert.doesNotThrow(() => new Transport('ws://x').close(1000, 'x'));
});
