import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.WORMHOLE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-routes-'));

const { ROUTES_DIRECTORY, removeRoute, writeRoute } = await import('../lib/state.mjs');

const routeFile = path.join(ROUTES_DIRECTORY, 'web');

const route = {
  name: 'web',
  port: 5000,
  base: '/',
  directory: '/code/web',
};

test('removes the route this process wrote', () => {
  writeRoute(route);
  removeRoute('web');

  assert.equal(fs.existsSync(routeFile), false);
});

test('leaves a route that another copy of the app took over', () => {
  writeRoute(route);
  fs.writeFileSync(routeFile, ['6000', String(process.pid + 1), '/', '/code/web'].join('\t'));
  removeRoute('web');

  assert.equal(fs.existsSync(routeFile), true);
});

test('does nothing when the route is already gone', () => {
  fs.rmSync(routeFile, { force: true });

  assert.doesNotThrow(() => {
    removeRoute('web');
  });
});
