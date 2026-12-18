# wormhole

```text
·..  + .                                 *       .  +      ·  . .
  .  + +   .   ⠛⠛⠛⠙⠙⠙⠙⠙⠋⠋⠋⠋⠋         +.  . .   . ·     ..   .    ·   .
.    ..      ⠾⠾⠛⠛⠛⠛⠙  ⠋⠋⠋⠋⠋⠉⠉⠉·    · ·     ·  .         .          ·. ·
    · .     ⠾⠾⠾⠛ ⠿⠿⠷⠷⠷⠯⠯⠯⠟ ⠉⠉⠉⠉⠁ ·     ·        .   .     + .          ..
    ·.  .  ⠽⠽⠽ ⣾⣾⣾⠿   .⠯⠟⠟⠟⠟⠉⠉⠉⠁⠁    .   ·          .·. ·   ..    . ·
     ..    ⠽⠽  ⣽⣽  ⣯⣟⡿⢿⢿ ⠟⠟⠻⠻ ⠁⠁⠁   ..      w o r m h o l e    +  ..
       ⠁⠁⠁ ⠻⠻⠻ ⣻⣻  ⣿@  ⣻⣻ ⠻⠻⠻ ⠁⠁⠁         · all your apps, one place
.  ·  .⠁⠁⠁ ⠻⠻⠟⠟ ⢿⢿⡿⣟⣯  ⣽⣽  ⠽⠽               http://localhost:3000/ .. .  .
    ·  ⠁⠁⠉⠉⠉⠟⠟⠟⠟⠯    ⠿⣾⣾⣾ ⠽⠽⠽          ·             .   .  ·
   .    ⠁⠉⠉⠉⠉ ⠟⠯⠯⠯⠷⠷⠷⠿⠿ ⠛⠾⠾⠾        . .       . .      .                 .
 ·     ·  ⠉⠉⠉⠋⠋⠋⠋⠋  ⠙⠛⠛⠛⠛⠾⠾        .    .   .    .            ..
            ⠋⠋⠋⠋⠋⠙⠙⠙⠙⠙⠛⠛⠛ ..    .        .     ·   *  .  .    ·
.      .    · ·          .        *  . ·     .           · .       .
```

Run Vite apps on one port, each at its own path, alongside APIs and gateways, all from one control center. Login keeps working because every app shares one origin.

```
localhost:3000/          -> landing
localhost:3000/admin/    -> admin
localhost:3000/docs/     -> docs
```

TODO: add a GIF of the control center here.

## Why

Running several frontends locally usually means one port per app. Anything tied to an exact origin then breaks: OAuth redirects (Auth0, Okta, Cognito), cookies and CORS. wormhole puts every app behind one origin, routed by path, without changing the apps.

## Install

Needs Node 20 or later, on macOS or Linux.

```sh
npm install -g github:gkosakow/wormhole
wormhole install
exec zsh
```

`wormhole install` adds a shell hook so `pnpm dev` goes through wormhole, and links `wormhole` into `~/.local/bin` so scripts and other shells can run it. `exec zsh` reloads the shell (use `exec bash` for bash). To check the install, run `wormhole --version`.

To hack on wormhole itself, clone it instead:

```sh
git clone https://github.com/gkosakow/wormhole.git ~/wormhole
node ~/wormhole/bin/wormhole.mjs install
```

`wormhole update` works either way: it reinstalls from GitHub for an npm install, or runs `git pull` for a clone.

## Services

Any repo whose `dev` script doesn't start with `vite` (an API, a gateway, a worker) runs as a **service**. It shows up in the control center with its logs, and starts and stops like an app, but keeps its own port and skips the proxy. wormhole finds the port by watching what the service listens on, so nothing needs configuring.

```
  1 ● shepherd-api   http://localhost:5158/  :5158  up 3m  service
```

## Set up each app

Give each app its own Vite `base`, for example `base: '/admin/'` in `vite.config.ts`. One app can keep the default `/`.

## Run apps

**From the control center:**

1. Run `wormhole add` in each app's folder, once.
2. Run `wormhole`.
3. Pick an app with `↑` `↓` and press `enter` to start it. Press `o` to open it in the browser.

**From a terminal tab:** run `pnpm dev` in the app's folder, as usual. Open the URL on the green **wormhole ready** line. `npm run dev` and `yarn dev` work too.

