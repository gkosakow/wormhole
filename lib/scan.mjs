import fs from 'node:fs';
import path from 'node:path';

import { readApps, uniqueAppName } from './state.mjs';

const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cjs'];
const ENV_FILES = ['.env.local', '.env'];
const SKIPPED_FOLDERS = ['node_modules'];
const LITERAL_BASE = /\bbase\s*:\s*['"`]([^'"`$]*)['"`]/;
const ANY_BASE = /\bbase\s*:/;
const PORT_LINE = /^\s*(?:API_|SERVER_|APP_|HTTP_)?PORT\s*=\s*['"]?(\d+)/m;

const ENV_PREFIX_COMMANDS = ['cross-env', 'env'];

const DEV_SCRIPT_NAMES = ['dev', 'start'];

export const readScript = (name, directory = '.') => {
  try {
    const packageJson = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));

    return packageJson.scripts?.[name] ?? '';
  } catch {
    return '';
  }
};

export const devScriptName = (directory = '.') => {
  return DEV_SCRIPT_NAMES.find((name) => {
    return readScript(name, directory);
  }) ?? null;
};

export const readDevScript = (directory = '.') => {
  const name = devScriptName(directory);

  return name ? readScript(name, directory) : '';
};

const commandOf = (segment) => {
  const tokens = segment.trim().split(/\s+/);
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index];
    const isAssignment = /^\w+=/.test(token);

    if (isAssignment || ENV_PREFIX_COMMANDS.includes(token)) {
      index += 1;
      continue;
    }

    if (token === 'dotenv') {
      const separator = tokens.indexOf('--', index);

      index = separator === -1 ? tokens.length : separator + 1;
      continue;
    }

    return token;
  }

  return '';
};

export const isViteScript = (devScript) => {
  const segments = devScript.split(/&&|;|\|\|/);
  const command = commandOf(segments[segments.length - 1]);

  return command === 'vite' || command.endsWith('/vite');
};

const readFirst = (params) => {
  const { directory, files } = params;

  for (const file of files) {
    try {
      return fs.readFileSync(path.join(directory, file), 'utf8');
    } catch {
      continue;
    }
  }

  return null;
};

const normalizeBase = (base) => {
  const trimmed = `/${base}`.replace(/\/+/g, '/').replace(/\/$/, '');

  return trimmed || '/';
};

export const readViteBase = (directory) => {
  const config = readFirst({
    directory,
    files: VITE_CONFIG_FILES,
  });

  if (!config || !ANY_BASE.test(config)) {
    return '/';
  }

  const literal = config.match(LITERAL_BASE);

  return literal ? normalizeBase(literal[1]) : null;
};

export const readEnvPort = (directory) => {
  for (const file of ENV_FILES) {
    const text = readFirst({
      directory,
      files: [file],
    });
    const port = text?.match(PORT_LINE)?.[1];

    if (port) {
      return Number(port);
    }
  }

  return null;
};

export const describeFolder = (directory) => {
  const devScript = readDevScript(directory);

  if (!devScript) {
    return null;
  }

  const isApp = isViteScript(devScript);

  return {
    name: uniqueAppName({
      directory,
      apps: readApps(),
    }),
    directory,
    kind: isApp ? 'app' : 'service',
    base: isApp ? readViteBase(directory) : null,
    port: isApp ? null : readEnvPort(directory),
  };
};

const childFolders = (root) => {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => {
      return entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_FOLDERS.includes(entry.name);
    }).map((entry) => {
      return path.join(root, entry.name);
    });
  } catch {
    return [];
  }
};

export const scanFolders = (roots) => {
  const directories = new Set();

  for (const root of roots) {
    directories.add(path.resolve(root));

    for (const child of childFolders(path.resolve(root))) {
      directories.add(child);
    }
  }

  return [...directories].map(describeFolder).filter(Boolean).sort((first, second) => {
    return first.name.localeCompare(second.name);
  });
};

const clashKey = (found) => {
  if (found.kind === 'app' && found.base) {
    return `base ${found.base}`;
  }

  if (found.kind === 'service' && found.port) {
    return `port ${found.port}`;
  }

  return null;
};

export const clashFor = (params) => {
  const { found, others } = params;

  const key = clashKey(found);
  const names = others.filter((other) => {
    return other.name !== found.name && key && clashKey(other) === key;
  }).map((other) => {
    return other.name;
  });

  if (names.length === 0) {
    return null;
  }

  return `same ${key.split(' ')[0]} as ${names.join(', ')}`;
};
