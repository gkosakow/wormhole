import assert from 'node:assert/strict';
import test from 'node:test';

import { parseRequestLine } from '../lib/share.mjs';

test('share answers a list request', () => {
  assert.deepEqual(parseRequestLine('LIST'), {
    kind: 'list',
  });
});

test('share reads a port request', () => {
  assert.deepEqual(parseRequestLine('PORT 5173'), {
    kind: 'port',
    port: 5173,
  });
});

test('share refuses anything else', () => {
  assert.equal(parseRequestLine('GET / HTTP/1.1'), null);
  assert.equal(parseRequestLine('PORT 5173; rm -rf'), null);
  assert.equal(parseRequestLine('PORT 123456'), null);
  assert.equal(parseRequestLine('PORT'), null);
});
