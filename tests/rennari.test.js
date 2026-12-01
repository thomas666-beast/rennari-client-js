import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode } from '@msgpack/msgpack';
import { Rennari } from '../src/rennari.js';
import { encodeFrame, decodeFrame } from '../src/protocol.js';

class FakeTransport {
  failConnect = false;

  constructor() {
    this.listeners = { open: [], message: [], close: [], error: [] };
    this.sent = [];
    this._open = false;
  }

  on(evt, cb) { this.listeners[evt].push(cb); return this; }

  connect() {
    if (this.failConnect) {
      queueMicrotask(() => this._fire('close', 1006, 'fail'));
      return;
    }
    this._open = true;
    queueMicrotask(() => this._fire('open'));
  }

  isOpen() { return this._open; }
  send(bytes) { this.sent.push(bytes); }
  close() { this._open = false; this._fire('close', 1000, 'test'); }

  _fire(evt, ...args) {
    for (const cb of this.listeners[evt]) cb(...args);
  }

  incoming(frame) {
    const bytes = encodeFrame(frame.e, frame.d, {
      id: frame.id,
      offset: frame.o,
      namespace: frame.n,
    });
    this._fire('message', bytes);
  }

  drop(code = 1006, reason = 'abnormal') {
    this._open = false;
    this._fire('close', code, reason);
  }
}

// The first transport is returned to the test. Reconnects create new fakes
// that inherit failConnect from the first one. All fakes are in `first.all`.
function withFake(rennari) {
  const first = new FakeTransport();
  first.all = [first];
  let calls = 0;
  rennari._newTransport = () => {
    const fake = calls++ === 0 ? first : new FakeTransport();
    if (fake !== first) {
      fake.failConnect = first.failConnect;
      first.all.push(fake);
    }
    return fake;
  };
  return first;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAST = {
  reconnectionDelay: 10,
  reconnectionDelayMax: 20,
  reconnectionJitter: 0,
};

// --- connect and dispatch -------------------------------------------

test('connect fires local connect and sets connected', async () => {
  const client = new Rennari('ws://x');
  let fired = false;
  client.on('connect', () => { fired = true; });
  withFake(client);
  await client.connect();
  assert.equal(fired, true);
  assert.equal(client.connected, true);
});

test('connect rejects when closed before open', async () => {
  const client = new Rennari('ws://x', { reconnection: false });
  withFake(client).failConnect = true;
  await assert.rejects(client.connect(), /closed before open/);
});

test('connect rejects on transport error before open', async () => {
  const client = new Rennari('ws://x', { reconnection: false });
  const fake = withFake(client);
  fake.connect = () => queueMicrotask(() => fake._fire('error', new Error('boom')));
  await assert.rejects(client.connect(), /boom/);
});

test('incoming custom event is dispatched with payload and frame', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  let got = null;
  let frame = null;
  client.on('smile', (payload, f) => { got = payload; frame = f; });
  await client.connect();
  fake.incoming({ e: 'smile', d: { n: 42 }, o: 3 });
  assert.deepEqual(got, { n: 42 });
  assert.equal(frame.e, 'smile');
});

test('off removes one handler, off without cb removes all', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  let a = 0;
  let b = 0;
  const cbA = () => a++;
  client.on('smile', cbA);
  client.on('smile', () => b++);
  client.off('smile', cbA);
  await client.connect();
  fake.incoming({ e: 'smile', d: {} });
  assert.deepEqual([a, b], [0, 1]);
  client.off('smile');
  fake.incoming({ e: 'smile', d: {} });
  assert.deepEqual([a, b], [0, 1]);
});

test('on rejects invalid event names and non-function handlers', () => {
  const client = new Rennari('ws://x');
  assert.throws(() => client.on('bad\n', () => {}), /invalid event name/);
  assert.throws(() => client.on('smile', 'nope'), /handler must be a function/);
});

test('a throwing handler does not stop other handlers', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  const realError = console.error;
  console.error = () => {};
  try {
    let second = false;
    client.on('smile', () => { throw new Error('boom'); });
    client.on('smile', () => { second = true; });
    await client.connect();
    fake.incoming({ e: 'smile', d: {} });
    assert.equal(second, true);
  } finally {
    console.error = realError;
  }
});

