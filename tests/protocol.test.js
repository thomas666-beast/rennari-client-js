import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode } from '@msgpack/msgpack';
import {
  encodeFrame,
  decodeFrame,
  validEventName,
  validId,
  validOffset,
  validNamespaceName,
} from '../src/protocol.js';

function fromHex(hex) {
  return Uint8Array.from(hex.match(/../g).map((b) => parseInt(b, 16)));
}

// --- Fixtures produced by the Perl implementation -------------------

test('decode Perl fixture: smile msgpack', () => {
  const frame = decodeFrame(fromHex('82a165a5736d696c65a16481a16e01'));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('decode Perl fixture: smile msgpack with id', () => {
  const frame = decodeFrame(fromHex('83a16481a16e01a269642aa165a5736d696c65'));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, id: 42 });
});

test('decode Perl fixture: smile msgpack with offset', () => {
  const frame = decodeFrame(fromHex('83a165a5736d696c65a16f07a16481a16e01'));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, o: 7 });
});

test('decode Perl fixture: smile json', () => {
  const hex = '7b2264223a7b226e223a317d2c2265223a22736d696c65227d';
  const frame = decodeFrame(fromHex(hex), { serializer: 'json' });
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('decode Perl fixture: chat msgpack', () => {
  const frame = decodeFrame(fromHex('82a16481a474657874a568656c6c6fa165a463686174'));
  assert.deepEqual(frame, { e: 'chat', d: { text: 'hello' } });
});

test('decode Perl fixture: chat json with id', () => {
  const hex = '7b2264223a7b2274657874223a2268656c6c6f227d2c2265223a2263686174222c226964223a39397d';
  const frame = decodeFrame(fromHex(hex), { serializer: 'json' });
  assert.deepEqual(frame, { e: 'chat', d: { text: 'hello' }, id: 99 });
});

// --- Round trips ----------------------------------------------------

test('round-trip msgpack', () => {
  const frame = decodeFrame(encodeFrame('smile', { n: 1 }));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 } });
});

test('round-trip json', () => {
  const bytes = encodeFrame('chat', { text: 'hi' }, { serializer: 'json' });
  assert.deepEqual(decodeFrame(bytes, { serializer: 'json' }), { e: 'chat', d: { text: 'hi' } });
});

test('round-trip with id', () => {
  const frame = decodeFrame(encodeFrame('smile', { n: 1 }, { id: 42 }));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, id: 42 });
});

test('round-trip with offset', () => {
  const frame = decodeFrame(encodeFrame('smile', { n: 1 }, { offset: 7 }));
  assert.deepEqual(frame, { e: 'smile', d: { n: 1 }, o: 7 });
});

test('round-trip with namespace keeps n', () => {
  const frame = decodeFrame(encodeFrame('hello', { n: 1 }, { namespace: '/chat' }));
  assert.equal(frame.n, '/chat');
  assert.equal(frame.e, 'hello');
});

// --- Namespace encoding ---------------------------------------------

test('encodeFrame adds n for a named namespace', () => {
  const raw = decode(encodeFrame('hello', { n: 1 }, { namespace: '/chat' }));
  assert.deepEqual(raw, { e: 'hello', d: { n: 1 }, n: '/chat' });
});

test('encodeFrame omits n for the default namespace', () => {
  const raw = decode(encodeFrame('hello', { n: 1 }, { namespace: '/' }));
  assert.deepEqual(raw, { e: 'hello', d: { n: 1 } });
});

test('encodeFrame rejects invalid namespace', () => {
  assert.throws(() => encodeFrame('x', {}, { namespace: 'chat' }), /invalid namespace/);
  assert.throws(() => encodeFrame('x', {}, { namespace: '/bad name' }), /invalid namespace/);
});

test('validNamespaceName', () => {
  assert.equal(validNamespaceName('/'), true);
  assert.equal(validNamespaceName('/chat'), true);
  assert.equal(validNamespaceName('/a/b:c.d-e_f'), true);
  assert.equal(validNamespaceName('chat'), false);
  assert.equal(validNamespaceName('/' + 'a'.repeat(64)), false);
  assert.equal(validNamespaceName(''), false);
  assert.equal(validNamespaceName(null), false);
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
  assert.equal(validId(42), true);
  assert.equal(validId('0'), true);
  assert.equal(validId('-1'), false);
  assert.equal(validId('1.5'), false);
  assert.equal(validId('abc'), false);
  assert.equal(validId(undefined), false);
  assert.equal(validId(null), false);
  assert.equal(validId('1'.repeat(21)), false);
});

test('validOffset', () => {
  assert.equal(validOffset('0'), true);
  assert.equal(validOffset(7), true);
  assert.equal(validOffset('abc'), false);
  assert.equal(validOffset('-1'), false);
  assert.equal(validOffset(undefined), false);
});

test('encodeFrame rejects bad event name', () => {
  assert.throws(() => encodeFrame('', {}), /invalid event name/);
  assert.throws(() => encodeFrame('bad\n', {}), /invalid event name/);
});

test('encodeFrame rejects bad id and offset', () => {
  assert.throws(() => encodeFrame('x', {}, { id: 'abc' }), /invalid id/);
  assert.throws(() => encodeFrame('x', {}, { offset: '-1' }), /invalid offset/);
});

test('encodeFrame rejects unknown serializer', () => {
  assert.throws(() => encodeFrame('x', {}, { serializer: 'xml' }), /unsupported serializer/);
});

// --- decodeFrame rejections -----------------------------------------

test('decodeFrame rejects null and undefined', () => {
  assert.equal(decodeFrame(null), null);
  assert.equal(decodeFrame(undefined), null);
});

test('decodeFrame rejects garbage', () => {
  assert.equal(decodeFrame(new Uint8Array([0xff, 0xff, 0xff])), null);
});

test('decodeFrame rejects non-map', () => {
  assert.equal(decodeFrame(fromHex('93010203')), null);
});

test('decodeFrame rejects missing d', () => {
  assert.equal(decodeFrame(fromHex('81a165a26f6b')), null);
});

test('decodeFrame rejects bad event name', () => {
  assert.equal(decodeFrame(fromHex('82a165a3780a79a16401')), null);
});

test('decodeFrame rejects frame exceeding max_bytes', () => {
  const big = encodeFrame('smile', { text: 'x'.repeat(1000) });
  assert.equal(decodeFrame(big, { max_bytes: 100 }), null);
  assert.ok(decodeFrame(big, { max_bytes: 100_000 }) !== null);
});

// --- Cross-serializer rejection -------------------------------------

test('msgpack bytes rejected by json decoder', () => {
  assert.equal(decodeFrame(encodeFrame('smile', { n: 1 }), { serializer: 'json' }), null);
});

test('json bytes rejected by msgpack decoder', () => {
  const bytes = encodeFrame('smile', { n: 1 }, { serializer: 'json' });
  assert.equal(decodeFrame(bytes), null);
});

