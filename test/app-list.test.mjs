import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appNameFor, appPath, buildAppList, uniqueAppName } from '../lib/state.mjs';

test('names an app after its folder', () => {
  assert.equal(appNameFor('/home/dev/code/admin'), 'admin');
  assert.equal(appNameFor('/home/dev/code/my app'), 'my-app');
});

test('lists known and running apps once each, sorted by name', () => {
  const list = buildAppList({
    apps: [
      {
        name: 'web',
        directory: '/code/web',
      },
      {
        name: 'admin',
        directory: '/code/admin',
      },
    ],
    routes: [
      {
        name: 'web',
        directory: '/code/web',
        port: 5000,
      },
      {
        name: 'docs',
        directory: '/code/docs',
        port: 5001,
      },
    ],
    startingNames: [],
  });

  assert.deepEqual(list.map((app) => {
    return `${app.name}:${app.status}:${app.directory}`;
  }), ['admin:stopped:/code/admin', 'docs:running:/code/docs', 'web:running:/code/web']);
});

test('marks an app as starting until its route appears', () => {
  const apps = [
    {
      name: 'admin',
      directory: '/code/admin',
    },
  ];

  const starting = buildAppList({
    apps,
    routes: [],
    startingNames: ['admin'],
  });
  const running = buildAppList({
    apps,
    routes: [
      {
        name: 'admin',
        directory: '/code/admin',
      },
    ],
    startingNames: ['admin'],
  });

  assert.equal(starting[0].status, 'starting');
  assert.equal(running[0].status, 'running');
});

test('app URLs end with a slash so Vite serves them', () => {
  assert.equal(appPath('/admin'), '/admin/');
  assert.equal(appPath('/'), '/');
});

test('gives a second folder with the same name its parent as a prefix', () => {
  const apps = [{
    name: 'web',
    directory: '/code/shop/apps/web',
  }];

  assert.equal(uniqueAppName({
    directory: '/code/shop/apps/web',
    apps,
  }), 'web');
  assert.equal(uniqueAppName({
    directory: '/code/billing/web',
    apps,
  }), 'billing-web');
  assert.equal(uniqueAppName({
    directory: '/code/docs',
    apps,
  }), 'docs');
});