test('a bad frame fires the error event', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  let err = null;
  client.on('error', (e) => { err = e; });
  await client.connect();
  fake._fire('message', new Uint8Array([0xff, 0xff, 0xff]));
  assert.match(err.message, /bad frame/);
});

// --- namespaces -----------------------------------------------------

test('of returns the same namespace object for the same name', () => {
  const client = new Rennari('ws://x');
  assert.equal(client.of('/chat'), client.of('/chat'));
  assert.notEqual(client.of('/chat'), client.of('/admin'));
});

test('namespace frames reach only that namespace', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  const chat = client.of('/chat');
  let inChat = null;
  let inDefault = null;
  chat.on('hello_back', (p) => { inChat = p; });
  client.on('hello_back', (p) => { inDefault = p; });
  await client.connect();
  fake.incoming({ e: 'hello_back', d: { n: 1 }, n: '/chat' });
  assert.deepEqual(inChat, { n: 1 });
  assert.equal(inDefault, null);
});

test('namespace emit tags the frame with n', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  const chat = client.of('/chat');
  await client.connect();
  fake.sent.length = 0;
  chat.emit('hello', { n: 1 });
  assert.deepEqual(decode(fake.sent[0]), { e: 'hello', d: { n: 1 }, n: '/chat' });
});

test('default namespace emit has no n', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  client.emit('smile', { n: 1 });
  assert.deepEqual(decode(fake.sent[0]), { e: 'smile', d: { n: 1 } });
});

test('connect announces non-default namespaces', async () => {
  const client = new Rennari('ws://x');
  client.of('/chat');
  const fake = withFake(client);
  await client.connect();
  assert.deepEqual(decodeFrame(fake.sent[0]), { e: 'rennari_nsp', d: { name: '/chat' } });
});

test('namespace off removes handlers', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  const chat = client.of('/chat');
  let count = 0;
  const cb = () => count++;
  chat.on('x', cb);
  chat.off('x', cb);
  await client.connect();
  fake.incoming({ e: 'x', d: {}, n: '/chat' });
  assert.equal(count, 0);
});

// --- emit and outbox ------------------------------------------------

test('emit sends an encoded frame', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  client.emit('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  assert.deepEqual(decodeFrame(fake.sent[0]), { e: 'smile', d: { n: 1 } });
});

test('emit uses the json serializer when configured', async () => {
  const client = new Rennari('ws://x', { serializer: 'json' });
  const fake = withFake(client);
  await client.connect();
  client.emit('smile', { n: 1 });
  assert.equal(new TextDecoder().decode(fake.sent[0]), '{"e":"smile","d":{"n":1}}');
});

test('emit throws when not connected and reconnection is off', () => {
  const client = new Rennari('ws://x', { reconnection: false });
  assert.throws(() => client.emit('smile', {}), /not connected/);
});

test('emit rejects invalid event name', () => {
  const client = new Rennari('ws://x');
  assert.throws(() => client.emit('bad\n', {}), /invalid event name/);
});

test('emit while disconnected is queued and sent after connect', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  client.emit('smile', { n: 1 });
  assert.equal(fake.sent.length, 0);
  await client.connect();
  assert.deepEqual(decodeFrame(fake.sent.at(-1)), { e: 'smile', d: { n: 1 } });
});

test('outbox rejects sends beyond maxOutbox', () => {
  const client = new Rennari('ws://x', { maxOutbox: 1 });
  client.emit('smile', {});
  assert.throws(() => client.emit('smile', {}), /outbox full/);
});

test('disconnect clears the outbox', () => {
  const client = new Rennari('ws://x');
  client.emit('smile', {});
  client.disconnect();
  assert.equal(client._outbox.length, 0);
});

// --- acknowledgements -----------------------------------------------

test('emitWithAck resolves when rennari_ack arrives', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 50, retries: 0 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  const sent = decodeFrame(fake.sent[0]);
  assert.ok(sent.id > 0);
  fake.incoming({ e: 'rennari_ack', d: { id: sent.id } });
  assert.deepEqual(await p, { id: sent.id });
});

test('emitWithAck times out and rejects', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 30, retries: 0 });
  withFake(client);
  await client.connect();
  await assert.rejects(client.emitWithAck('smile', { n: 1 }), /ack timeout/);
});

test('emitWithAck retries on timeout then succeeds', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 2 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  await sleep(30);
  assert.equal(fake.sent.length, 2);
  const sent = decodeFrame(fake.sent[1]);
  fake.incoming({ e: 'rennari_ack', d: { id: sent.id } });
  await p;
});

