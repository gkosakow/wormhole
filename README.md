# wormhole

```text
        ⠛⠛⠛⠙⠙⠙⠙⠙⠋⠋⠋⠋⠋
      ⠾⠾⠛⠛⠛⠛⠙  ⠋⠋⠋⠋⠋⠉⠉⠉
     ⠾⠾⠾⠛ ⠿⠿⠷⠷⠷⠯⠯⠯⠟ ⠉⠉⠉⠉⠁
    ⠽⠽⠽ ⣾⣾⣾⠿    ⠯⠟⠟⠟⠟⠉⠉⠉⠁⠁
    ⠽⠽  ⣽⣽  ⣯⣟⡿⢿⢿ ⠟⠟⠻⠻ ⠁⠁⠁     w o r m h o l e
⠁⠁⠁ ⠻⠻⠻ ⣻⣻  ⣿@  ⣻⣻ ⠻⠻⠻ ⠁⠁⠁     all your apps, one port
⠁⠁⠁ ⠻⠻⠟⠟ ⢿⢿⡿⣟⣯  ⣽⣽  ⠽⠽         http://localhost:3000/
⠁⠁⠉⠉⠉⠟⠟⠟⠟⠯    ⠿⣾⣾⣾ ⠽⠽⠽
 ⠁⠉⠉⠉⠉ ⠟⠯⠯⠯⠷⠷⠷⠿⠿ ⠛⠾⠾⠾
   ⠉⠉⠉⠋⠋⠋⠋⠋  ⠙⠛⠛⠛⠛⠾⠾
     ⠋⠋⠋⠋⠋⠙⠙⠙⠙⠙⠛⠛⠛
```

Run every Vite app at once on one port. Each app gets its own path on `http://localhost:3000`, and login keeps working because every app shares one origin.

```
localhost:3000/web      -> ~/code/web
localhost:3000/admin    -> ~/code/admin
localhost:3000/docs     -> ~/code/docs
localhost:3000/         -> ~/code/landing
```

TODO: add a GIF of the control center here.

## Why

Running several frontends locally usually means juggling ports: one app on 3000, the next on 3001, then 5173. That breaks anything tied to an exact origin. OAuth providers like Auth0, Okta and Cognito only redirect to allowed URLs, and most of them can't wildcard `localhost` ports or subdomains. Cookies and CORS rules split the same way.

wormhole puts every app behind one origin, routed by path, the way many production setups serve several apps from one domain. Nothing in the apps changes, and `pnpm dev` works as before. Running `wormhole` opens a control center that starts and stops apps and shows their logs in one terminal.

## Installing

Needs Node 20 or later on macOS or Linux.

1. Clone the repo anywhere and run its installer:

   ```sh
   git clone https://github.com/gkosakow/wormhole.git ~/wormhole
   node ~/wormhole/bin/wormhole.mjs install
   ```

2. Run `exec zsh` (or `exec bash`) to reload the shell, or open a new terminal.

To check the install, run `type wormhole`. It prints `wormhole is a shell function`.

## Running apps

Each app needs its own Vite `base`, like `base: '/admin/'` in `vite.config.ts`. One app can keep the default `/`.

### From the control center

1. Register each app once: run `wormhole add` in its folder. Running `pnpm dev` there also registers it.
2. Run `wormhole`. The control center lists every registered app.
3. Select an app with `↑` and `↓`, then press `enter` to start it. Its logs appear below the list.
4. Press `o` to open the selected app in the browser.

Each row shows the app's number (the key that jumps to it), its state and its URL:

```
▸ 1 ● admin    http://localhost:3000/admin/  :52066  up 4m
  2 ◌ docs     starting
  3 ○ web      stopped
```

`●` means running, `◌` starting, and `○` stopped. Each app has its own color, and its log lines use the same color, so a log line is easy to match to its app.

Apps keep running after the control center closes. `wormhole stop` stops every app and the proxy.

### From a terminal tab

1. In an app's folder, run `pnpm dev`. `npm run dev` and `yarn dev` work too.
2. Wait for the green **wormhole ready** line.
3. Open the URL on that line, for example `http://localhost:3000/admin/`.

Apps started this way show up in the control center too, and can be stopped from there.

Vite also prints a `Local:` URL, but that one bypasses wormhole and its origin doesn't match the others. Apps that open a browser on start open the wormhole URL instead.

## Control center keys

| Key | What it does |
| --- | --- |
| `↑` `↓` or `k` `j` | Selects an app |
| `1` to `9` | Jumps to an app |
| `enter` | Starts or stops the selected app |
| `r` | Restarts the selected app |
| `o` | Opens the selected app in the browser |
| `x` then `x` | Forgets the selected app. It has to be stopped first |
| `tab` | Switches the logs between every app and the selected app |
| `l` | Shows or hides the logs |
| `R` | Restarts the proxy |
| `?` | Shows every key. `esc` or `?` closes it |
| `q` | Quits. Apps keep running |

