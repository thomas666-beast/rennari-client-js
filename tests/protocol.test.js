import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeFrame,
  decodeFrame,
  validEventName,
  validId,
  validOffset,
  DEFAULT_MAX_BYTES,
} from '../src/protocol.js';

function fromHex(hex) {
  return Uint8Array.from(hex.match(/../g).map(b => parseInt(b, 16)));
}

// --- Fixtures produced by Mojo::Rennari::Protocol -------------------

test('decode Perl fixture: smile msgpack', () => {
  const hex = '82a165a5736d696c65a16481a16e01';
  const frame = decodeFrame(fromHex(hex));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('decode Perl fixture: smile msgpack with id', () => {
  const hex = '83a16481a16e01a269642aa165a5736d696c65';
  const frame = decodeFrame(fromHex(hex));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, id: 42 });
});

test('decode Perl fixture: smile msgpack with offset', () => {
  const hex = '83a165a5736d696c65a16f07a16481a16e01';
  const frame = decodeFrame(fromHex(hex));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, o: 7 });
});

test('decode Perl fixture: smile json', () => {
  const hex = '7b2264223a7b226e223a317d2c2265223a22736d696c65227d';
  const frame = decodeFrame(fromHex(hex), { serializer: 'json' });
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('decode Perl fixture: chat msgpack', () => {
  const hex = '82a16481a474657874a568656c6c6fa165a463686174';
  const frame = decodeFrame(fromHex(hex));
  assert.deepEqual(frame, { e: 'chat', d: { text: 'hello' } });
});

test('decode Perl fixture: chat json with id', () => {
  const hex = '7b2264223a7b2274657874223a2268656c6c6f227d2c2265223a2263686174222c226964223a39397d';
  const frame = decodeFrame(fromHex(hex), { serializer: 'json' });
  assert.deepEqual(frame, { e: 'chat', d: { text: 'hello' }, id: 99 });
});

test('decode Perl fixture: nsp:switch msgpack', () => {
  const hex = '82a165aa6e73703a737769746368a16481a46e616d65a52f63686174';
  const frame = decodeFrame(fromHex(hex));
  assert.deepEqual(frame, { e: 'nsp:switch', d: { name: '/chat' } });
});

// --- Round-trip -----------------------------------------------------

test('encodeFrame/decodeFrame round-trip msgpack', () => {
  const bytes = encodeFrame('smile', { n: 1 });
  const frame = decodeFrame(bytes);
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('encodeFrame/decodeFrame round-trip json', () => {
  const bytes = encodeFrame('chat', { text: 'hi' }, { serializer: 'json' });
  const frame = decodeFrame(bytes, { serializer: 'json' });
  assert.deepEqual(frame, { e: 'chat', d: { text: 'hi' } });
});

test('round-trip with id', () => {
  const bytes = encodeFrame('smile', { n: 1 }, { id: 42 });
  const frame = decodeFrame(bytes);
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, id: 42 });
});

test('round-trip with offset', () => {
  const bytes = encodeFrame('smile', { n: 1 }, { offset: 7 });
  const frame = decodeFrame(bytes);
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, o: 7 });
});

// --- Validation -----------------------------------------------------

test('validEventName', () => {
  assert.equal(validEventName('smile'), true);
  assert.equal(validEventName('chat.message'), true);
  assert.equal(validEventName('ns:evt'), true);
  assert.equal(validEventName('a'.repeat(64)), true);
  assert.equal(validEventName('a'.repeat(65)), false);
  assert.equal(validEventName(''), false);
  assert.equal(validEventName('bad\n'), false);
  assert.equal(validEventName('with space'), false);
  assert.equal(validEventName(123), false);
  assert.equal(validEventName(null), false);
});

test('validId', () => {
  assert.equal(validId('42'), true);
  assert.equal(validId('0'), true);
  assert.equal(validId('-1'), false);
  assert.equal(validId('1.5'), false);
  assert.equal(validId('abc'), false);
  assert.equal(validId(undefined), false);
  assert.equal(validId('1'.repeat(21)), false);
});

test('validOffset', () => {
  assert.equal(validOffset('0'), true);
  assert.equal(validOffset('7'), true);
  assert.equal(validOffset('abc'), false);
  assert.equal(validOffset(undefined), false);
});

test('encodeFrame rejects bad event name', () => {
  assert.throws(() => encodeFrame('', {}), /invalid event name/);
  assert.throws(() => encodeFrame('bad\n', {}), /invalid event name/);
});

test('encodeFrame rejects bad id', () => {
  assert.throws(() => encodeFrame('x', {}, { id: 'abc' }), /invalid id/);
});

test('encodeFrame rejects unknown serializer', () => {
  assert.throws(() => encodeFrame('x', {}, { serializer: 'xml' }), /unsupported serializer/);
});

// --- decodeFrame rejections ----------------------------------------

test('decodeFrame rejects garbage', () => {
  assert.equal(decodeFrame(new Uint8Array([0xff, 0xff, 0xff])), null);
});

test('decodeFrame rejects non-map', () => {
  // msgpack [1,2,3]
  const hex = '93010203';
  assert.equal(decodeFrame(fromHex(hex)), null);
});

test('decodeFrame rejects missing d', () => {
  // msgpack {e: 'ok'}
  const bytes = encodeFrame('ok', undefined);
  // encodeFrame always sets d; craft one manually
  // {e: 'ok'} in msgpack: 81a165a26f6b
  const hex = '81a165a26f6b';
  assert.equal(decodeFrame(fromHex(hex)), null);
});

test('decodeFrame rejects bad event name', () => {
  // msgpack {e: "x\ny", d: 1} — but event name invalid
  const hex = '82a165a3780a79a16401';
  assert.equal(decodeFrame(fromHex(hex)), null);
});

test('decodeFrame rejects frame exceeding max_bytes', () => {
  const big = encodeFrame('smile', { text: 'x'.repeat(1000) });
  assert.equal(decodeFrame(big, { max_bytes: 100 }), null);
  assert.ok(decodeFrame(big, { max_bytes: 100_000 }) !== null);
});

// --- Cross-serializer rejection -----------------------------------

test('msgpack bytes rejected by json decoder', () => {
  const bytes = encodeFrame('smile', { n: 1 });
  assert.equal(decodeFrame(bytes, { serializer: 'json' }), null);
});

test('json bytes rejected by msgpack decoder', () => {
  const bytes = encodeFrame('smile', { n: 1 }, { serializer: 'json' });
  assert.equal(decodeFrame(bytes), null);
});
