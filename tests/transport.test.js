import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSerializer } from '../src/serializer.js';
import { Transport, setWebSocket } from '../src/transport.js';

// --- serializer resolution -----------------------------------------

test('resolveSerializer returns msgpack by default', () => {
  const s = resolveSerializer();
  assert.equal(s.name, 'msgpack');
});

test('resolveSerializer returns msgpack by name', () => {
  const s = resolveSerializer('msgpack');
  assert.equal(s.name, 'msgpack');
});

test('resolveSerializer returns json by name', () => {
  const s = resolveSerializer('json');
  assert.equal(s.name, 'json');
});

test('resolveSerializer rejects unknown', () => {
  assert.throws(() => resolveSerializer('xml'), /unsupported serializer/);
});

test('msgpack serializer round-trip', () => {
  const s = resolveSerializer('msgpack');
  const frame = { e: 'smile', d: { n: 1 } };
  const bytes = s.encode(frame);
  assert.deepEqual(s.decode(bytes), frame);
});

test('json serializer round-trip', () => {
  const s = resolveSerializer('json');
  const frame = { e: 'smile', d: { n: 1 } };
  const bytes = s.encode(frame);
  assert.deepEqual(s.decode(bytes), frame);
});

// --- transport construction and events ----------------------------

test('transport cannot send before connect', () => {
  const t = new Transport('ws://x');
  assert.throws(() => t.send(new Uint8Array()), /not connected/);
});

test('transport rejects unknown event name', () => {
  const t = new Transport('ws://x');
  assert.throws(() => t.on('bogus', () => {}), /unknown transport event/);
});

test('transport error on missing WebSocket', () => {
  const saved = globalThis.WebSocket;
  try {
    delete globalThis.WebSocket;
    // cannot delete a non-configurable global in some Node versions;
    // fall back to overriding with undefined
    globalThis.WebSocket = undefined;
    const t = new Transport('ws://x');
    assert.throws(() => t.connect(), /no WebSocket implementation/);
  } finally {
    if (saved !== undefined) globalThis.WebSocket = saved;
    else delete globalThis.WebSocket;
  }
});

test('transport reports its state via isOpen', () => {
  const t = new Transport('ws://x');
  assert.equal(t.isOpen(), false);
});
