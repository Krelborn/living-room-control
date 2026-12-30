# Working on the dashboard

It's plain JavaScript with no build step and one dependency, `ws`. The page is a single HTML file.

| Command | What it does |
| --- | --- |
| `npm run demo` | Runs against a simulated speaker and TV at http://localhost:8421 |
| `npm test` | Runs the tests (they never touch the real speakers or TV) |
| `npm start` | Runs against the real ones at http://localhost:8420, for this computer only |
| `npm run build` | Makes two versions for a NAS in `dist`: a package for Package Center, and a folder for Docker |

If a copy is already running on a NAS, use `npm run demo` rather than `npm start`: two real copies would both switch presets.

## Layout

- `server.mjs`: start-up and options
- `lib/sonos.mjs`: finding the speaker, reading and changing its settings, and what it plays
- `lib/radio.mjs`: live stations from the Sonos favourites
- `lib/presets.mjs`: the built-in presets and saved ones
- `lib/tv.mjs`: finding, pairing with and controlling the TV
- `lib/tiles.mjs`, `lib/art.mjs`: choosing and ordering the TV tiles, and fetching their artwork
- `lib/live.mjs`: tidying up channel and programme details
- `lib/guide.mjs`: fetching, saving and matching the TV guide's listings, and telling films from everything else
- `lib/follow.mjs`: remembering a preset for each app or input, for films and everything else on Live TV, and for radio
- `lib/ssdp.mjs`, `lib/store.mjs`, `lib/data.mjs`: searching the network, saving files, and where they are kept
- `spk/`: what DSM needs to run it as a package on a NAS
- `Dockerfile`, `docker-compose.yml`: running it in Docker on a NAS
- `scripts/build.mjs`, `scripts/spk.mjs`, `scripts/tar.mjs`: making the package and the Docker folder
- `lib/app.mjs`: the web server
- `public/index.html`: the page
- `public/icon.png`, `public/manifest.webmanifest`: its icon and name on a phone's home screen
- `test/demo.mjs`, `test/fake-*.mjs`: the demo, and the simulated speaker, TV and listings it shares with the tests

The designs and plans behind the bigger features are in [docs/superpowers](superpowers).
