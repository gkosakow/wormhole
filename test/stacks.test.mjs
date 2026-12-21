import assert from 'node:assert/strict';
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

test('nests members, repeats shared apps, groups the rest', () => {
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

  assert.deepEqual(rows.map(describeRow), ['stack a 1', 'app x', 'app y last', 'stack b 0', 'app y last', 'loose', 'app z last']);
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
