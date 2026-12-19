import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('keeps services out of the proxy routes and drops routes owned by other processes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-service-'));
  const routes = path.join(home, 'routes');

  const owner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', 'wormhole'], { stdio: 'ignore' });
  const stranger = spawn('sleep', ['60'], { stdio: 'ignore' });

  fs.mkdirSync(routes);
  fs.writeFileSync(path.join(routes, 'web'), `5101\t${owner.pid}\t/web\t/code/web`);
  fs.writeFileSync(path.join(routes, 'api'), `8080\t${owner.pid}\t-\t/code/api`);
  fs.writeFileSync(path.join(routes, 'reused'), `5102\t${stranger.pid}\t/reused\t/code/reused`);

  const script = "import { readAppRoutes, readRoutes } from './lib/state.mjs'; console.log(readRoutes().length, readAppRoutes().map((route) => { return route.name; }).join());";
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: {
      ...process.env,
      WORMHOLE_HOME: home,
    },
  }).toString().trim();

  owner.kill();
  stranger.kill();

  assert.equal(output, '2 web');
  assert.equal(fs.existsSync(path.join(routes, 'reused')), false);

  fs.rmSync(home, { recursive: true });
});
