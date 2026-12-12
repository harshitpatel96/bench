# Central bench UI

One `bench ui` server on 127.0.0.1:7420 serves every project on the machine. It runs as a user
service (systemd on Linux, launchd on macOS), lists the projects on a Projects page, and serves
each project's existing screens under `/p/<id>/`. The service keeps no database: the project
list is a small JSON file, and every page reads the project's own folders.

## Project list

`$BENCH_CONFIG_DIR/projects.json`, else `$XDG_CONFIG_HOME/bench/projects.json`, else
`~/.config/bench/projects.json` (the same path on Linux and macOS).

```json
{ "projects": [ { "id": "benchmarks", "name": "benchmarks", "path": "/home/me/Workspace/personal/benchmarks" } ] }
```

- `path` is the benchmarks root: the absolute, real folder that holds `bench.yaml`.
- `name` is asked for when a project is added. It defaults to the `name` in `bench.yaml`, and
  `bench init` writes the chosen name to both places. Adding a project never edits its files.
- `id` is the name made URL-safe (lowercase, `[a-z0-9-]`). On a collision it gets `-2`, `-3`, ...
  The name shown is `name`; the id only appears in addresses.
- Writes go to a temporary file and are renamed into place. The server reads the file on every
  request that needs it (it is a few hundred bytes), so CLI changes show at once.

Who adds and removes projects:

| Command | Effect |
|---|---|
| `bench init [path] [--name N]` | creates the root, as now, then adds it to the list |
| `bench projects add [path] [--name N]` | adds an existing root (found from `path` like any command) |
| `bench projects` | lists id, name, path and status (`ok`, `missing`, `invalid`) |
| `bench projects remove <id>` | takes the project off the list; never deletes files |
| UI: Add project / Remove | the same code as the two commands above |

With no `--name` on a terminal, `init` and `projects add` ask for the name and show the default;
otherwise they take the default. Every other command run inside a root that is not on the list
works as before and prints one line to stderr when stderr is a terminal:
`bench: this project is not in the bench UI; run "bench projects add" to list it`.

Guards for add, in the CLI and the API alike: the path is absolute after resolving, exists (for
init: its parent exists), is inside the home folder after `realpath`, and neither lies inside
nor contains another listed project. A path already listed returns that project. Init never
overwrites a file, as now.

## Service

| | Linux | macOS |
|---|---|---|
| File | `~/.config/systemd/user/bench-ui.service` | `~/Library/LaunchAgents/dev.bench.ui.plist` |
| Start | `systemctl --user enable --now bench-ui` | `launchctl bootstrap gui/$UID <plist>` |
| Restart | `Restart=on-failure` | `KeepAlive` |
| Logs | `journalctl --user -u bench-ui` | `~/Library/Logs/bench-ui.log` |

- `bench service install|uninstall|start|stop|restart|status|logs` manages it. The unit or plist
  text comes from a pure function, so tests check it without installing anything.
- The service runs `<absolute bun> <absolute cli.ts> ui --foreground --port 7420`.
- systemd and launchd start services with a bare PATH. Runs launched from the UI need `omp`,
  `claude`, `codex`, `kiro` and `docker`, so `install` records the current `PATH` and `HOME` in
  the unit. Running `install` again after a PATH change refreshes it.
- On Linux the service survives logout only with lingering on (`loginctl enable-linger`);
  `status` says when it is off.
- Runs are detached child processes, so restarting the service does not stop them.

`bench ui [--open] [--port N]`:
1. If a bench UI already answers `GET /api/health` on the port, print its address: this
   project's page when the current root is listed, else the Projects page plus the
   `bench projects add` hint.
2. Else, if the service is installed, start it, wait for `/api/health`, then step 1.
3. Else run in the foreground, as now.

`bench ui --foreground` always runs in the foreground; the service uses it.

## Addresses

| Address | Serves |
|---|---|
| `/` | Projects page |
| `/p/<id>/...` | every existing screen, unchanged inside (`/p/<id>/`, `/p/<id>/e/<ref>`, `/p/<id>/run?file=...`) |
| `GET /api/health` | `{ ok: true, service: "bench-ui", version }` |
| `GET /api/projects` | the list, with a summary per project (below) |
| `POST /api/projects/preview` | `{ path }` → what Add would do: root found or not, default name, files init would create, problems |
| `POST /api/projects/add` | `{ path, name, create }` → the added project; `create: true` runs init when there is no root |
| `POST /api/projects/remove` | `{ id }` |
| `/api/p/<id>/...` | every existing endpoint, served for that project's root |

An unknown id is a 404 with the list of ids. The old unprefixed addresses go away.

Per-project summary in `GET /api/projects`: id, name, path, status, benchmark count, experiment
count, latest run (ref, timestamp, best subject, its score), live runs, runs and spend in the last
30 days. A `missing` or `invalid` project has only id, name, path, status and its problem.

## Reading from the folders

Each request under `/api/p/<id>/` resolves that root's `bench.yaml` again (it is small), so an
edit to `bench.yaml` shows without a restart. Results and experiments are read from the folders
on each request, as now. The one cache: the list row of each `summary.json`, keyed by path,
modification time and size, re-read when any of them changes and dropped when its file is gone.
Measured before this change, listing 500 experiment runs re-parsed 22 MB of JSON on every request
(335 ms, 277 MB peak); with the cache a repeat list reads only the folder entries.
