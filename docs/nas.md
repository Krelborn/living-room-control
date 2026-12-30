# Running the dashboard on a Synology NAS

The NAS is always on, so presets keep following the TV and your phone can always open the dashboard.

There are two ways to run it. **The package** installs and updates from one file in Package Center, and is the easier one. **[Docker](#use-docker-instead)** runs the same dashboard in Container Manager. Run only one at a time: they use the same port, and both would switch presets.

## Install the package

It needs DSM 7.2 or newer.

1. On the NAS, install **Node.js v22** from Package Center.
2. On your computer, run `npm install` once, then `npm run build`. It makes a file in `dist` called `living-room-control-<version>.spk`.
3. Stop any other copy of the dashboard, on your computer or in Docker.
4. In Package Center, click **Manual Install** and choose the `.spk` file. DSM warns that it comes from a third party.
5. Click **Open**, or go to `http://<the NAS's name>.local:8420`. The NAS's IP address works too.
6. Press **Connect TV** and accept the request with the remote.

The TV guide, presets for films on Live TV, and the radio stations' logos need the NAS to have internet access.

### Bring your presets with you

Your presets, tiles and TV pairing can come from Docker or from your computer.

1. In Package Center, stop **Living Room Control**.
2. Copy only the `.json` files from the old `data` folder into the NAS's `living-room-control` shared folder, using File Station or Finder. Replace any that are there.
3. Run the package again.

If you can't open the shared folder, give your account access in Control Panel, Shared Folder, Edit, Permissions.

## Add it to your phone

Open the dashboard on the phone, while it's on your home Wi-Fi.

- **iPhone (Safari):** tap Share, then **Add to Home Screen**. It opens full screen, like an app.
- **Android (Chrome):** open the menu, then **Add to Home screen**. It opens in Chrome, because Android only installs sites that have a secure (https) address.

## Update the package

1. On your computer, run `npm run build`.
2. In Package Center, click **Manual Install** and choose the new `.spk` file. There's no need to stop or uninstall anything first.

The version is the date and time it was built, in UTC. Your presets and TV pairing are kept.

## Choose the main tiles

1. Open `tiles.json` on the NAS. It appears the first time the dashboard runs, in the `living-room-control` shared folder, or in `docker/living-room-control/data` with Docker.
2. Put the names in the order you want, as shown on the dashboard. Anything left out goes under **More apps**.
3. Stop and run the package again, or restart the project in Container Manager. Updates leave this file alone.

If the NAS won't let you save the file, edit a copy on your computer, then copy it back and choose **Replace**.

## If something isn't right

- **The page doesn't open:** if the NAS's firewall is on, allow port 8420 from your home network (Control Panel, Security, Firewall).
- **It takes about five seconds to open by name:** the computer is waiting for an IPv6 address that the NAS doesn't have. Use the NAS's IP address instead, and reserve that address for the NAS in your router so it doesn't change.
- **"Unrecognised address":** use the NAS's own name or IP address. Other names are refused on purpose.
- **The package won't install or start:** make sure the Docker project is stopped, because both use port 8420.
- **Anything else:** look at the log. For the package it's `dashboard.log` in the shared folder, which starts afresh each time you run it. For Docker, open the project's container in Container Manager.

## Good to know

- Anyone on your Wi-Fi can use the dashboard, and there is no password. Don't forward port 8420 on your router or publish it through the NAS's remote access.
- The `living-room-control` shared folder (`data` with Docker) is the only one worth backing up. It includes the TV's pairing key, so keep it private.
- Uninstalling the package leaves the shared folder behind. Delete it yourself if you don't want it.

## Use Docker instead

This uses Container Manager, from Package Center.

### Set it up

1. On the NAS, install **Container Manager** from Package Center if it isn't there. It creates a shared folder called `docker`.
2. On your computer, run `npm run build`. Copy the `living-room-control` folder it makes in `dist` into the NAS's `docker` folder.
3. Inside that folder on the NAS, add a folder called `data`. Copy yours to keep your presets and the TV pairing, or make an empty one to start fresh. The project won't start without it.
4. Stop any other copy of the dashboard, on your computer or in Package Center.
5. In Container Manager, open **Project** and click **Create**.
   - **Name:** `living-room-dashboard`
   - **Path:** the `docker/living-room-control` folder
   - **Source:** use the `docker-compose.yml` that is already there
   - Leave the web portal off, then finish and let it start. The first build downloads Node and takes a few minutes.
6. Open `http://<the NAS's name>.local:8420`, or use the NAS's IP address.

If the TV shows a request, accept it with the remote.

If it says a folder doesn't exist, make the `data` folder inside `living-room-control`.

### Update it

1. On your computer, run `npm run build`.
2. Open `dist/living-room-control`, select everything **inside** it, and copy that into `docker/living-room-control` on the NAS. Choose **Replace** when asked.
3. In Container Manager, select the project, stop it, choose **Build**, and start it again.

Copy what's inside the folder, not the folder itself. Replacing the whole folder would delete `data`, and your presets with it.
