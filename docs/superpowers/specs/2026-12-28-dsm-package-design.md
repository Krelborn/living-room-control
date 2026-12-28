# DSM package: design

**Why:** updating the dashboard on the NAS means copying files and rebuilding a container by hand. It should be one file, installed through Package Center.

## What it does

- `npm run build` makes two things in `dist`: the `living-room-control` folder for Docker, as now, and `living-room-control-<version>.spk` beside it. Older `.spk` files there are removed.
- **To install or update:** Package Center, **Manual Install**, choose the `.spk`. DSM warns that it's from a third party.
- Package Center shows it with an icon, **Run** and **Stop**, and a link to the dashboard, which is also in DSM's main menu. It starts with the NAS, and restarts if it crashes.
- Presets, pairing, `tiles.json` and the log live in a shared folder called `living-room-control`. Updating or uninstalling leaves them alone.
- It runs as its own limited user, on port 8420 as now.
- **Moving from Docker:** stop the project, install the package, stop it, copy the old `data` files into the shared folder, run it.
- Docker stays supported, as an alternative. Only one of the two should run at a time.
- Left out: update notices, automatic updates, install-time settings. The room and port are the defaults.

## Approaches

1. **A package that runs on Synology's Node.js (chosen by Matt, with Manual Install).** Small, one file for every NAS model that Node.js package supports, and nothing to build on the NAS. Needs Synology's Node.js package.
2. **A package around the Docker container.** Synology supports it from DSM 7.2.1, but it still builds an image on the NAS. The docs don't say whether third parties can use it, or what an update does to the image.
3. **A package feed, so updates appear by themselves.** Needs hosting the NAS can reach, since the repo is private, and the feed format isn't documented. Matt is happy choosing a file.

## Facts found

From Synology's developer guide, and [Homebridge's package](https://github.com/homebridge/homebridge-syno-spk), which works this way on DSM 7.2:

- An `.spk` is an archive of `INFO`, `package.tgz`, `scripts/`, `conf/` and two icons (64 and 256 pixels).
- `install_dep_packages="Node.js_v22"` makes Node.js a requirement. Node is then at `/var/packages/Node.js_v22/target/usr/local/bin/node`.
- `conf/privilege` with `run-as: package` is needed; DSM 7 packages can't simply run as root.
- `conf/resource`: `data-share` creates the shared folder and never deletes it, reached through `/var/packages/<package>/shares/<share>`; `systemd-user-unit` runs the service; `port-config` names the port for the firewall.
- An update replaces the program's own folder, so nothing may be saved there.

## Calls made while writing this

- **Version:** the build's date and time in UTC, such as `2026.12.28-1530`. DSM wants a higher number each time, and this needs no remembering.
- **Data folder:** a `DATA_DIR` setting, which defaults to `data` as now. The package points it at the shared folder.
- **Log:** `dashboard.log` in the shared folder, started afresh each run, because mistakes in `tiles.json` are reported there.
- **Time zone:** Europe/London, as in Docker.
- **The archive** is written by a small script in the repo, not `tar`, which adds stray files on a Mac. No new dependencies.

## Proven on the NAS

Matt tried it on DSM 7.4.1 on 28 December 2026. It installed, opened from Package Center and a phone, read the files copied from Docker (presets, tiles, TV pairing) and saved a preset. An update over the top kept everything, and it came back by itself after a NAS restart. Uninstalling hasn't been tried.

Node.js 22 stops getting security fixes in April 2027, so the package should move to 26, which this NAS also offers.
