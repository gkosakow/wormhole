import assert from 'node:assert/strict';
import test from 'node:test';

import { SHARE_PORT, codeMatches, createPairingCode, isExplicitAddress, parseRequestLine, parseShareAddress } from '../lib/share.mjs';

test('share reads a list request with its code', () => {
  assert.deepEqual(parseRequestLine('LIST K7QM2P'), {
    kind: 'list',
    code: 'K7QM2P',
  });
});

test('share reads a port request with its code', () => {
  assert.deepEqual(parseRequestLine('PORT 5173 K7QM2P'), {
    kind: 'port',
    port: 5173,
    code: 'K7QM2P',
  });
});

test('share refuses requests without a code and anything else', () => {
  assert.equal(parseRequestLine('LIST'), null);
  assert.equal(parseRequestLine('PORT 5173'), null);
  assert.equal(parseRequestLine('GET / HTTP/1.1'), null);
  assert.equal(parseRequestLine('PORT 5173; rm -rf'), null);
  assert.equal(parseRequestLine('PORT 123456 K7QM2P'), null);
});

test('pairing code matches only the exact code, ignoring case and dashes', () => {
  assert.equal(codeMatches({ expected: 'K7QM2P', given: 'K7QM2P' }), true);
  assert.equal(codeMatches({ expected: 'K7QM2P', given: 'k7q-m2p' }), true);
  assert.equal(codeMatches({ expected: 'K7QM2P', given: 'K7QM2' }), false);
  assert.equal(codeMatches({ expected: 'K7QM2P', given: 'K7QM2Q' }), false);
  assert.equal(codeMatches({ expected: 'K7QM2P', given: '' }), false);
});

test('pairing codes are six characters without look-alikes', () => {
  for (let attempt = 0; attempt < 50; attempt++) {
    assert.match(createPairingCode(), /^[A-HJKMNP-Z2-9]{6}$/);
  }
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
