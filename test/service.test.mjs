import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('keeps services out of the proxy routes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-service-'));
  const routes = path.join(home, 'routes');

  fs.mkdirSync(routes);
  fs.writeFileSync(path.join(routes, 'web'), `5101\t${process.pid}\t/web\t/code/web`);
  fs.writeFileSync(path.join(routes, 'api'), `5158\t${process.pid}\t-\t/code/api`);

  const script = "import { readAppRoutes, readRoutes } from './lib/state.mjs'; console.log(readRoutes().length, readAppRoutes().map((route) => { return route.name; }).join());";
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: {
      ...process.env,
      WORMHOLE_HOME: home,
    },
  }).toString().trim();

  assert.equal(output, '2 web');

  fs.rmSync(home, { recursive: true });
});