test('emitWithAck resends with the same id', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 1 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', {});
  await assert.rejects(p, /ack timeout/);
  assert.equal(fake.sent.length, 2);
  assert.equal(decodeFrame(fake.sent[0]).id, decodeFrame(fake.sent[1]).id);
});

test('emitWithAck fires the ack_timeout local event', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 0 });
  withFake(client);
  let info = null;
  client.on('ack_timeout', (i) => { info = i; });
  await client.connect();
  await assert.rejects(client.emitWithAck('smile', { n: 1 }));
  assert.deepEqual(info, { event: 'smile', payload: { n: 1 } });
});

test('emitWithAck per-call options override defaults', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 5000, retries: 3 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', {}, { timeout: 20, retries: 0 });
  await assert.rejects(p, /ack timeout/);
  assert.equal(fake.sent.length, 1);
});

test('emitWithAck rejects an invalid event name', async () => {
  const client = new Rennari('ws://x');
  await assert.rejects(client.emitWithAck('bad\n', {}), /invalid event name/);
});

test('emitWithAck on a namespace tags the frame', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 0 });
  const fake = withFake(client);
  const chat = client.of('/chat');
  await client.connect();
  fake.sent.length = 0;
  const p = chat.emitWithAck('hello', {});
  assert.equal(decode(fake.sent[0]).n, '/chat');
  await assert.rejects(p);
});

test('disconnect rejects pending acknowledgements', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 5000 });
  withFake(client);
  await client.connect();
  const check = assert.rejects(client.emitWithAck('smile', {}), /disconnected/);
  client.disconnect();
  await check;
});

// --- authentication -------------------------------------------------

test('auth option is the first frame sent', async () => {
  const client = new Rennari('ws://x', { auth: () => ({ token: 'abc' }) });
  const fake = withFake(client);
  client.emit('smile', { n: 1 });
  await client.connect();
  assert.deepEqual(decodeFrame(fake.sent[0]), { e: 'auth', d: { token: 'abc' } });
  assert.equal(decodeFrame(fake.sent.at(-1)).e, 'smile');
});

test('auth option accepts a plain object and a custom event', async () => {
  const client = new Rennari('ws://x', { auth: { token: 'abc' }, authEvent: 'login' });
  const fake = withFake(client);
  await client.connect();
  assert.deepEqual(decodeFrame(fake.sent[0]), { e: 'login', d: { token: 'abc' } });
});

test('a throwing auth function rejects connect and fires error', async () => {
  const client = new Rennari('ws://x', {
    auth: () => { throw new Error('no token'); },
    reconnection: false,
  });
  withFake(client);
  let err = null;
  client.on('error', (e) => { err = e; });
  await assert.rejects(client.connect(), /no token/);
  assert.match(err.message, /no token/);
});

test('headers option is passed to the transport', () => {
  const client = new Rennari('ws://x', { headers: { 'X-Rennari-App-Token': 'test' } });
  assert.deepEqual(client.headers, { 'X-Rennari-App-Token': 'test' });
});

test('close 4001 does not reconnect', async () => {
  const client = new Rennari('ws://x', FAST);
  const fake = withFake(client);
  await client.connect();
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  fake.drop(4001, 'unauthorized');
  await sleep(40);
  assert.equal(attempts, 0);
});

// --- session and offset ---------------------------------------------

test('rennari_session stores the session id and offset', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc123' }, o: 1 });
  assert.equal(client.sessionId, 'abc123');
  assert.equal(client.lastOffset, 1);
});

test('offset only moves forward', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'smile', d: {}, o: 5 });
  fake.incoming({ e: 'smile', d: {}, o: 3 });
  assert.equal(client.lastOffset, 5);
});

test('internal frames are not dispatched to user handlers', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  let seen = 0;
  client.on('rennari_session', () => seen++);
  client.on('rennari_ack', () => seen++);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'a' } });
  fake.incoming({ e: 'rennari_ack', d: { id: 999 } });
  assert.equal(seen, 0);
});

test('rennari_resumed fires recovered', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  let recovered = null;
  client.on('recovered', (p) => { recovered = p; });
  fake.incoming({ e: 'rennari_resumed', d: { offset: 42 } });
  assert.deepEqual(recovered, { offset: 42 });
});

