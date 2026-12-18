import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const readPort = (home, extraEnvironment = {}) => {
  const environment = {
    ...process.env,
    WORMHOLE_HOME: home,
    ...extraEnvironment,
  };

  delete environment.WORMHOLE_PORT;
  Object.assign(environment, extraEnvironment);

  return execFileSync(process.execPath, ['--input-type=module', '-e', "import { PROXY_PORT } from './lib/state.mjs'; console.log(PROXY_PORT);"], { env: environment }).toString().trim();
};

test('uses 3000, then the saved port, then WORMHOLE_PORT over both', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-port-'));

  assert.equal(readPort(home), '3000');

  fs.writeFileSync(path.join(home, 'config.json'), '{ "port": 4100 }');
  assert.equal(readPort(home), '4100');
  assert.equal(readPort(home, { WORMHOLE_PORT: '4200' }), '4200');

  fs.rmSync(home, { recursive: true });
});
