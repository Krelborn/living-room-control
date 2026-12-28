# Living room sound

A dashboard for the living room Arc Ultra, Sub 4 and LG TV. It talks to them directly over your home network, with no accounts. Only the [TV guide](#tv-guide) uses the internet, to fetch its listings. It needs Node 20 or newer.

Run `npm install` once, then:

| Command | What it does |
| --- | --- |
| `npm start` | Runs the dashboard at http://localhost:8420, for this computer only |
| `npm run demo` | Runs against a simulated speaker and TV at http://localhost:8421 |
| `npm run build` | Makes two versions for a NAS in `dist`: a package for Package Center, and a folder for Docker |
| `npm test` | Runs the tests (they never touch the real speakers or TV) |

To keep it running all the time, and to use it from your phone, see [Running the dashboard on a Synology NAS](docs/nas.md). While it runs there, use `npm run demo` rather than `npm start` to work on it: two real copies would both switch presets.

## On a phone

The page has four tabs, **TV**, **Remote**, **Sound** and **Guide**, with the volume above them on each. A computer or Chromebook shows it all on one page.

- Sliders move by as much as your finger does, from anywhere along them. Tapping one does nothing, so a stray touch can't make it loud.
- Hold **−** or **+** to keep changing the volume.
- To put it on the home screen, see [Add it to your phone](docs/nas.md#add-it-to-your-phone).

## Presets

- The first run saves the sound you already had as **My settings**.
- Presets set bass, treble, loudness, sub, height, speech enhancement and night sound. They never change volume or mute.
- They are stored in `data/presets.json`. Delete that file to start again; the next run captures the current sound as **My settings**.

## TV

Press **Connect TV** and accept the request on the TV with the remote. This works with LG webOS TVs.

- The main tiles and their order are set in `data/tiles.json` (see [Choosing the main tiles](#choosing-the-main-tiles)). Everything else is under **More apps**. Logos and colours come from the TV itself.
- While Live TV is on, the page shows the channel and programme. Both come from the TV itself, so nothing is looked up online.
- The preset you pick while watching an app or input is remembered for it, and comes back about two seconds after you return to it.
- The sound is left alone on the home screen, on anything with no remembered preset, and while the speaker is playing something other than the TV.
- Moving a sound control or picking a preset just after switching stops the restore. Unsaved changes are not remembered.
- Presets only follow the TV while the dashboard is running. A computer that is asleep can't switch them.
- The TV can't see inside a streaming box or console: everything on it shares one HDMI input.
- To turn the TV on from the dashboard, the TV must allow being turned on over Wi-Fi in its own settings.

`data/tv.json` holds the pairing key, and `data/sources.json` what is remembered. Neither is in git. The TV signs its own security certificate, so the connection is encrypted but the TV's identity isn't checked.

### Remote

**Remote** moves around inside the TV's apps: arrows, OK, Back and Home. Hold an arrow to keep going. In many apps OK also pauses and resumes; **Play** and **Pause** are at the top of the TV page.

- On a phone it's a tab. On a computer it's a small panel that stays open while you use the rest of the page. Click the panel and the arrow keys, Enter (OK) and Backspace (Back) work too. Escape closes it.
- A TV connected before the remote was added needs to accept one more request. Press **Allow remote**, then accept it on the TV. Until then, and if it's declined, everything else carries on as before.
- It can't type, so searching means using the app's own on-screen keyboard. It may not control a console or streaming box.

### TV guide

**TV guide** shows what's on Freeview now, tonight and tomorrow. Tap a channel to switch to it, or a programme for its details. The channel the TV is on is highlighted.

- The channels come from the TV. Only its Freeview channels that have listings are shown, not satellite or radio.
- The listings come from Freeview's website, because the TV's own are too patchy. They are fetched only while the guide is open, at most every three hours, and the last ones are kept in `data/guide.json`. Freeview is told only the region and which programme's details to show.
- The region is worked out from the TV's BBC One and ITV1. Northern Ireland and some English regions aren't recognised yet; there, the guide shows only the channels.
- Freeview doesn't document these listings, so they could stop working. The guide then shows the last ones it saved, and changing channel still works.
- A TV connected before the guide was added may need connecting again, so it can share its channels.

### Choosing the main tiles

The first run creates `data/tiles.json`, a list of names in the order they appear:

```json
["Live TV", "Netflix", "YouTube", "Switch 2"]
```

Edit it, then restart the dashboard. Use the names shown on the page; capitals don't matter. The TV's own id for an app, such as `youtube.leanback.v4`, works too. Names the TV doesn't have are skipped. If the file has a mistake in it, the log says so and the usual tiles are shown until it is fixed. Delete the file to go back to the usual tiles.

## Settings

- `SONOS_ROOM="Living Room"`: which room to control. The controls assume an Arc Ultra with a sub.
- `PORT=8420`: which port to use.
- `DATA_DIR=data`: the folder for presets, tiles and the TV pairing.

## Layout

- `server.mjs`: start-up and options
- `lib/sonos.mjs`: finding the speaker, reading and changing its settings
- `lib/presets.mjs`: the built-in presets and saved ones
- `lib/tv.mjs`: finding, pairing with and controlling the TV
- `lib/tiles.mjs`, `lib/art.mjs`: choosing and ordering the TV tiles, and fetching their artwork
- `lib/live.mjs`: tidying up channel and programme details
- `lib/guide.mjs`: fetching, saving and matching the TV guide's listings
- `lib/follow.mjs`: remembering a preset for each app or input
- `lib/ssdp.mjs`, `lib/store.mjs`, `lib/data.mjs`: searching the network, saving files, and where they are kept
- `spk/`: what DSM needs to run it as a package on a NAS
- `Dockerfile`, `docker-compose.yml`: running it in Docker on a NAS
- `scripts/build.mjs`, `scripts/spk.mjs`, `scripts/tar.mjs`: making the package and the Docker folder
- `lib/app.mjs`: the web server
- `public/index.html`: the page
- `public/icon.png`, `public/manifest.webmanifest`: its icon and name on a phone's home screen

Neither Sonos nor LG documents this kind of local control, so a future update to either could change it.
