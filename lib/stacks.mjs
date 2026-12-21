import { readConfig, writeConfig } from './state.mjs';

export const LOOSE_GROUP = '';

const storedStacks = () => {
  return readConfig().stacks ?? {};
};

export const readStacks = () => {
  return Object.entries(storedStacks()).map(([name, apps]) => {
    return {
      name,
      apps,
    };
  }).sort((first, second) => {
    return first.name.localeCompare(second.name);
  });
};

export const readFoldedStacks = () => {
  return readConfig().foldedStacks ?? [];
};

const writeFolded = (folded) => {
  writeConfig({ foldedStacks: folded });
};

export const deleteStack = (name) => {
  const { [name]: removed, ...rest } = storedStacks();

  writeConfig({ stacks: rest });
  writeFolded(readFoldedStacks().filter((folded) => {
    return folded !== name;
  }));
};

const refuseAppName = (params) => {
  const { name, appNames } = params;

  if (appNames.includes(name)) {
    throw new Error(`${name} is an app name`);
  }
};

export const saveStack = (params) => {
  const { name, apps, appNames } = params;

  refuseAppName({
    name,
    appNames,
  });

  const members = [...new Set(apps)].filter((app) => {
    return appNames.includes(app);
  });

  if (members.length === 0) {
    deleteStack(name);
    return;
  }

  writeConfig({
    stacks: {
      ...storedStacks(),
      [name]: members,
    },
  });
};

export const renameStack = (params) => {
  const { from, to, appNames } = params;

  refuseAppName({
    name: to,
    appNames,
  });

  const apps = storedStacks()[from] ?? [];
  const wasFolded = readFoldedStacks().includes(from);

  deleteStack(from);
  saveStack({
    name: to,
    apps,
    appNames,
  });

  if (wasFolded) {
    toggleFold(to);
  }
};

export const toggleFold = (name) => {
  const folded = readFoldedStacks();

  if (folded.includes(name)) {
    writeFolded(folded.filter((other) => {
      return other !== name;
    }));
    return;
  }

  writeFolded([...folded, name]);
};

const appRows = (params) => {
  const { members, stackName } = params;

  return members.map((app, index) => {
    return {
      kind: 'app',
      app,
      stackName,
      isLast: index === members.length - 1,
    };
  });
};

export const buildStackRows = (params) => {
  const { list, stacks, folded } = params;

  if (stacks.length === 0) {
    return list.map((app) => {
      return {
        kind: 'app',
        app,
        stackName: null,
        isLast: false,
      };
    });
  }

  const byName = new Map(list.map((app) => {
    return [app.name, app];
  }));
  const stacked = new Set();
  const rows = [];

  for (const stack of stacks) {
    const members = stack.apps.map((name) => {
      return byName.get(name);
    }).filter(Boolean);
    const isFolded = folded.includes(stack.name);

    for (const member of members) {
      stacked.add(member.name);
    }

    rows.push({
      kind: 'stack',
      name: stack.name,
      members,
      runningCount: members.filter((member) => {
        return member.status !== 'stopped';
      }).length,
      isFolded,
    });

    if (!isFolded) {
      rows.push(...appRows({
        members,
        stackName: stack.name,
      }));
    }
  }

  const loose = list.filter((app) => {
    return !stacked.has(app.name);
  });

  if (loose.length === 0) {
    return rows;
  }

  const isLooseFolded = folded.includes(LOOSE_GROUP);

  rows.push({
    kind: 'loose',
    isFolded: isLooseFolded,
  });

  if (!isLooseFolded) {
    rows.push(...appRows({
      members: loose,
      stackName: null,
    }));
  }

  return rows;
};
