# wormhole

Run every Vite app at once on one port. Each app gets its own path on `http://localhost:3000`, and login keeps working because every app shares one origin.

```
localhost:3000/web      -> ~/code/web
localhost:3000/admin    -> ~/code/admin
localhost:3000/docs     -> ~/code/docs
localhost:3000/         -> ~/code/landing
```

TODO: add a GIF of the live screen here.

## Why

Running several frontends locally usually means juggling ports: one app on 3000, the next on 3001, then 5173. That breaks anything tied to an exact origin. OAuth providers like Auth0, Okta and Cognito only redirect to allowed URLs, and most of them can't wildcard `localhost` ports or subdomains. Cookies and CORS rules split the same way.

wormhole puts every app behind one origin, routed by path, the way many production setups serve several apps from one domain. Nothing in the apps changes. `pnpm dev` works as before.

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

1. In an app's folder, run `pnpm dev`. `npm run dev` and `yarn dev` work too.
2. Wait for the green **wormhole ready** line.
3. Open the URL on that line, for example `http://localhost:3000/admin`.

Each app runs in its own terminal tab. Vite also prints a `Local:` URL, but that one bypasses wormhole and its origin doesn't match the others. Apps that open a browser on start open the wormhole URL instead.

## Commands

| Command | What it does |
| --- | --- |
| `wormhole` | Opens a live screen with a spinning wormhole, every running app, and their logs |
| `wormhole status` | Lists running apps and their URLs |
| `wormhole watch` | Follows every app's output in one terminal, each line labeled with its app |
| `wormhole watch web admin` | Follows only the apps named |
| `wormhole restart` | Restarts the proxy when something seems stuck |
| `wormhole stop` | Stops the proxy and frees the port |
| `wormhole logs` | Shows the proxy's own log |
| `wormhole uninstall` | Removes the shell hook and stops the proxy |
| `WORMHOLE=0 pnpm dev` | Runs one app without wormhole |

### Live screen keys

| Key | What it does |
| --- | --- |
| `l` | Shows or hides the logs |
| `Tab` or `→` | Next app's logs |
| `Shift+Tab` or `←` | Previous app's logs |
| `1` to `9` | Jumps to that app's logs. `0` shows every app |
| `q` | Quits |

## When something goes wrong

| Message | What to do |
| --- | --- |
| `port 3000 is taken by something that is not wormhole` | Another process holds the port, often an app started from an editor's run button. The message names it. Stop it and try again. |
| `This terminal has an outdated wormhole hook` | Run `exec zsh`, or open a new terminal tab. |
| `Port 3000 is in use, trying another one` from Vite | The tab was opened before install. Run `exec zsh`, or open a new tab. |
| `<app> is not responding`, in the browser | The app is still starting or has crashed. Its terminal shows which. |
| Login lands in the wrong app | Two logins were in progress at once. Finish one before starting the next. |

## Updating

```sh
git -C ~/wormhole pull
```

Then run `exec zsh` in open tabs. The proxy restarts with the new code the next time an app starts.

## How it works

### The shell hook

`wormhole install` adds a block to `~/.zshrc` (or `~/.bashrc`), marked with `# >>> wormhole >>>`. The block defines shell functions: `wormhole` runs `node bin/wormhole.mjs`, and `npm`, `pnpm` and `yarn` wrap the real tools. Shells check functions before programs, so `pnpm dev` reaches wormhole first. Every other command passes straight through, and repos whose `dev` script doesn't start with `vite` run unchanged.

### Starting an app

When `pnpm dev` runs in a Vite repo, wormhole:

1. Starts the proxy on port 3000, unless it's already running.
2. Starts Vite on a random free port, replacing any `--port` in the script.
3. Asks Vite for `/`. Vite redirects to its base path, such as `/admin/`, and that's how wormhole learns where the app lives. No config is parsed.
4. Saves the route in `~/.wormhole/routes/`. The route is deleted when the app stops.

### Routing

| Request | Where it goes |
| --- | --- |
| A path under an app's base, like `/admin/...` | That app (the longest matching base wins) |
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
| `WORMHOLE_HOME` | `~/.wormhole` | Routes, logs and proxy state |

## Limits

- Vite only. Other dev servers run unchanged, without the proxy.
- macOS and Linux. It relies on `lsof`, and on `open` or `xdg-open` for browsers.
- One proxy per machine user, on one port.

## Development

The commands live in `bin/wormhole.mjs`, the proxy server in `lib/proxy.mjs`, routing in `lib/state.mjs`, log following in `lib/watch.mjs`, and the spiral in `lib/spiral.mjs`. There are no dependencies. Tests run with `npm test`.

## License

MIT
