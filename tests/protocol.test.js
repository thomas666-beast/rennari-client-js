import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSION } from '../src/index.js';

test('placeholder: version is set', () => {
  assert.equal(typeof VERSION, 'string');
});
