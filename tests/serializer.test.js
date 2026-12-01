import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSerializer, msgpackSerializer, jsonSerializer } from '../src/serializer.js';

test('default is msgpack', () => {
  assert.equal(resolveSerializer().name, 'msgpack');
  assert.equal(resolveSerializer(undefined), msgpackSerializer);
});

test('resolves by name', () => {
  assert.equal(resolveSerializer('msgpack'), msgpackSerializer);
  assert.equal(resolveSerializer('json'), jsonSerializer);
});

test('rejects unknown serializer', () => {
  assert.throws(() => resolveSerializer('xml'), /unsupported serializer/);
});

test('msgpack round-trip', () => {
  const frame = { e: 'smile', d: { n: 1, list: [1, 2, 3], text: 'hé' } };
  const s = resolveSerializer('msgpack');
  assert.deepEqual(s.decode(s.encode(frame)), frame);
});

test('json round-trip', () => {
  const frame = { e: 'smile', d: { n: 1, list: [1, 2, 3], text: 'hé' } };
  const s = resolveSerializer('json');
  assert.deepEqual(s.decode(s.encode(frame)), frame);
});

test('json output is UTF-8 JSON text', () => {
  const bytes = resolveSerializer('json').encode({ e: 'x', d: {} });
  assert.equal(new TextDecoder().decode(bytes), '{"e":"x","d":{}}');
});
