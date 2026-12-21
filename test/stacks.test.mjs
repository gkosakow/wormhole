import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.WORMHOLE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-stacks-'));

const { buildStackRows, deleteStack, readFoldedStacks, readStacks, renameStack, saveStack, toggleFold } = await import('../lib/stacks.mjs');

const APP_NAMES = ['web', 'api', 'worker'];

const reset = () => {
  for (const stack of readStacks()) {
    deleteStack(stack.name);
  }
};

const listItem = (name, status = 'stopped') => {
  return {
    name,
    directory: `/code/${name}`,
    status,
  };
};

const describeRow = (row) => {
  if (row.kind === 'stack') {
    return `stack ${row.name} ${row.runningCount}`;
  }

  if (row.kind === 'loose') {
    return 'loose';
  }

  return `app ${row.app.name}${row.isLast ? ' last' : ''}`;
};

test('saves and reads a stack', () => {
  reset();
  saveStack({
    name: 'shop',
    apps: ['web', 'api'],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readStacks(), [
    {
      name: 'shop',
      apps: ['web', 'api'],
    },
  ]);
});

test('refuses a stack named like an app', () => {
  reset();

  assert.throws(() => {
    saveStack({
      name: 'web',
      apps: ['api'],
      appNames: APP_NAMES,
    });
  }, /web is an app name/);
});

test('drops unregistered members and deletes empty stacks', () => {
  reset();
  saveStack({
    name: 'shop',
    apps: ['web', 'gone'],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readStacks()[0].apps, ['web']);

  saveStack({
    name: 'shop',
    apps: [],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readStacks(), []);
});

test('renames a stack and keeps its fold', () => {
  reset();
  saveStack({
    name: 'shop',
    apps: ['web'],
    appNames: APP_NAMES,
  });
  toggleFold('shop');
  renameStack({
    from: 'shop',
    to: 'store',
    appNames: APP_NAMES,
  });

  assert.deepEqual(readStacks().map((stack) => {
    return stack.name;
  }), ['store']);
  assert.deepEqual(readFoldedStacks(), ['store']);
});

test('builds a flat list when there are no stacks', () => {
  const rows = buildStackRows({
    list: [listItem('api'), listItem('web')],
    stacks: [],
    folded: [],
  });

  assert.deepEqual(rows.map((row) => {
    return `${row.kind} ${row.app.name} ${row.stackName}`;
  }), ['app api null', 'app web null']);
});

test('nests members, repeats shared apps, lists the rest flat', () => {
  const rows = buildStackRows({
    list: [listItem('x', 'running'), listItem('y'), listItem('z')],
    stacks: [
      {
        name: 'a',
        apps: ['x', 'y'],
      },
      {
        name: 'b',
        apps: ['y', 'missing'],
      },
    ],
    folded: [],
  });

  assert.deepEqual(rows.map(describeRow), ['stack a 1', 'app x', 'app y last', 'stack b 0', 'app y last', 'app z']);
  assert.equal(rows.at(-1).stackName, null);
});

test('folds a stack to its header', () => {
  const rows = buildStackRows({
    list: [listItem('x'), listItem('y')],
    stacks: [
      {
        name: 'a',
        apps: ['x', 'y'],
      },
    ],
    folded: ['a'],
  });

  assert.deepEqual(rows.map(describeRow), ['stack a 0']);
  assert.equal(rows[0].isFolded, true);
  assert.equal(rows[0].members.length, 2);
});

const SCRIPT = path.join(import.meta.dirname, '..', 'bin', 'wormhole.mjs');
const UNUSED_PORT = '39127';
const WORKER_START_LIMIT_MS = 15 * 1000;

const makeHome = () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-stack-cli-')));

  fs.mkdirSync(path.join(home, 'apps'));

  for (const name of ['web', 'api']) {
    const directory = path.join(home, 'code', name);

    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(home, 'apps', name), directory);
  }

  return home;
};

const runCli = (params) => {
  const { home, args } = params;

  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    env: {
      ...process.env,
      WORMHOLE_HOME: home,
      WORMHOLE_PORT: UNUSED_PORT,
      NO_COLOR: '1',
    },
  });

  return {
    code: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
};

