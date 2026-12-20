import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { nvmNodeBin, nvmrcVersion } from '../lib/scan.mjs';

const makeNvm = (versions) => {
  const nvmDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-nvm-'));

  for (const version of versions) {
    fs.mkdirSync(path.join(nvmDirectory, 'versions', 'node', version, 'bin'), { recursive: true });
  }

  return nvmDirectory;
};

const makeApp = (nvmrc) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-app-'));

  if (nvmrc !== null) {
    fs.writeFileSync(path.join(directory, '.nvmrc'), nvmrc);
  }

  return directory;
};

const binFor = (nvmDirectory, version) => {
  return path.join(nvmDirectory, 'versions', 'node', version, 'bin');
};

test('picks the newest installed node matching a major version in .nvmrc', () => {
  const nvmDirectory = makeNvm(['v22.23.4', 'v26.9.0', 'v26.15.1', 'v2.6.0']);

  assert.equal(nvmNodeBin(makeApp('26\n'), nvmDirectory), binFor(nvmDirectory, 'v26.15.1'));
  assert.equal(nvmNodeBin(makeApp('v22'), nvmDirectory), binFor(nvmDirectory, 'v22.23.4'));
});

test('matches an exact version and a major.minor prefix', () => {
  const nvmDirectory = makeNvm(['v26.9.0', 'v26.15.1']);

  assert.equal(nvmNodeBin(makeApp('26.9.0'), nvmDirectory), binFor(nvmDirectory, 'v26.9.0'));
  assert.equal(nvmNodeBin(makeApp('26.15'), nvmDirectory), binFor(nvmDirectory, 'v26.15.1'));
});

test('finds .nvmrc in a parent folder', () => {
  const nvmDirectory = makeNvm(['v26.15.1']);
  const root = makeApp('26');
  const child = path.join(root, 'packages', 'web');

  fs.mkdirSync(child, { recursive: true });
  assert.equal(nvmNodeBin(child, nvmDirectory), binFor(nvmDirectory, 'v26.15.1'));
});

test('returns null without .nvmrc, for aliases, or when the version is not installed', () => {
  const nvmDirectory = makeNvm(['v22.23.4']);

  assert.equal(nvmNodeBin(makeApp(null), nvmDirectory), null);
  assert.equal(nvmNodeBin(makeApp('lts/*'), nvmDirectory), null);
  assert.equal(nvmNodeBin(makeApp('26'), nvmDirectory), null);
  assert.equal(nvmNodeBin(makeApp('26'), path.join(os.tmpdir(), 'wormhole-no-nvm')), null);
});

test('reads the wanted version from .nvmrc', () => {
  assert.equal(nvmrcVersion(makeApp('v26\n')), '26');
  assert.equal(nvmrcVersion(makeApp('lts/*')), null);
  assert.equal(nvmrcVersion(makeApp(null)), null);
});
