import assert from 'node:assert/strict';
import test from 'node:test';

import { SHARE_PORT, isExplicitAddress, parseRequestLine, parseShareAddress } from '../lib/share.mjs';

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

test('borrow treats addresses as addresses', () => {
  assert.equal(isExplicitAddress('10.0.10.12'), true);
  assert.equal(isExplicitAddress('10.0.10.12:3999'), true);
  assert.equal(isExplicitAddress('MW590GHMHF.local:3999'), true);
});

test('borrow treats share names with dots as names', () => {
  assert.equal(isExplicitAddress('greg.kosakowski'), false);
  assert.equal(isExplicitAddress('MW590GHMHF.local'), false);
});

test('borrow reads an address with or without a port', () => {
  assert.deepEqual(parseShareAddress('10.0.10.12:4100'), {
    host: '10.0.10.12',
    port: 4100,
  });
  assert.deepEqual(parseShareAddress('MW590GHMHF.local'), {
    host: 'MW590GHMHF.local',
    port: SHARE_PORT,
  });
});
