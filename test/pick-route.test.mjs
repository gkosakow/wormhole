import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickRoute } from '../lib/state.mjs';

const makeRoute = (name, base, startedAt) => {
  return {
    name,
    base,
    port: startedAt,
    startedAt,
  };
};

const web = makeRoute('web', '/web', 3);
const admin = makeRoute('admin', '/admin', 2);
const landing = makeRoute('landing', '/', 4);

const pick = (url, routes, lastVisitedName = null) => {
  return pickRoute({
    url,
    routes,
    lastVisitedName,
  })?.name;
};

test('matches an app by its base path', () => {
  assert.equal(pick('/web/', [web, admin]), 'web');
  assert.equal(pick('/web', [web, admin]), 'web');
  assert.equal(pick('/admin/src/main.tsx?t=1', [web, admin]), 'admin');
});

test('does not match a base that is only a prefix of another word', () => {
  assert.equal(pick('/administrator', [landing, admin]), 'landing');
});

test('prefers the longest matching base', () => {
  const reports = makeRoute('admin-reports', '/admin/reports', 0);

  assert.equal(pick('/admin/reports/page', [admin, reports]), 'admin-reports');
  assert.equal(pick('/admin/other', [admin, reports]), 'admin');
});

test('newest app wins when two share a base', () => {
  const adminNext = makeRoute('admin-next', '/admin', 9);

  assert.equal(pick('/admin/', [adminNext, admin]), 'admin-next');
});

test('unmatched paths go to the root app so its assets load', () => {
  assert.equal(pick('/@vite/client', [landing, web], 'web'), 'landing');
  assert.equal(pick('/', [landing, web], 'web'), 'landing');
});

test('auth callback goes to the last visited app, even with a root app running', () => {
  assert.equal(pick('/?code=abc&state=xyz', [landing, web], 'web'), 'web');
  assert.equal(pick('/?error=access_denied&state=xyz', [landing, admin], 'admin'), 'admin');
});

test('falls back to last visited, then newest', () => {
  assert.equal(pick('/', [web, admin], 'admin'), 'admin');
  assert.equal(pick('/', [web, admin]), 'web');
});

test('returns nothing when no apps run', () => {
  assert.equal(pick('/', []), undefined);
});
