import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { cachedBranch, normalizeRepo, readBranch } from '../lib/git.mjs';

const makeRepo = (head) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-repo-'));

  fs.mkdirSync(path.join(directory, '.git'));
  fs.writeFileSync(path.join(directory, '.git', 'HEAD'), head);

  return directory;
};

test('reads the checked out branch, slashes included', () => {
  assert.equal(readBranch(makeRepo('ref: refs/heads/main\n')), 'main');
  assert.equal(readBranch(makeRepo('ref: refs/heads/feature/XL-6176\n')), 'feature/XL-6176');
});

test('finds the repo from an app folder inside a monorepo', () => {
  const repo = makeRepo('ref: refs/heads/XL-5133\n');
  const app = path.join(repo, 'apps', 'territory');

  fs.mkdirSync(app, { recursive: true });

  assert.equal(readBranch(app), 'XL-5133');
});

test('shows a short commit for a detached HEAD', () => {
  assert.equal(readBranch(makeRepo('5ff4965c1b2a3d4e5f60718293a4b5c6d7e8f901\n')), '5ff4965');
});

test('follows a worktree .git file to its own HEAD', () => {
  const repo = makeRepo('ref: refs/heads/main\n');
  const worktreeGit = path.join(repo, '.git', 'worktrees', 'review');
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-worktree-'));

  fs.mkdirSync(worktreeGit, { recursive: true });
  fs.writeFileSync(path.join(worktreeGit, 'HEAD'), 'ref: refs/heads/pr-42\n');
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${worktreeGit}\n`);

  assert.equal(readBranch(worktree), 'pr-42');
});

test('resolves a relative gitdir from the folder holding .git', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-sub-'));
  const moduleGit = path.join(parent, '.git', 'modules', 'lib');
  const submodule = path.join(parent, 'lib');

  fs.mkdirSync(moduleGit, { recursive: true });
  fs.mkdirSync(submodule);
  fs.writeFileSync(path.join(moduleGit, 'HEAD'), 'ref: refs/heads/develop\n');
  fs.writeFileSync(path.join(submodule, '.git'), 'gitdir: ../.git/modules/lib\n');

  assert.equal(readBranch(submodule), 'develop');
});

test('returns null outside a repo or for a missing folder', () => {
  assert.equal(readBranch(fs.mkdtempSync(path.join(os.tmpdir(), 'wormhole-plain-'))), null);
  assert.equal(readBranch(path.join(os.tmpdir(), 'wormhole-missing-folder')), null);
});

test('re-reads a cached branch once it is a second old', () => {
  const repo = makeRepo('ref: refs/heads/main\n');

  assert.equal(cachedBranch(repo, 0), 'main');

  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/XL-6176\n');

  assert.equal(cachedBranch(repo, 500), 'main');
  assert.equal(cachedBranch(repo, 1000), 'XL-6176');
});

test('ssh and https remotes of the same repo match', () => {
  assert.equal(normalizeRepo('git@github.com:GKosakow/wormhole.git'), 'github.com/gkosakow/wormhole');
  assert.equal(normalizeRepo('https://github.com/gkosakow/wormhole/'), 'github.com/gkosakow/wormhole');
  assert.equal(normalizeRepo('ssh://git@host:2222/team/x.git'), 'host:2222/team/x');
});
