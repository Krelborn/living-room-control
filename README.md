# Living room sound

A dashboard for the living room Arc Ultra and Sub 4. It talks to the speakers directly over your home network: no Sonos account, no cloud, nothing to install beyond Node 20 or newer.

| Command | What it does |
| --- | --- |
| `npm start` | Runs the dashboard at http://localhost:8420, for this computer only |
| `npm run lan` | The same, and prints an address your phone can open on the same Wi-Fi |
| `npm run demo` | Runs against a simulated speaker at http://localhost:8421 |
| `npm test` | Runs the tests (they never touch the real speakers) |

With `npm run lan`, anyone on your Wi-Fi can open the dashboard. There is no password, as with the Sonos app.

## Presets

- The first run saves the sound you already had as **My settings**.
- Presets set bass, treble, loudness, sub, height, speech enhancement and night sound. They never change volume or mute.
- They are stored in `data/presets.json`. Delete that file to start again; the next run captures the current sound as **My settings**.

## Settings

- `SONOS_ROOM="Living Room"`: which room to control. The controls assume an Arc Ultra with a sub.
- `PORT=8420`: which port to use.

## Layout

- `server.mjs`: start-up and options
- `lib/sonos.mjs`: finding the speaker, reading and changing its settings
- `lib/presets.mjs`: the built-in presets and saved ones
- `lib/app.mjs`: the web server
- `public/index.html`: the page

Sonos doesn't document this local control protocol, so a future speaker update could change it.
