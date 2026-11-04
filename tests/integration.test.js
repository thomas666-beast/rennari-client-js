import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Rennari } from '../src/rennari.js';
import { startPerlServer } from './helpers/perl-server.js';

let server;
let url;
const skip = !process.env.RENNARI_PERL_DIR;

before(async () => {
  if (skip) return;
  server = await startPerlServer();
  if (!server) throw new Error('could not start perl server');
  url = `ws://127.0.0.1:${server.port}/ws`;
});

after(() => { if (server) server.stop() });

test('connect and receive session', { skip }, async () => {
  const client = new Rennari(url);
  await client.connect();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(client.sessionId, 'session id assigned');
  assert.ok(client.lastOffset >= 1, 'initial offset present');
  client.disconnect();
});

test('echo round-trip', { skip }, async () => {
  const client = new Rennari(url);
  await client.connect();
  const got = new Promise((resolve) => client.on('echo_back', resolve));
  client.emit('echo', { text: 'hi' });
  const payload = await got;
  assert.deepEqual(payload, { text: 'hi' });
  client.disconnect();
});

test('emitWithAck receives ack', { skip }, async () => {
  const client = new Rennari(url, { ackTimeout: 1000 });
  await client.connect();
  const ack = await client.emitWithAck('echo', { n: 1 });
  assert.ok(ack.id > 0);
  client.disconnect();
});

test('reply_me returns handler return value', { skip }, async () => {
  const client = new Rennari(url);
  await client.connect();
  const got = new Promise((resolve) => client.on('reply', resolve));
  client.emit('reply_me', { x: 7 });
  const payload = await got;
  assert.deepEqual(payload, { got: { x: 7 } });
  client.disconnect();
});

test('namespace switch dispatches to /chat', { skip }, async () => {
  const client = new Rennari(url);
  const chat = client.of('/chat');
  await client.connect();
  const got = new Promise((resolve) => chat.on('hello_back', resolve));
  chat.emit('hello', { n: 1 });
  const payload = await got;
  assert.deepEqual(payload, { from: '/chat', got: { n: 1 } });
  client.disconnect();
});

test('room broadcast reaches both', { skip }, async () => {
  const a = new Rennari(url);
  const b = new Rennari(url);
  await a.connect();
  await b.connect();
  const roomMsgA = new Promise((resolve) => a.on('room_msg', resolve));
  const roomMsgB = new Promise((resolve) => b.on('room_msg', resolve));
  a.emit('join', { room: 'lobby' });
  b.emit('join', { room: 'lobby' });
  await new Promise((r) => setTimeout(r, 100));
  a.emit('room_msg', { room: 'lobby', text: 'hi' });
  const [ma, mb] = await Promise.all([roomMsgA, roomMsgB]);
  assert.equal(ma.text, 'hi');
  assert.equal(mb.text, 'hi');
  a.disconnect();
  b.disconnect();
});

test('recovery after short disconnect', { skip }, async () => {
  const client = new Rennari(url, {
    reconnectionDelay: 50,
    reconnectionDelayMax: 100,
    reconnectionJitter: 0,
    reconnectionAttempts: 5,
  });
  await client.connect();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(client.sessionId, 'session id before disconnect');

  const oldSession = client.sessionId;
  const oldOffset = client.lastOffset;

  client._transport.close(1006, 'simulate');
  await new Promise((r) => setTimeout(r, 200));

  assert.equal(client.connected, true, 'reconnected');
  assert.equal(client.sessionId, oldSession, 'session preserved');
  assert.ok(client.lastOffset >= oldOffset, 'offset preserved or advanced');
  client.disconnect();
});