test('defines and lists a stack from the command line', () => {
  const home = makeHome();

  assert.equal(runCli({
    home,
    args: ['stack', 'shop', 'web', 'api'],
  }).code, 0);

  const listed = runCli({
    home,
    args: ['stack'],
  });

  assert.match(listed.output, /shop/);
  assert.match(listed.output, /web, api/);
});

test('refuses unknown stack members', () => {
  const result = runCli({
    home: makeHome(),
    args: ['stack', 'shop', 'nope'],
  });

  assert.notEqual(result.code, 0);
  assert.match(result.output, /nope/);
});

test('deletes a stack from the command line', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['stack', 'shop', 'web'],
  });
  runCli({
    home,
    args: ['stack', 'shop', '--delete'],
  });

  assert.match(runCli({
    home,
    args: ['stack'],
  }).output, /no stacks/);
});

test('lists stacks in status json', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['stack', 'shop', 'web', 'api'],
  });

  const status = JSON.parse(runCli({
    home,
    args: ['status', '--json'],
  }).output);

  assert.deepEqual(status.stacks, [
    {
      name: 'shop',
      apps: ['web', 'api'],
      running: 0,
    },
  ]);
});

test('stopping a stack with nothing running says so and succeeds', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['stack', 'shop', 'web', 'api'],
  });

  const result = runCli({
    home,
    args: ['stop', 'shop'],
  });

  assert.equal(result.code, 0);
  assert.match(result.output, /shop: nothing running/);
});

test('starting a stack names the member that failed and exits non-zero', () => {
  const home = makeHome();

  fs.writeFileSync(path.join(home, 'code', 'web', 'package.json'), JSON.stringify({
    scripts: {
      dev: 'node -e "process.exit(1)"',
    },
  }));
  runCli({
    home,
    args: ['stack', 'shop', 'web'],
  });

  const result = runCli({
    home,
    args: ['start', 'shop'],
  });

  runCli({
    home,
    args: ['stop'],
  });

  assert.notEqual(result.code, 0);
  assert.match(result.output, /shop: web did not start/);
});

test('forgetting an app takes it out of its stacks and deletes stacks left empty', async () => {
  const { removeApp } = await import('../lib/state.mjs');

  reset();
  saveStack({
    name: 'shop',
    apps: ['web', 'api'],
    appNames: APP_NAMES,
  });
  saveStack({
    name: 'solo',
    apps: ['web'],
    appNames: APP_NAMES,
  });
  removeApp('web');

  assert.deepEqual(readStacks(), [
    {
      name: 'shop',
      apps: ['api'],
    },
  ]);
});

test('refuses an empty or flag-like stack name', () => {
  const home = makeHome();

  for (const name of ['', '-x']) {
    const result = runCli({
      home,
      args: ['stack', name, 'web'],
    });

    assert.notEqual(result.code, 0);
  }

  assert.match(runCli({
    home,
    args: ['stack'],
  }).output, /no stacks/);
});

test('starting a stack counts a running worker with no port as up', () => {
  const home = makeHome();

  fs.writeFileSync(path.join(home, 'code', 'web', 'package.json'), JSON.stringify({
    scripts: {
      dev: 'node -e "setInterval(() => {}, 1000)"',
    },
  }));
  runCli({
    home,
    args: ['stack', 'shop', 'web'],
  });

  const startedAt = Date.now();
  const result = runCli({
    home,
    args: ['start', 'shop'],
  });

  runCli({
    home,
    args: ['stop'],
  });

  assert.equal(result.code, 0, result.output);
  assert.ok(Date.now() - startedAt < WORKER_START_LIMIT_MS);
});
