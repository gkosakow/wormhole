import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.WORMHOLE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-groups-'));

const { buildGroupRows, deleteGroup, groupAction, logNamesFor, readFoldedGroups, readGroups, renameGroup, saveGroup, toggleFold } = await import('../lib/groups.mjs');

const APP_NAMES = ['web', 'api', 'worker'];

const reset = () => {
  for (const group of readGroups()) {
    deleteGroup(group.name);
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
  if (row.kind === 'group') {
    return `group ${row.name} ${row.runningCount}`;
  }

  if (row.kind === 'loose') {
    return 'loose';
  }

  return `app ${row.app.name}${row.isLast ? ' last' : ''}`;
};

test('saves and reads a group', () => {
  reset();
  saveGroup({
    name: 'shop',
    apps: ['web', 'api'],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readGroups(), [
    {
      name: 'shop',
      apps: ['web', 'api'],
    },
  ]);
});

test('refuses a group named like an app', () => {
  reset();

  assert.throws(() => {
    saveGroup({
      name: 'web',
      apps: ['api'],
      appNames: APP_NAMES,
    });
  }, /web is an app name/);
});

test('drops unregistered members and deletes empty groups', () => {
  reset();
  saveGroup({
    name: 'shop',
    apps: ['web', 'gone'],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readGroups()[0].apps, ['web']);

  saveGroup({
    name: 'shop',
    apps: [],
    appNames: APP_NAMES,
  });

  assert.deepEqual(readGroups(), []);
});

test('renames a group and keeps its fold', () => {
  reset();
  saveGroup({
    name: 'shop',
    apps: ['web'],
    appNames: APP_NAMES,
  });
  toggleFold('shop');
  renameGroup({
    from: 'shop',
    to: 'store',
    appNames: APP_NAMES,
  });

  assert.deepEqual(readGroups().map((group) => {
    return group.name;
  }), ['store']);
  assert.deepEqual(readFoldedGroups(), ['store']);
});

test('builds a flat list when there are no groups', () => {
  const rows = buildGroupRows({
    list: [listItem('api'), listItem('web')],
    groups: [],
    folded: [],
  });

  assert.deepEqual(rows.map((row) => {
    return `${row.kind} ${row.app.name} ${row.groupName}`;
  }), ['app api null', 'app web null']);
});

test('nests members, repeats shared apps, lists the rest flat', () => {
  const rows = buildGroupRows({
    list: [listItem('x', 'running'), listItem('y'), listItem('z')],
    groups: [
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

  assert.deepEqual(rows.map(describeRow), ['group a 1', 'app x', 'app y last', 'group b 0', 'app y last', 'app z']);
  assert.equal(rows.at(-1).groupName, null);
});

test('folds a group to its header', () => {
  const rows = buildGroupRows({
    list: [listItem('x'), listItem('y')],
    groups: [
      {
        name: 'a',
        apps: ['x', 'y'],
      },
    ],
    folded: ['a'],
  });

  assert.deepEqual(rows.map(describeRow), ['group a 0']);
  assert.equal(rows[0].isFolded, true);
  assert.equal(rows[0].members.length, 2);
});

const SCRIPT = path.join(import.meta.dirname, '..', 'bin', 'wormhole.mjs');
const UNUSED_PORT = '39127';
const WORKER_START_LIMIT_MS = 15 * 1000;

const makeHome = () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-group-cli-')));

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

test('defines and lists a group from the command line', () => {
  const home = makeHome();

  assert.equal(runCli({
    home,
    args: ['group', 'shop', 'web', 'api'],
  }).code, 0);

  const listed = runCli({
    home,
    args: ['group'],
  });

  assert.match(listed.output, /shop/);
  assert.match(listed.output, /web, api/);
});

test('refuses unknown group members', () => {
  const result = runCli({
    home: makeHome(),
    args: ['group', 'shop', 'nope'],
  });

  assert.notEqual(result.code, 0);
  assert.match(result.output, /nope/);
});

test('deletes a group from the command line', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['group', 'shop', 'web'],
  });
  runCli({
    home,
    args: ['group', 'shop', '--delete'],
  });

  assert.match(runCli({
    home,
    args: ['group'],
  }).output, /no groups/);
});

test('lists groups in status json', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['group', 'shop', 'web', 'api'],
  });

  const status = JSON.parse(runCli({
    home,
    args: ['status', '--json'],
  }).output);

  assert.deepEqual(status.groups, [
    {
      name: 'shop',
      apps: ['web', 'api'],
      running: 0,
    },
  ]);
});

test('stopping a group with nothing running says so and succeeds', () => {
  const home = makeHome();

  runCli({
    home,
    args: ['group', 'shop', 'web', 'api'],
  });

  const result = runCli({
    home,
    args: ['stop', 'shop'],
  });

  assert.equal(result.code, 0);
  assert.match(result.output, /shop: nothing running/);
});

test('starting a group names the member that failed and exits non-zero', () => {
  const home = makeHome();

  fs.writeFileSync(path.join(home, 'code', 'web', 'package.json'), JSON.stringify({
    scripts: {
      dev: 'node -e "process.exit(1)"',
    },
  }));
  runCli({
    home,
    args: ['group', 'shop', 'web'],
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

test('forgetting an app takes it out of its groups and deletes groups left empty', async () => {
  const { removeApp } = await import('../lib/state.mjs');

  reset();
  saveGroup({
    name: 'shop',
    apps: ['web', 'api'],
    appNames: APP_NAMES,
  });
  saveGroup({
    name: 'solo',
    apps: ['web'],
    appNames: APP_NAMES,
  });
  removeApp('web');

  assert.deepEqual(readGroups(), [
    {
      name: 'shop',
      apps: ['api'],
    },
  ]);
});

test('refuses an empty or flag-like group name', () => {
  const home = makeHome();

  for (const name of ['', '-x']) {
    const result = runCli({
      home,
      args: ['group', name, 'web'],
    });

    assert.notEqual(result.code, 0);
  }

  assert.match(runCli({
    home,
    args: ['group'],
  }).output, /no groups/);
});

test('starting a group counts a running worker with no port as up', () => {
  const home = makeHome();

  fs.writeFileSync(path.join(home, 'code', 'web', 'package.json'), JSON.stringify({
    scripts: {
      dev: 'node -e "setInterval(() => {}, 1000)"',
    },
  }));
  runCli({
    home,
    args: ['group', 'shop', 'web'],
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

const groupRow = (statuses) => {
  const members = statuses.map((status, index) => {
    return listItem(`app${index}`, status);
  });

  return {
    kind: 'group',
    name: 'shop',
    members,
    runningCount: members.filter((member) => {
      return member.status !== 'stopped';
    }).length,
  };
};

test('enter starts a group until every member is up, then stops it', () => {
  assert.equal(groupAction(groupRow(['stopped', 'stopped'])), 'start');
  assert.equal(groupAction(groupRow(['running', 'stopped'])), 'start');
  assert.equal(groupAction(groupRow(['running', 'starting'])), 'stop');
});

test('logs follow every app in a selected group, or the selected app', () => {
  assert.deepEqual(logNamesFor(groupRow(['running', 'stopped'])), ['app0', 'app1']);
  assert.deepEqual(logNamesFor({
    kind: 'app',
    app: listItem('web'),
  }), ['web']);
  assert.equal(logNamesFor(undefined), null);
});
