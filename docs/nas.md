# Running the dashboard on a Synology NAS

The NAS is always on, so presets keep following the TV and your phone can always open the dashboard. This uses Container Manager, from the NAS's Package Center.

## Set it up

1. On the NAS, install **Container Manager** from Package Center if it isn't there. It creates a shared folder called `docker`.
2. On your computer, run `npm run build`. Copy the `living-room-control` folder it makes in `dist` into the NAS's `docker` folder.
3. Inside that folder on the NAS, add a folder called `data`. Copy yours to keep your presets and the TV pairing, or make an empty one to start fresh. The project won't start without it.
4. Stop the dashboard on your computer. Two running at once would both switch presets.
5. In Container Manager, open **Project** and click **Create**.
   - **Name:** `living-room-dashboard`
   - **Path:** the `docker/living-room-control` folder
   - **Source:** use the `docker-compose.yml` that is already there
   - Leave the web portal off, then finish and let it start. The first build downloads Node and takes a few minutes.
6. Open `http://<the NAS's name>.local:8420`, or use the NAS's IP address.

If the TV shows a request, accept it with the remote.

The TV guide needs the NAS to have internet access.

## If something isn't right

- **The page doesn't open:** if the NAS's firewall is on, allow port 8420 from your home network (Control Panel, Security, Firewall).
- **It takes about five seconds to open by name:** the computer is waiting for an IPv6 address that the NAS doesn't have. Use the NAS's IP address instead, and reserve that address for the NAS in your router so it doesn't change.
- **"Unrecognised address":** use the NAS's own name or IP address. Other names are refused on purpose.
- **It says a folder doesn't exist:** make the `data` folder inside `living-room-control`.
- **Anything else:** in Container Manager, open the project's container and look at its log.

## Update it

1. On your computer, run `npm run build`.
2. Open `dist/living-room-control`, select everything **inside** it, and copy that into `docker/living-room-control` on the NAS. Choose **Replace** when asked.
3. In Container Manager, select the project, stop it, choose **Build**, and start it again.

Copy what's inside the folder, not the folder itself. Replacing the whole folder would delete `data`, and your presets with it.

## Choose the main tiles

1. Open `docker/living-room-control/data/tiles.json` on the NAS. It appears the first time the dashboard runs.
2. Put the names in the order you want, as shown on the dashboard. Anything left out goes under **More apps**.
3. In Container Manager, restart the project. It doesn't need building again, and updates leave this file alone.

If the NAS won't let you save the file, edit a copy on your computer, then copy it into `data` and choose **Replace**.

## Good to know

- Anyone on your Wi-Fi can use the dashboard, and there is no password. Don't forward port 8420 on your router or publish it through the NAS's remote access.
- `data` is the only folder worth backing up. It includes the TV's pairing key, so keep it private.
