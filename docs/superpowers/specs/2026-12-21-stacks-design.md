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

- **A. Named stacks in `config.json`, editable from the TUI and CLI (picked).** One setup, then one keypress. Membership in more than one stack handles optional members.
- B. Group by parent folder automatically. Rejected: APIs and workers sit in separate repos, and you can't leave a member out.
- C. Like A, but defined from the CLI only. Rejected: you'd have to leave the control center to set one up.

## Design

**Wording.** "stack" now means a named set. The list header in the TUI and in `status` changes from "stack" to "apps". The tagline and help intro ("your whole stack") stay as they are.

**Storage.** `~/.wormhole/config.json` gets `stacks: { "<name>": ["app", ...] }`. Members that are no longer registered are skipped when a stack runs and dropped on the next write. A stack whose last member is removed is deleted. A stack can't take the name of an app.

**TUI.**
- Stack rows sit above the app rows and share the same selection and `1` to `9` numbering. A row reads `shop  stack  3 apps  2/3 up`.
- `enter` on a stack: if any member is running, stop them all. Otherwise start them all.
- `r` restarts every member. `o` opens the first member that is an app. `x` `x` forgets the stack, not its apps.
- `g` on an app row opens a stack-name prompt (the same kind of text input as the scan folder prompt, showing existing stack names). `enter` adds the app to that stack, creating the stack if it's new, or takes it out if it's already a member.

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
