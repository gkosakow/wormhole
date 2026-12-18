import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasLocalHost, hasLocalOrigin } from '../lib/proxy.mjs';

test('accepts localhost hosts with or without a port', () => {
  assert.equal(hasLocalHost({ host: 'localhost:3000' }), true);
  assert.equal(hasLocalHost({ host: 'localhost' }), true);
  assert.equal(hasLocalHost({ host: '127.0.0.1:3000' }), true);
  assert.equal(hasLocalHost({ host: '[::1]:3000' }), true);
});

test('rejects rebound or missing hosts', () => {
  assert.equal(hasLocalHost({ host: 'evil.example.com:3000' }), false);
  assert.equal(hasLocalHost({ host: 'localhost.evil.example.com' }), false);
  assert.equal(hasLocalHost({ host: '0.0.0.0:3000' }), false);
  assert.equal(hasLocalHost({}), false);
});

test('accepts websockets from local pages or with no origin', () => {
  assert.equal(hasLocalOrigin({}), true);
  assert.equal(hasLocalOrigin({ origin: 'http://localhost:3000' }), true);
  assert.equal(hasLocalOrigin({ origin: 'http://127.0.0.1:3000' }), true);
});

test('rejects websockets opened from other sites', () => {
  assert.equal(hasLocalOrigin({ origin: 'https://evil.example.com' }), false);
  assert.equal(hasLocalOrigin({ origin: 'null' }), false);
});
