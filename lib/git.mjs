import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HEAD_BRANCH = /^ref: refs\/heads\/(.+)$/;
const GITDIR_LINE = /^gitdir: (.+)$/m;
const SHORT_COMMIT_LENGTH = 7;
const BRANCH_CACHE_MS = 1000;

const gitDirectoryIn = (directory) => {
  const dotGit = path.join(directory, '.git');

  let stats;

  try {
    stats = fs.statSync(dotGit);
  } catch {
    return null;
  }

  if (stats.isDirectory()) {
    return dotGit;
  }

  const pointer = fs.readFileSync(dotGit, 'utf8').match(GITDIR_LINE);

  return pointer ? path.resolve(directory, pointer[1].trim()) : null;
};

const findGitDirectory = (directory) => {
  let current = path.resolve(directory);

  while (true) {
    const gitDirectory = gitDirectoryIn(current);

    if (gitDirectory) {
      return gitDirectory;
    }

    const parent = path.dirname(current);

    if (parent === current) {
      return null;
    }

    current = parent;
  }
};

export const readBranch = (directory) => {
  try {
    const gitDirectory = findGitDirectory(directory);

    if (!gitDirectory) {
      return null;
    }

    const head = fs.readFileSync(path.join(gitDirectory, 'HEAD'), 'utf8').trim();
    const branch = head.match(HEAD_BRANCH);

    return branch ? branch[1] : head.slice(0, SHORT_COMMIT_LENGTH);
  } catch {
    return null;
  }
};

export const normalizeRepo = (url) => {
  return String(url ?? '').trim()
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d)/, '$1/')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
};

export const readRepo = (directory) => {
  try {
    return normalizeRepo(execFileSync('git', ['-C', directory, 'remote', 'get-url', 'origin'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString());
  } catch {
    return '';
  }
};

const branchCache = new Map();

export const cachedBranch = (directory, now = Date.now()) => {
  const cached = branchCache.get(directory);

  if (cached && now - cached.readAt < BRANCH_CACHE_MS) {
    return cached.branch;
  }

  const branch = readBranch(directory);

  branchCache.set(directory, {
    branch,
    readAt: now,
  });

  return branch;
};
