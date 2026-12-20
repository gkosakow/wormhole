import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { clashFor, devScriptName, isViteScript, readDevScript, scanFolders } from '../lib/scan.mjs';

const makeRepo = (params) => {
  const {
    root,
    name,
    devScript,
    files = {},
  } = params;

  const directory = path.join(root, name);

  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
    scripts: devScript ? { dev: devScript } : {},
  }));

  for (const [file, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(directory, file), text);
  }
};

test('finds vite apps with their base and services with their port', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-scan-'));

  makeRepo({
    root,
    name: 'admin',
    devScript: 'vite',
    files: { 'vite.config.ts': "export default { base: '/admin/' };" },
  });
  makeRepo({
    root,
    name: 'orders-api',
    devScript: 'tsx watch src/index.ts',
    files: { '.env': 'DATABASE_PORT=5432\nAPI_PORT=5154\n' },
  });
  makeRepo({
    root,
    name: 'library',
    devScript: '',
  });
  makeRepo({
    root: path.join(root, 'node_modules'),
    name: 'dependency',
    devScript: 'vite',
  });

  const found = scanFolders([root]).map((entry) => {
    return [entry.name, entry.kind, entry.base, entry.port];
  });

  assert.deepEqual(found, [
    ['admin', 'app', '/admin', null],
    ['orders-api', 'service', null, 5154],
  ]);
});

test('flags a service on the same port as one already picked', () => {
  const orders = {
    name: 'orders-api',
    kind: 'service',
    port: 5154,
  };
  const billing = {
    name: 'billing-api',
    kind: 'service',
    port: 5154,
  };

  assert.equal(clashFor({
    found: billing,
    others: [orders],
  }), 'same port as orders-api');
  assert.equal(clashFor({
    found: billing,
    others: [],
  }), null);
});

test('detects vite by the command that runs last, past env prefixes', () => {
  const vite = ['vite', 'cross-env X=1 vite', 'NODE_OPTIONS=--inspect vite', 'dotenv -e .env.local -- vite', 'pnpm codegen && vite', './node_modules/.bin/vite --host'];
  const services = ['vite-node server.ts', 'vitest', 'vite && tsc -w', 'next dev'];

  for (const script of vite) {
    assert.equal(isViteScript(script), true, script);
  }

  for (const script of services) {
    assert.equal(isViteScript(script), false, script);
  }
});

test('start counts as the dev script only when there is no dev script', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-start-'));

  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
    scripts: {
      start: 'node app.js',
    },
  }));
  assert.equal(devScriptName(directory), 'start');
  assert.equal(readDevScript(directory), 'node app.js');

  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
    scripts: {
      dev: 'vite',
      start: 'node server.js',
    },
  }));
  assert.equal(devScriptName(directory), 'dev');
  assert.equal(readDevScript(directory), 'vite');

  fs.rmSync(directory, {
    recursive: true,
    force: true,
  });
});