test('rennari_resume_failed clears the session', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc' }, o: 4 });
  fake.incoming({ e: 'rennari_resume_failed', d: {} });
  assert.equal(client.sessionId, null);
  assert.equal(client.lastOffset, -1);
});

// --- reconnection and recovery --------------------------------------

test('unexpected close schedules a reconnect that succeeds', async () => {
  const client = new Rennari('ws://x', { ...FAST, reconnectionAttempts: 2 });
  const fake = withFake(client);
  await client.connect();
  let attempts = 0;
  let disconnected = null;
  client.on('reconnect_attempt', () => { attempts++; });
  client.on('disconnect', (i) => { disconnected = i; });
  fake.drop(1006, 'abnormal');
  assert.deepEqual(disconnected, { code: 1006, reason: 'abnormal' });
  await sleep(40);
  assert.ok(attempts >= 1);
  assert.equal(client.connected, true);
  client.disconnect();
});

test('intentional disconnect does not reconnect', async () => {
  const client = new Rennari('ws://x', FAST);
  withFake(client);
  await client.connect();
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  client.disconnect();
  await sleep(40);
  assert.equal(attempts, 0);
  assert.equal(client.connected, false);
});

test('reconnection false never reconnects', async () => {
  const client = new Rennari('ws://x', { ...FAST, reconnection: false });
  const fake = withFake(client);
  await client.connect();
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  fake.drop();
  await sleep(40);
  assert.equal(attempts, 0);
});

test('reconnect_failed fires after attempts are exhausted', async () => {
  const client = new Rennari('ws://x', { ...FAST, reconnectionAttempts: 2 });
  const fake = withFake(client);
  await client.connect();
  let failed = false;
  let attempts = 0;
  client.on('reconnect_failed', () => { failed = true; });
  client.on('reconnect_attempt', () => { attempts++; });
  fake.failConnect = true;
  fake.drop();
  await sleep(300);
  assert.equal(failed, true);
  assert.equal(attempts, 2);
});

test('reconnect delay stays within jitter bounds', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 100,
    reconnectionDelayMax: 5000,
    reconnectionJitter: 0.5,
    reconnectionAttempts: 1,
  });
  const fake = withFake(client);
  await client.connect();
  let delay = null;
  client.on('reconnect_attempt', (info) => { delay = info.delay; });
  fake.failConnect = true;
  fake.drop();
  assert.ok(delay >= 50 && delay <= 150, `delay ${delay} outside 50..150`);
  client.disconnect();
});

test('reconnect delay never exceeds reconnectionDelayMax', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 1000,
    reconnectionDelayMax: 1200,
    reconnectionJitter: 0.5,
    reconnectionAttempts: 1,
  });
  const fake = withFake(client);
  await client.connect();
  let delay = null;
  client.on('reconnect_attempt', (info) => { delay = info.delay; });
  fake.drop();
  assert.ok(delay <= 1200);
  client.disconnect();
});

test('reconnect sends rennari_resume with session and offset', async () => {
  const client = new Rennari('ws://x', FAST);
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc123' }, o: 4 });
  fake.drop();
  await sleep(40);
  assert.deepEqual(decodeFrame(fake.all[1].sent[0]), {
    e: 'rennari_resume',
    d: { session_id: 'abc123', offset: 4 },
  });
  client.disconnect();
});

test('reconnect does not resume when recovery is off', async () => {
  const client = new Rennari('ws://x', { ...FAST, recovery: false });
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc123' }, o: 4 });
  fake.drop();
  await sleep(40);
  assert.equal(fake.all[1].sent.length, 0);
  client.disconnect();
});

test('reconnect does not resume after the recovery window', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 50,
    reconnectionDelayMax: 60,
    reconnectionJitter: 0,
    recoveryWindow: 10,
  });
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc123' }, o: 4 });
  fake.drop();
  await sleep(120);
  assert.equal(fake.all[1].sent.length, 0);
  client.disconnect();
});

test('queued emits are sent after a reconnect', async () => {
  const client = new Rennari('ws://x', FAST);
  const fake = withFake(client);
  await client.connect();
  fake.drop();
  client.emit('smile', { n: 9 });
  await sleep(40);
  assert.deepEqual(decodeFrame(fake.all[1].sent.at(-1)), { e: 'smile', d: { n: 9 } });
  client.disconnect();
});
