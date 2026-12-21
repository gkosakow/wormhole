# Stacks: start and stop apps together

## Why

A frontend often needs two APIs and sometimes a worker. Starting four apps one at a time is tedious, and running all of them all the time is wasteful. A stack is a named set of apps you start or stop with one key or one command.

## Goals

- Name a set of apps and services, then start, stop or restart them together from the TUI or the CLI.
- An app can be in more than one stack (`shop` without the worker, `shop-full` with it).
- Set stacks up from the control center, no config editing needed.

## Non-goals

- No start order or dependency waiting between members. They all start at once, the same as pressing enter on each.
- Starting one stack never stops another.

## Approaches

- **A. Named stacks in `config.json`, editable from the TUI and CLI (picked).** One setup, then one keypress. Membership in more than one stack handles optional members. Of the mocked list layouts (stacks section above apps, apps nested under stacks, stack tabs), nested was picked; of the editing flows (type a name per app, tick apps per stack), the checklist was picked.
- B. Group by parent folder automatically. Rejected: APIs and workers sit in separate repos, and you can't leave a member out.
- C. Like A, but defined from the CLI only. Rejected: you'd have to leave the control center to set one up.

## Design

**Wording.** "stack" now means a named set. The list box keeps its "stack" title, since it now shows stacks. The tagline and help intro stay.

**Storage.** `~/.wormhole/config.json` gets `stacks: { "<name>": ["app", ...] }` and `foldedStacks: ["<name>", ...]`. Members that are no longer registered are skipped when a stack runs and dropped on the next write. A stack whose last member is removed is deleted. A stack can't take the name of an app.

**TUI list (mockup B).** Apps sit nested under their stack's header row, in tree form (`├` `└`). Apps in no stack follow the stacks as plain flat rows, with no group header, so today's list is unchanged until you make a stack. An app in two stacks shows under both. Headers and app rows share one selection and `1` to `9` numbering.
- Header row: `▾ ◆ planner  3/4 up` when open, `▸ ◇ planner-full  stopped · 5 apps` when folded. `◆` = any member up.
- `space` on a header folds or unfolds it, and the fold is saved.
- `enter` on a header: if any member is running, stop them all; otherwise start them all. `r` restarts every member. `o` opens the first member that is an app. `x` `x` forgets the stack, not its apps.
- On an app row, every key works as it does today.

**TUI editing (mockup Edit 2).** `e` on a stack header opens a checklist of every registered app, with the members ticked, the same picker as the scan screen. `space` ticks, `enter` saves, `n` renames, `esc` cancels. Saving with nothing ticked deletes the stack. `n` from the list opens a name prompt for a new stack, then the same checklist. There's no per-app `g` key.

**CLI.**
- `wormhole stack` lists stacks and their members.
- `wormhole stack <name> <app...>` creates or replaces a stack.
- `wormhole stack <name> --delete` deletes it.
- `start`, `stop` and `restart` take a stack name as well as an app name. `start <stack>` waits for every member and exits non-zero if any fails.
- `status --json` gains `stacks: [{ name, apps, running }]`.

**Stopping a stack** stops every member, even one that another running stack also uses.

**Docs.** README keys and commands tables, `skills/wormhole/SKILL.md`, `--help` entries.

## Left to the builder

- Where the stack helpers live (`lib/state.mjs` next to the other config helpers is the obvious place).
- Exact row colors and the stack mark.
- Tests: config read and write, membership toggling, dropping missing members, name clash with an app.

**Rename.** Named sets are called groups in the UI, CLI, config (`groups`, `foldedGroups`) and docs, since the main pane is already titled "stack".

**Later changes.** `enter` on a partly running group starts its stopped apps; only a fully running group stops. In one-app log mode, a selected group shows all its apps' logs, titled with the group's name.
