---
name: wormhole
description: Start, stop, restart and inspect local dev servers through wormhole, which runs a whole local stack (Vite apps on one port by path, plus APIs and other dev scripts) for the user. Use when a task needs a local app or API running, its URL, its logs, or a restart after a change, in any machine where the `wormhole` command exists. Use it instead of running `pnpm dev`, `npm run dev`, `yarn dev` or `pnpm start` directly.
---

# wormhole

wormhole runs the user's local apps and services. Vite apps share one port (default `localhost:3000`) at their own path, so logins keep working. Other dev scripts run as services on their own port. The user watches everything in the `wormhole` control center, so anything started here shows up there with its logs.

## Rules

- Never run `pnpm dev`, `npm run dev`, `yarn dev` or `pnpm start` directly. They block the shell forever. Use `wormhole start <app>`.
- Never run bare `wormhole`. It opens a full-screen interface that waits for keys.
- Never run `wormhole watch` or `wormhole logs` without an app. Both follow output forever.
- Don't stop apps the task didn't start unless the user asks. `wormhole stop` with no app stops the user's whole stack.
- Use the URL that wormhole prints, not the `Local:` URL in Vite's output.

## Commands

| Command | Does | Exit code |
| --- | --- | --- |
| `wormhole status --json` | Lists every app: name, kind (`app` or `service`), status (`running`, `starting`, `stopped` or `crashed`), error (the crash line), url, port, pid, folder, branch (the folder's git branch, or a short commit when detached). Also the proxy state, and `groups`: name, apps, running count | 0 |
| `wormhole doctor` | Checks the setup and every app: shell hook, proxy port, folders, node_modules, last crash, clashing paths or ports. Each problem comes with its fix | 0, or 1 when something is broken |
| `wormhole start <app>` | Starts the app in the background, waits until it's up, prints its URL | 0 when up or already running. 1 with the end of its log when it fails |
| `wormhole start <group>` | Starts every app in the group at once, waits for all, prints each URL | 0 when all are up. 1 naming the apps that failed |
| `wormhole restart <app>` | Stops and starts the app, waits until it's up | Same as start |
| `wormhole stop <app>` | Stops one app | 0, or 1 if it isn't running |
| `wormhole stop <group>` | Stops every running app in the group | 0 |
| `wormhole group [name] [app...] [--delete]` | Lists groups, makes or replaces one, or deletes one. Apps stay registered | 0, or 1 for an unknown app or group |
| `wormhole logs <app> --lines 50` | Prints the app's last lines and exits | 0 |
| `wormhole add <folder>` | Registers a folder that has a `dev` or `start` script, without starting it | 0 |

App names come from `wormhole status --json`. They're usually the folder name. A group is a named set of apps the user starts together. When the task needs several of the user's apps and a group holds them, start the group.

## Typical flow

1. `wormhole status --json` to see what exists and what's already running.
2. `wormhole start <app>` if it isn't running. Use the printed URL.
3. After a failure or a strange response, `wormhole logs <app> --lines 80`. When it isn't clear why, `wormhole doctor`.
4. After changing config or env files, `wormhole restart <app>`.

An app missing from the list needs `wormhole add <folder>` first.
