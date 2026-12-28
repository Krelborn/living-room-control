# DSM package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** `npm run build` also makes an `.spk` that installs and updates the dashboard through Package Center.
**Architecture:** `scripts/tar.mjs` writes archives; `scripts/spk.mjs` puts the app, its dependencies and the DSM files in `spk/` into one `.spk`; `scripts/build.mjs` makes both builds. On the NAS, a systemd user unit runs the app on Synology's Node.js, with its data in a shared folder.
**Tech Stack:** Node, `node --test`, `sh`. No new dependencies.
**Spec:** `docs/superpowers/specs/2026-12-28-dsm-package-design.md`

## Global Constraints

- Package, user and shared folder are all named `living-room-control`; the display name is `Living Room Control`. Port 8420.
- `os_min_ver="7.2-60085"`, `arch="noarch"`, `install_dep_packages="Node.js_v22"`, `run-as: package`.
- The Docker build, its files and its instructions keep working unchanged.
- Nothing from `data/` ever goes into a build.
- Building and testing work on a Mac without Docker or Synology's toolkit.

## Review Focus

- Docker is still running, so port 8420 is taken: the log says so (Task 2; the message already exists in `server.mjs`).
- The app crashes and restarts: the reason is still in the log (Task 2).
- `npm install` hasn't been run: the build stops and says to run it, rather than making a broken package (Task 2).
- Files copied from Docker belong to another NAS user: the package can still read and replace them (Task 3, on the NAS).
- Stopped or updated while saving a preset: the save finishes (Task 2 passes the stop signal straight to Node; `test/stop.test.mjs` covers the rest).

### Task 1: Data folder setting

**Files:** `lib/data.mjs`, `server.mjs`, `README.md` (Settings and Layout), `test/data.test.mjs`
**Produces:** `dataFile(name: string, env = process.env): string`, moved out of `server.mjs`, which uses it for all five data files. `DATA_DIR` is the folder; unset or empty means `data` beside `server.mjs`.

- [ ] Tests, on the paths alone so nothing searches the real network: `dataFile('tv.json', { DATA_DIR: '/x/y' })` is `/x/y/tv.json`; with `{}` or `{ DATA_DIR: '' }` it is `<repo>/data/tv.json`.
- [ ] Run `node --test test/data.test.mjs`: fails. Implement: passes, and so does `npm test`.
- [ ] Commit.

### Task 2: Build the package

**Files:**
- Create: `scripts/tar.mjs`, `scripts/spk.mjs`, `test/spk.test.mjs`
- Create in `spk/`: `conf/privilege`, `conf/resource`, `conf/systemd/pkguser-living-room-control.service`, `scripts/start-stop-status`, the six install scripts (each only `exit 0`), `app/start.sh`, `app/living-room-control.sc`, `ui/config`, `PACKAGE_ICON.PNG` (64×64), `PACKAGE_ICON_256.PNG` (256×256)
- Modify: `scripts/build.mjs`

**Produces:**
- `tar(entries: {name: string, body: Buffer, mode?: number}[]): Buffer`: uncompressed ustar, root-owned, mode `0o644` by default, with parent folders added as `0o755`. Throws on names over 100 bytes.
- `versionAt(date: Date): string`: `2026-12-28T15:30Z` gives `2026.12.28-1530`.
- `buildSpk(dist: string, { now = new Date(), modules }): Promise<string>`: returns the path of `living-room-control-<version>.spk`. `modules` defaults to the repo's `node_modules`.

**Layout:** the outer archive is an uncompressed tar of `INFO`, `package.tgz` (gzip), `conf/`, `scripts/` and both icons. `package.tgz` holds `app/` (`server.mjs`, `lib`, `public`, `package.json`, `node_modules`, `start.sh`, `living-room-control.sc`) and `ui/` (`config`, `images/icon_256.png`). `node_modules` holds only the packages that `package-lock.json` lists without `dev` or `optional`.

**INFO** also has `version`, `displayname`, `description`, `maintainer="Matt Styles"`, `adminprotocol="http"`, `adminport="8420"` and `dsmuidir="ui"`.

**Resource:** `systemd-user-unit: {}`; `data-share` with `rw` for the package's user; `port-config` with `protocol-file: app/living-room-control.sc`, which has `dst.ports="8420/tcp"` and `port_forward="no"`.

**Service:** `Type=simple`, `Restart=always`, `RestartSec=10`, `After=network-online.target`. `start.sh` sets `NODE_ENV=production`, `TZ=Europe/London` and `DATA_DIR=/var/packages/living-room-control/shares/living-room-control`, appends its output to `$DATA_DIR/dashboard.log`, then `exec`s Node 22 on `server.mjs --lan`. It exits 1 with a message if that folder or Node is missing.

**start-stop-status:** `start` empties the log and then starts the unit, so a restart after a crash keeps the reason. `stop` and `status` use `synosystemctl stop` and `get-active-status`. When run as root, all three go through `sudo -u living-room-control`, as Homebridge's package does.

- [ ] Tests for `tar`: the system `tar -tvf` lists the names, modes and sizes given; a body that isn't a multiple of 512 bytes comes back unchanged; a 101-byte name throws.
- [ ] Tests for `buildSpk`, unpacking with the system `tar`:
  - the outer and inner files are exactly those in **Layout**; every script has mode `755`; `INFO` has every value above
  - the package's user, shared folder, unit and port agree across `INFO`, `conf`, `start.sh`, the `.sc` file and `ui/config`
  - `.DS_Store` and `data` never go in
  - an older `.spk` in `dist` is removed, and the `living-room-control` folder beside it isn't touched
  - an empty `modules` folder rejects with a message containing `npm install`
  - the unpacked app imports `ws` and serves the page (as the last test in `test/build.test.mjs` does), with no link to the repo's `node_modules`
  - `sh -n` accepts every script
- [ ] Run `node --test test/spk.test.mjs`: fails. Implement: passes.
- [ ] Make `npm run build` produce both, and print both paths with a line on how to use each. `build(out)` keeps its signature. `npm test` passes.
- [ ] Commit.

### Task 3: Prove it on the NAS

Matt does the steps in DSM; nothing here is changed on the NAS without him.

- [ ] Check the DSM version is 7.2 or newer and that Package Center offers Node.js v22. If not, stop and revisit the design.
- [ ] Back up the Docker `data` folder, stop the Docker project, and install the `.spk`. The page opens on port 8420 from the Package Center link and from a phone.
- [ ] Stop the package, copy the old `data` files into the shared folder, and run it. Presets and tiles are back, the TV doesn't ask to pair, and saving a preset works.
- [ ] Build again and install over the top. The version goes up, and presets and pairing are still there.
- [ ] Restart the NAS. The dashboard comes back by itself.
- [ ] Fix what this finds, with a test where one is possible, and record the results under the spec's last heading. If it can't be made to work, start the Docker project again.

### Task 4: Instructions

**Files:** `docs/nas.md`, `README.md`

- [ ] `docs/nas.md`: lead with the package (install, update, move from Docker, choose the tiles, read the log, uninstall), using only steps that worked in Task 3. Keep the Docker steps as the alternative. Say to run only one at a time.
- [ ] `README.md`: update `npm run build`, the Layout list and the NAS paragraph.
- [ ] `npm test` passes. Commit.
