# wormhole

![wormhole: a galaxy flowing into a dark throat, in a starfield](docs/banner.gif)

Runs a whole local stack from one terminal control center: every repo's `dev` script (or `start`, when a repo has no `dev`), with start, stop and logs in one place. Frontends, APIs and workers alike.

Vite apps also share one port, each at its own path, so OAuth logins, cookies and CORS keep working:

```
localhost:3000/          -> landing
localhost:3000/admin/    -> admin
localhost:3000/docs/     -> docs
```

Everything else runs as a **service** on its own port.

## Install

Needs Node 20 or later, on macOS or Linux.

```sh
npm install -g github:gkosakow/wormhole
wormhole install
exec zsh
```

`wormhole install` adds a shell hook so `pnpm dev` goes through wormhole. `wormhole update` pulls the latest version.

## Use it

1. Run `wormhole` and press `a` to scan a folder of repos. Pick the apps and services to add. Nothing starts yet.
2. Select one and press `enter` to start it, `o` to open it.
3. For Vite apps sharing the port, give each its own `base` in `vite.config.ts`, like `base: '/admin/'`. One app can keep `/`. When a second app wants a path that's taken, it runs on its own port instead (`app  :5173` in the stack).

Running `pnpm dev` in an app's folder works too, and the app shows up in the control center. Apps keep running after the control center closes. `wormhole stop` stops everything. When an app crashes, the stack marks it `✕ crashed` with its error line until its next start.

Skip the `Local:` URL Vite prints. It bypasses wormhole, so login breaks there.

## Keys

| Key | Action |
| --- | --- |
| `↑` `↓` or `1` to `9` | Select an app |
| `enter` / `r` | Start or stop / restart the app |
| `o` | Open the app in the browser |
| `a` | Scan a folder for apps and services |
| `x` then `x` | Forget the app |
| `tab` / `l` | Logs for every app or the selected one / hide logs |
| `←` `→` | Scroll logs one line (hold `shift` for half a screen), `g` back to live |
| `c` | Clear the logs pane |
| `w` | Stop or start the proxy |
| `p` / `u` | Change the proxy port / restart the proxy to apply an update |
| `?` | Show every key |
| `q` | Quit (apps keep running) |

## Commands

| Command | Action |
| --- | --- |
| `wormhole` | Open the control center |
| `wormhole scan [folder]` | Find apps and services and pick which to add |
| `wormhole status [--json]` | List apps, whether they run, and their URLs |
| `wormhole start <app>` | Start an app in the background, wait until it's up, print its URL |
| `wormhole restart <app>` | Restart one app |
| `wormhole logs <app> --lines 50` | Print an app's recent log and exit |
| `wormhole stop [app]` | Stop one app, or every app and the proxy |
| `wormhole port [number]` | Show or change the proxy port (default 3000) |
| `wormhole doctor` | Check the setup and every app for common problems |
| `WORMHOLE=0 pnpm dev` | Run one app without wormhole |

`wormhole --help` lists the rest.

## AI agents

Agents use the same commands, which never wait for input and exit non-zero on failure: `wormhole status --json`, `wormhole start <app>`, `wormhole logs <app> --lines 50`. Anything an agent starts shows up in the control center.

`wormhole install` links an agent skill into `~/.claude/skills/wormhole` when Claude Code is installed. The skill tells agents to use these commands instead of `pnpm dev`, which never returns. For other agents, copy [`skills/wormhole/SKILL.md`](skills/wormhole/SKILL.md) into their instructions file, such as `AGENTS.md`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `port 3000 is taken by something that is not wormhole` | Stop the program the message names, or press `p` to use another port |
| `outdated wormhole hook` or Vite's `Port 3000 is in use` | The terminal predates the install. Run `exec zsh` |
| An app says it is not responding | It is still starting or crashed. Check its logs |

## How it works

The shell hook wraps `npm`, `pnpm` and `yarn`. A `dev` command, or `start` in a repo with no `dev` script, starts the proxy if needed, runs Vite on a free port and routes its `base` path to it. Any repo whose `dev` script isn't Vite runs as a service on its own port. Each app runs on the Node version its `.nvmrc` names, when nvm has it installed. The proxy only listens on localhost, and exits after 5 minutes with no apps running (the next app starts it again). State lives in `~/.wormhole`.

No dependencies. `npm test` runs the tests.

## License

MIT
