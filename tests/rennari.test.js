import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    });
    this._fire('message', bytes);
  }
}

// The first call to _newTransport() returns the fake that is handed back to
// the test. Later calls (reconnects) get a fresh fake that inherits
// failConnect from the first one, and are collected in `first.all`.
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
    rennari._transport = fake;
    return fake;
  };
  return first;
}

// --- connect and dispatch -------------------------------------------

test('connect fires local connect', async () => {
  const client = new Rennari('ws://x');
  let fired = false;
  client.on('connect', () => { fired = true; });
  withFake(client);
  await client.connect();
  assert.equal(fired, true);
});

test('connect rejects when closed before open', async () => {
  const client = new Rennari('ws://x', { reconnection: false });
  const fake = withFake(client);
  fake.failConnect = true;
  await assert.rejects(client.connect(), /closed before open/);
});

test('incoming custom event dispatched to handler', async () => {
  const client = new Rennari('ws://x');
  withFake(client);
  let got = null;
  client.on('smile', (payload) => { got = payload; });
  await client.connect();
  client._transport.incoming({ e: 'smile', d: { n: 42 } });
  assert.deepEqual(got, { n: 42 });
});

test('off removes a handler', async () => {
  const client = new Rennari('ws://x');
  withFake(client);
  let count = 0;
  const cb = () => count++;
  client.on('smile', cb);
  client.off('smile', cb);
  await client.connect();
  client._transport.incoming({ e: 'smile', d: {} });
  assert.equal(count, 0);
});

// --- namespaces -----------------------------------------------------

test('of returns the same namespace object each time', () => {
  const client = new Rennari('ws://x');
  assert.equal(client.of('/chat'), client.of('/chat'));
  assert.notEqual(client.of('/chat'), client.of('/admin'));
});

// --- emit -----------------------------------------------------------

test('emit sends an encoded frame', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  client.emit('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  const frame = decodeFrame(fake.sent[0]);
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('emit throws when not connected', () => {
  const client = new Rennari('ws://x', { reconnection: false });
  assert.throws(() => client.emit('smile', {}), /not connected/);
});

test('emit rejects invalid event name', () => {
  const client = new Rennari('ws://x');
  assert.throws(() => client.emit('bad\n', {}), /invalid event name/);
});

// --- acks -----------------------------------------------------------

test('emitWithAck resolves when rennari_ack arrives', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 50, retries: 0 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  const sent = decodeFrame(fake.sent[0]);
  assert.ok(sent.id > 0);
  fake.incoming({ e: 'rennari_ack', d: { id: sent.id } });
  const ack = await p;
  assert.deepEqual(ack, { id: sent.id });
});

test('emitWithAck times out and rejects', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 30, retries: 0 });
  withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  await assert.rejects(p, /ack timeout/);
});

test('emitWithAck retries on timeout then succeeds', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 2 });
  const fake = withFake(client);
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  assert.equal(fake.sent.length, 1);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(fake.sent.length, 2);
  const sent = decodeFrame(fake.sent[1]);
  fake.incoming({ e: 'rennari_ack', d: { id: sent.id } });
  await p;
});

test('emitWithAck fires ack_timeout local event', async () => {
  const client = new Rennari('ws://x', { ackTimeout: 20, retries: 0 });
  withFake(client);
  let fired = false;
  client.on('ack_timeout', () => { fired = true; });
  await client.connect();
  const p = client.emitWithAck('smile', { n: 1 });
  await assert.rejects(p);
  assert.equal(fired, true);
});

// --- session and offset --------------------------------------------

test('rennari_session frame stores session id', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'rennari_session', d: { id: 'abc123' }, o: 1 });
  assert.equal(client.sessionId, 'abc123');
  assert.equal(client.lastOffset, 1);
});

test('offset is tracked from any frame', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  fake.incoming({ e: 'smile', d: {}, o: 5 });
  assert.equal(client.lastOffset, 5);
  fake.incoming({ e: 'smile', d: {}, o: 3 });
  assert.equal(client.lastOffset, 5);
});

// --- reconnect and recovery ----------------------------------------

test('unexpected close schedules reconnect', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 10,
    reconnectionDelayMax: 20,
    reconnectionJitter: 0,
    reconnectionAttempts: 2,
  });
  const fake = withFake(client);
  await client.connect();
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  fake._open = false;
  fake._fire('close', 1006, 'abnormal');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(attempts >= 1, 'reconnect attempted at least once');
  assert.equal(client.connected, true, 'reconnect succeeded');
  client.disconnect();
});

test('intentional disconnect does not reconnect', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 10, reconnectionDelayMax: 20, reconnectionJitter: 0,
  });
  withFake(client);
  await client.connect();
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  client.disconnect(); // FakeTransport.close() fires the close event itself
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(attempts, 0, 'no reconnect after intentional disconnect');
});

test('reconnect_failed fires after attempts exhausted', async () => {
  const client = new Rennari('ws://x', {
    reconnectionDelay: 10,
    reconnectionDelayMax: 20,
    reconnectionJitter: 0,
    reconnectionAttempts: 2,
  });
  const fake = withFake(client);
  await client.connect();
  let failed = false;
  let attempts = 0;
  client.on('reconnect_failed', () => { failed = true; });
  client.on('reconnect_attempt', () => { attempts++; });
  fake.failConnect = true; // read by fakes created for reconnects
  for (const f of fake.all) f.failConnect = true;
  fake._open = false;
  fake._fire('close', 1006, 'abnormal');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(
    failed,
    true,
    `state: failed=${failed} attempts=${attempts} counter=${client._reconnectAttempts}`
  );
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
  fake._open = false;
  fake._fire('close', 1006, 'abnormal');
  assert.ok(delay >= 50 && delay <= 150, `delay ${delay} outside 50..150`);
  client.disconnect(); // cancel the pending reconnect timer
});

test('emit while disconnected queues when reconnection is on', async () => {
  const client = new Rennari('ws://x', { reconnection: true });
  withFake(client);
  client.emit('smile', { n: 1 });
  assert.equal(client._outbox.length, 1);
});

test('emit while disconnected throws when reconnection is off', () => {
  const client = new Rennari('ws://x', { reconnection: false });
  assert.throws(() => client.emit('smile', {}), /not connected/);
});

test('recovered fires on rennari_resumed', async () => {
  const client = new Rennari('ws://x');
  const fake = withFake(client);
  await client.connect();
  let recovered = null;
  client.on('recovered', (payload) => { recovered = payload; });
  fake.incoming({ e: 'rennari_resumed', d: { offset: 42 } });
  assert.deepEqual(recovered, { offset: 42 });
});
