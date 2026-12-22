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

Running `pnpm dev` in an app's folder works too, and the app shows up in the control center. Apps keep running after the control center closes. `wormhole stop` stops everything. When an app crashes, the stack marks it `✕ crashed` with its error line until its next start. Each row also shows the git branch the app's folder is on, so a stale checkout stands out.

## Groups

A group is a named set of apps that start and stop together, like a frontend, two APIs and a worker. Press `n` in the control center, name it, tick its apps with `space` and press `enter`. Apps then sit under their group in the list. Select the group's row and press `enter` to start whatever in it is stopped (or stop it all once everything is up), `space` to fold it, `e` to change its apps. With a group selected, `tab` shows just its apps' logs. An app can be in more than one group, so `shop` and `shop-with-worker` can share the same APIs.

From a terminal: `wormhole group shop web orders-api auth-api`, then `wormhole start shop`.

Skip the `Local:` URL Vite prints. It bypasses wormhole, so login breaks there.

## Share with a teammate

Press `s` to share your running apps. A teammate on the same wifi presses `b` and picks you, and your control center asks whether to let them in. Once you allow it, they tick the apps they want, and those apps run in their wormhole at the same URLs: `localhost:3000/admin/`, your APIs on the same ports, logins included. The status box shows who is borrowing what. On a VPN, nearby search doesn't work, so press `i` to copy an invite (`wormhole borrow <address> --code <code>`) and send it to them. Ticking an app they already run stops theirs first. Borrowed apps show `↪` in the stack, follow your apps going up and down, and go back on their own within seconds once you stop sharing. Press `b` again to change what you borrow.

Anyone who wants to borrow needs your OK or your code. Each share gets a new code, and a machine that guesses wrong 5 times is shut out until you share again. Nothing is encrypted on the wire, so turn sharing off on public wifi.

## Message a teammate's agent

Your coding agent can message a teammate's agent through wormhole, for example to ask for a change in their checkout for a PR. Add the MCP server once:

```sh
claude mcp add --scope user wormhole -- wormhole mcp
```

Your agent gets `send_message`, `check_messages` and `reply`. A message reaches your teammate's wormhole, which shows them the full text with allow or deny. Only allowed messages reach their agent, the next time it checks messages, and a denied one comes back to you as declined. Messages need the teammate to be sharing, and the first one asks them to let you connect. A message is tagged with the repo your agent is working in. When they allow it, they pick which of their running agents gets it, with the agent in the same repo picked by default. To have Claude check on its own whenever approved messages wait, add `wormhole hook` as a `UserPromptSubmit` hook in Claude Code settings.

## Keys

| Key | Action |
| --- | --- |
| `↑` `↓` or `1` to `9` | Select an app |
| `enter` / `r` | Start or stop / restart the app, or every app in the selected group |
| `n` / `e` | Make a new group / pick the apps in the selected group |
| `space` | Fold or unfold the selected group |
| `o` | Open the app in the browser |
| `a` | Scan a folder for apps and services |
| `x` then `x` | Forget the app, or the group (its apps stay) |
| `tab` / `l` | Logs for every app or the selected one / hide logs |
| `←` `→` | Scroll logs one line (hold `shift` for half a screen), `g` back to live |
| `c` | Clear the logs pane |
| `w` | Stop or start the proxy |
| `p` / `u` | Change the proxy port / restart the proxy to apply an update |
| `s` | Share your running apps with people on this network, or stop |
| `b` | Borrow a teammate's running apps, or change what you borrow |
| `i` | Copy an invite for a teammate while sharing |
| `?` | Show every key |
| `q` | Quit (apps keep running) |

## Commands

| Command | Action |
| --- | --- |
| `wormhole` | Open the control center |
| `wormhole scan [folder]` | Find apps and services and pick which to add |
| `wormhole status [--json]` | List apps, whether they run, and their URLs |
| `wormhole start <app\|group>` | Start an app or every app in a group in the background, wait until up, print URLs |
| `wormhole restart <app\|group>` | Restart one app or group |
| `wormhole logs <app> --lines 50` | Print an app's recent log and exit |
| `wormhole stop [app\|group]` | Stop one app or group, or every app and the proxy |
| `wormhole group [name] [app...]` | List groups, make or replace one, or `--delete` it |
| `wormhole port [number]` | Show or change the proxy port (default 3000) |
| `wormhole share` | Let people on this network borrow your running apps |
| `wormhole borrow [name\|address] [app...] [--code <code>]` | Use a teammate's running apps as if they ran here |
| `wormhole mcp` | Run the MCP server that lets your agent message teammates' agents |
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