Both ways work together. Apps started in a tab show up in the control center, and apps keep running after the control center closes. `wormhole stop` stops everything.

Ignore the `Local:` URL Vite prints. It skips wormhole, so login won't work there.

## Control center

```
▸ 1 ● admin    http://localhost:3000/admin/  :52066  up 4m
  2 ◌ docs     starting
  3 ○ landing  stopped
```

`●` running, `◌` starting, `○` stopped. Each app's log lines use the same color as its name.

| Key | Action |
| --- | --- |
| `↑` `↓` or `k` `j` | Select an app |
| `1` to `9` | Jump to an app |
| `enter` | Start or stop the app |
| `r` | Restart the app |
| `o` | Open the app in the browser |
| `x` then `x` | Forget the app (stop it first) |
| `tab` | Logs for every app, or only the selected one |
| `l` | Show or hide logs |
| `R` | Restart the proxy |
| `p` | Change the proxy port |
| `?` | Show all keys (`esc` closes) |
| `q` | Quit (apps keep running) |

## Commands

| Command | Action |
| --- | --- |
| `wormhole` | Open the control center |
| `wormhole add [folder]` | Register an app or service |
| `wormhole forget <app>` | Unregister an app |
| `wormhole port [number]` | Show or change the proxy port |
| `wormhole status` | List running apps and their URLs |
| `wormhole stop` | Stop every app and the proxy |
| `wormhole restart` | Restart the proxy |
| `wormhole watch [app...]` | Follow app output in this terminal |
| `wormhole logs` | Follow the proxy's own log |
| `wormhole update` | Update to the latest version |
| `wormhole uninstall` | Remove the shell hook and the PATH link |
| `wormhole --help` | Show every command. `wormhole <command> --help` explains one |
| `wormhole --version` | Show the version |
| `WORMHOLE=0 pnpm dev` | Run one app without wormhole |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `port 3000 is taken by something that is not wormhole` | Another process holds the port, often an app started from an editor. The message names it. Stop it and retry. |
| Vite says `Port 3000 is in use`, or `outdated wormhole hook` appears | The terminal predates the install or update. Run `exec zsh`. |
| `<app> is already running` | That app is already up in another tab or the control center. Stop that copy first, or just use it. |
| `<app> is not responding` in the browser | The app is still starting or crashed. Check its logs in the control center. |
| Login lands in the wrong app | Two logins ran at once. Finish one before starting the next. |

## How it works

- **Shell hook.** `install` adds a block to `~/.zshrc` (or `~/.bashrc`) that wraps `npm`, `pnpm` and `yarn`. A `dev` command in a repo with a `dev` script goes through wormhole. Everything else runs untouched.
- **Starting an app.** wormhole starts the proxy on port 3000 if needed, runs Vite on a random free port, and asks Vite for `/` to learn its base from the redirect. No config is parsed. Output goes to `~/.wormhole/logs/<app>.log`.
- **Routing.** Requests go to the app with the longest matching base. A base without its slash, like `/admin`, redirects to `/admin/`. An OAuth return to `/?code=...` goes to the app last opened in the browser. Anything else goes to the app with base `/`.
- **Remembering apps.** Each registered app is a file in `~/.wormhole/apps/` holding its folder path, so the list survives reboots.
- **Security.** The proxy only listens on `127.0.0.1` and `::1`, rejects requests whose `Host` isn't localhost (which blocks DNS rebinding), and refuses websockets from other sites.
- **Self-update.** The proxy restarts itself when its code changes. Running apps keep their routes.

Two apps with the same base can't both be reached. The newest one wins, and a warning prints.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORMHOLE_PORT` | `3000` | Proxy port for one shell. Overrides the port saved with `wormhole port` or `p` |
| `WORMHOLE_HOME` | `~/.wormhole` | Apps, routes, logs and state |

## Limits

- Only Vite apps get a path on the proxy. Other dev servers run as services on their own port.
- macOS and Linux only.

## Development

No dependencies. Tests run with `npm test`. The commands live in `bin/wormhole.mjs`, and the rest in `lib/`: `proxy.mjs` (server), `state.mjs` (routing and app list), `watch.mjs` (logs) and `spiral.mjs` (the art).

## License

MIT
