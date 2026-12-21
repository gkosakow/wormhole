import { readConfig, writeConfig } from './state.mjs';

const storedGroups = () => {
  return readConfig().groups ?? {};
};

export const readGroups = () => {
  return Object.entries(storedGroups()).map(([name, apps]) => {
    return {
      name,
      apps,
    };
  }).sort((first, second) => {
    return first.name.localeCompare(second.name);
  });
};

export const readFoldedGroups = () => {
  return readConfig().foldedGroups ?? [];
};

const writeFolded = (folded) => {
  writeConfig({ foldedGroups: folded });
};

export const deleteGroup = (name) => {
  const { [name]: removed, ...rest } = storedGroups();

  writeConfig({ groups: rest });
  writeFolded(readFoldedGroups().filter((folded) => {
    return folded !== name;
  }));
};

const refuseAppName = (params) => {
  const { name, appNames } = params;

  if (appNames.includes(name)) {
    throw new Error(`${name} is an app name`);
  }
};

export const saveGroup = (params) => {
  const { name, apps, appNames } = params;

  refuseAppName({
    name,
    appNames,
  });

  const members = [...new Set(apps)].filter((app) => {
    return appNames.includes(app);
  });

  if (members.length === 0) {
    deleteGroup(name);
    return;
  }

  writeConfig({
    groups: {
      ...storedGroups(),
      [name]: members,
    },
  });
};

export const renameGroup = (params) => {
  const { from, to, appNames } = params;

  refuseAppName({
    name: to,
    appNames,
  });

  const apps = storedGroups()[from] ?? [];
  const wasFolded = readFoldedGroups().includes(from);

  deleteGroup(from);
  saveGroup({
    name: to,
    apps,
    appNames,
  });

  if (wasFolded) {
    toggleFold(to);
  }
};

export const toggleFold = (name) => {
  const folded = readFoldedGroups();

  if (folded.includes(name)) {
    writeFolded(folded.filter((other) => {
      return other !== name;
    }));
    return;
  }

  writeFolded([...folded, name]);
};

const appRows = (params) => {
  const { members, groupName } = params;

  return members.map((app, index) => {
    return {
      kind: 'app',
      app,
      groupName,
      isLast: index === members.length - 1,
    };
  });
};

export const buildGroupRows = (params) => {
  const { list, groups, folded } = params;

  if (groups.length === 0) {
    return list.map((app) => {
      return {
        kind: 'app',
        app,
        groupName: null,
        isLast: false,
      };
    });
  }

  const byName = new Map(list.map((app) => {
    return [app.name, app];
  }));
  const grouped = new Set();
  const rows = [];

  for (const group of groups) {
    const members = group.apps.map((name) => {
      return byName.get(name);
    }).filter(Boolean);
    const isFolded = folded.includes(group.name);

    for (const member of members) {
      grouped.add(member.name);
    }

    rows.push({
      kind: 'group',
      name: group.name,
      members,
      runningCount: members.filter((member) => {
        return member.status !== 'stopped';
      }).length,
      isFolded,
    });

    if (!isFolded) {
      rows.push(...appRows({
        members,
        groupName: group.name,
      }));
    }
  }

  const loose = list.filter((app) => {
    return !grouped.has(app.name);
  }).map((app) => {
    return {
      kind: 'app',
      app,
      groupName: null,
      isLast: false,
    };
  });

  return [...rows, ...loose];
};

export const groupAction = (row) => {
  const isFullyUp = row.members.length > 0 && row.runningCount === row.members.length;

  return isFullyUp ? 'stop' : 'start';
};

export const logNamesFor = (row) => {
  if (!row) {
    return null;
  }

  if (row.kind === 'group') {
    return row.members.map((member) => {
      return member.name;
    });
  }

  return [row.app.name];
};
