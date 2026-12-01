import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Rennari } from '../src/rennari.js';
import { startPerlServer } from './helpers/perl-server.js';

// Runs only when RENNARI_PERL_DIR points to the Perl implementation.
// This is a directory path, not a secret.
const skip = process.env.RENNARI_PERL_DIR
  ? false
  : 'set RENNARI_PERL_DIR to run the Perl integration tests';

let server;
let url;

before(async () => {
  if (skip) return;
  server = await startPerlServer();
  if (!server) throw new Error('could not start perl server');
  url = `ws://127.0.0.1:${server.port}/ws`;
});

after(() => { if (server) server.stop(); });

function within(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function once(client, event) {
  return new Promise((resolve) => client.on(event, resolve));
}

test('connect and receive session', { skip }, async () => {
  const client = new Rennari(url);
  try {
    await client.connect();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(client.sessionId, 'session id assigned');
    assert.ok(client.lastOffset >= 1, 'initial offset present');
  } finally { client.disconnect(); }
});

test('echo round-trip', { skip }, async () => {
  const client = new Rennari(url);
  try {
    const got = once(client, 'echo_back');
    await client.connect();
    client.emit('echo', { text: 'hi' });
    assert.deepEqual(await within(got, 2000, 'echo_back'), { text: 'hi' });
  } finally { client.disconnect(); }
});

test('emitWithAck receives ack', { skip }, async () => {
  const client = new Rennari(url, { ackTimeout: 1000 });
  try {
    await client.connect();
    const ack = await client.emitWithAck('echo', { n: 1 });
    assert.ok(ack.id > 0);
  } finally { client.disconnect(); }
});

test('reply_me returns the handler return value', { skip }, async () => {
  const client = new Rennari(url);
  try {
    const got = once(client, 'reply');
    await client.connect();
    client.emit('reply_me', { x: 7 });
    assert.deepEqual(await within(got, 2000, 'reply'), { got: { x: 7 } });
  } finally { client.disconnect(); }
});

test('namespace dispatches to /chat', { skip }, async () => {
  const client = new Rennari(url);
  const chat = client.of('/chat');
  try {
    const got = new Promise((resolve) => chat.on('hello_back', resolve));
    await client.connect();
    chat.emit('hello', { n: 1 });
    const payload = await within(got, 2000, 'hello_back');
    assert.deepEqual(payload, { from: '/chat', got: { n: 1 } });
  } finally { client.disconnect(); }
});

test('room broadcast reaches both clients', { skip }, async () => {
  const a = new Rennari(url);
  const b = new Rennari(url);
  try {
    await a.connect();
    await b.connect();
    const msgA = once(a, 'room_msg');
    const msgB = once(b, 'room_msg');
    a.emit('join', { room: 'lobby' });
    b.emit('join', { room: 'lobby' });
    await new Promise((r) => setTimeout(r, 100));
    a.emit('room_msg', { room: 'lobby', text: 'hi' });
    const [ma, mb] = await within(Promise.all([msgA, msgB]), 2000, 'room_msg');
    assert.equal(ma.text, 'hi');
    assert.equal(mb.text, 'hi');
  } finally { a.disconnect(); b.disconnect(); }
});

test('recovery resumes the session after a drop', { skip }, async () => {
  const client = new Rennari(url, {
    reconnectionDelay: 50,
    reconnectionDelayMax: 100,
    reconnectionJitter: 0,
    reconnectionAttempts: 5,
  });
  try {
    await client.connect();
    await new Promise((r) => setTimeout(r, 50));
    const oldSession = client.sessionId;
    const oldOffset = client.lastOffset;
    assert.ok(oldSession, 'session id before drop');

    const recovered = once(client, 'recovered');
    client._transport.close(4000, 'simulate');
    const info = await within(recovered, 3000, 'recovered');

    assert.equal(client.connected, true);
    assert.equal(client.sessionId, oldSession);
    assert.ok(info.offset >= oldOffset || client.lastOffset >= oldOffset);
  } finally { client.disconnect(); }
});

test('disconnect does not trigger a reconnect', { skip }, async () => {
  const client = new Rennari(url, { reconnectionDelay: 50, reconnectionJitter: 0 });
  let attempts = 0;
  client.on('reconnect_attempt', () => { attempts++; });
  await client.connect();
  client.disconnect();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(attempts, 0);
  assert.equal(client.connected, false);
});