## Commands

| Command | What it does |
| --- | --- |
| `wormhole` | Opens the control center |
| `wormhole add [folder]` | Registers an app so the control center can start it |
| `wormhole forget <app>` | Removes an app from the control center list |
| `wormhole status` | Lists running apps and their URLs |
| `wormhole stop` | Stops every running app and the proxy |
| `wormhole restart` | Restarts the proxy. Running apps keep their routes |
| `wormhole watch` | Follows every app's output in one terminal, each line labeled with its app |
| `wormhole watch web admin` | Follows only the apps named |
| `wormhole logs` | Shows the proxy's own log |
| `wormhole update` | Pulls the latest wormhole and refreshes the shell hook |
| `wormhole uninstall` | Removes the shell hook and stops the proxy |
| `WORMHOLE=0 pnpm dev` | Runs one app without wormhole |

## When something goes wrong

| Message | What to do |
| --- | --- |
| `port 3000 is taken by something that is not wormhole` | Another process holds the port, often an app started from an editor's run button. The message names it. Stop it and try again. |
| `This terminal has an outdated wormhole hook` | Run `exec zsh`, or open a new terminal tab. |
| `Port 3000 is in use, trying another one` from Vite | The tab was opened before install. Run `exec zsh`, or open a new tab. |
| `<app> is not responding`, in the browser | The app is still starting or has crashed. Its logs in the control center show which. |
| Login lands in the wrong app | Two logins were in progress at once. Finish one before starting the next. |

## Updating

```sh
wormhole update
```

It pulls the latest code and refreshes the shell hook. Run `exec zsh` in open tabs afterwards. The proxy restarts with the new code the next time an app starts.

## How it works

### The shell hook

`wormhole install` adds a block to `~/.zshrc` (or `~/.bashrc`), marked with `# >>> wormhole >>>`. The block defines shell functions: `wormhole` runs `node bin/wormhole.mjs`, and `npm`, `pnpm` and `yarn` wrap the real tools. Shells check functions before programs, so `pnpm dev` reaches wormhole first. Every other command passes straight through, and repos whose `dev` script doesn't start with `vite` run unchanged.

### Remembered apps

Each app wormhole has seen gets a file in `~/.wormhole/apps/`, named after the app's folder and holding its path. `pnpm dev` and `wormhole add` create it, and `wormhole forget` or `x` in the control center removes it. The file outlives the app, so the control center lists every app across reboots. Apps whose folder no longer exists drop out of the list.

### Starting an app

When `pnpm dev` runs in a Vite repo, or the control center starts an app, wormhole:

1. Starts the proxy on port 3000, unless it's already running.
2. Starts Vite on a random free port, replacing any `--port` in the script. Output goes to the terminal, if there is one, and to `~/.wormhole/logs/<app>.log`.
3. Asks Vite for `/`. Vite redirects to its base path, such as `/admin/`, and that's how wormhole learns where the app lives. No config is parsed.
4. Saves the route in `~/.wormhole/routes/`, with the process ID of the app's runner. The route is deleted when the app stops.

The control center starts apps in the background, detached from any terminal. Stopping an app sends its runner a `SIGTERM`, which passes it on to Vite.

### Routing

| Request | Where it goes |
| --- | --- |
| A path under an app's base, like `/admin/...` | That app (the longest matching base wins) |
| The base without its slash, like `/admin` | A redirect to `/admin/`, since Vite only serves the slashed form |
| An OAuth return to the root, `/?code=...` or `/?error=...` | The app last opened in the browser |
| Anything else | The app with base `/`, then the app last opened, then the newest app |

Two apps with the same base can't both be reached. The one started last wins, and a warning prints.

### Security

The proxy listens on `127.0.0.1` and `::1` only. It rejects requests whose `Host` isn't `localhost`, `127.0.0.1` or `[::1]`, which blocks DNS rebinding, and it refuses websockets opened from other sites. App logs in `~/.wormhole/logs/` are readable only by their owner.

### Updating itself

The proxy reports a hash of its own code. When that hash changes, the next `pnpm dev` restarts the proxy. Apps already running keep their routes.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORMHOLE_PORT` | `3000` | Port the proxy listens on |
| `WORMHOLE_HOME` | `~/.wormhole` | Registered apps, routes, logs and proxy state |

## Limits

- Vite only. Other dev servers run unchanged, without the proxy.
- macOS and Linux. It relies on `lsof`, and on `open` or `xdg-open` for browsers.
- One proxy per machine user, on one port.

## Development

The commands live in `bin/wormhole.mjs`, the proxy server in `lib/proxy.mjs`, routing in `lib/state.mjs`, log following in `lib/watch.mjs`, and the spiral in `lib/spiral.mjs`. There are no dependencies. Tests run with `npm test`.

## License

MIT
