<div align="center">

<img src="public/icon.png" alt="" width="88">

# Living Room Control

**One page for the TV, the soundbar and what's on tonight.**

A home-made web app that runs my living room: an LG TV, a Sonos Arc Ultra and a Sub 4.<br>
It talks to them directly over the home network, with no accounts and no cloud.

<img src="docs/images/desktop.png" alt="The dashboard on a computer: a drawing of the living room with BBC One on the TV, then the volume, what's on now, app tiles and audio presets" width="820">

</div>

## Why

The TV has one remote, the soundbar has its own app, and neither knows that a film should sound different from the news. This puts everything on one page, and remembers how each app should sound.

It's built for exactly one living room, and I'm sharing it as it is. If you have similar kit it may well work for you. If not, you can still [try the demo](#try-it-without-the-kit).

## What it does

- **Sound that follows the TV.** Pick **Movies** while you're in Netflix and it comes back the next time you open Netflix. Every app and input can have its own preset. On live TV, films and long dramas get **Movies** and the rest gets **TV shows**.
- **Presets for how you listen.** Movies, TV shows, Music, Sport, Gaming and Late night, plus your own. They never touch the volume, so nothing gets suddenly loud.
- **All the Sonos sound controls.** Bass, treble, sub, height, speech enhancement and night sound.
- **Apps and inputs in one tap.** Netflix, the PlayStation or live TV, with logos from the TV itself.
- **Radio without the TV.** Live stations from your Sonos favourites sit beside the TV's apps, and play with the TV off.
- **A Freeview guide.** See what's on now, tonight and tomorrow, and tap a channel to switch to it.
- **A remote that's never down the sofa.** Arrows, OK, Back and Home, from your phone or your keyboard.
- **Messages on the TV.** Tell the sofa that dinner's ready, or have a script say the washing's done.
- **A picture of the room.** The TV in the drawing shows what the real one is on. There's a light and a dark theme, too.

## On your phone

Add it to your home screen, and everything is a thumb's reach away.

<p align="center">
  <img src="docs/images/phone-tv.png" alt="The TV tab: what's on now, and tiles for apps and inputs" width="24%">
  <img src="docs/images/phone-remote.png" alt="The Remote tab: arrows, OK, Back and Home" width="24%">
  <img src="docs/images/phone-sound.png" alt="The Sound tab: audio presets, bass and treble" width="24%">
  <img src="docs/images/phone-guide.png" alt="The Guide tab: Freeview channels and programmes" width="24%">
</p>

<p align="center"><sub>All screenshots are from the demo, so the guide's programmes are made up and the logos are missing.</sub></p>

## Get started

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/Krelborn/living-room-control.git
cd living-room-control
npm install
```

### Try it without the kit

```bash
npm run demo
```

Open http://localhost:8421 and press **Connect TV**. The speaker and TV are simulated, and the TV accepts by itself after a few seconds.

### Use it with your own

| | What it's made for |
| --- | --- |
| **Speaker** | A Sonos Arc Ultra with a Sub. Other Sonos soundbars are untested. |
| **TV** | An LG TV with webOS. Mine is a G1. |
| **TV guide** | Freeview, so UK only. Presets for films on live TV need it too. Everything else works without it. |

1. Run this on a computer on the same network. If your Sonos room isn't called "Living Room", put its name in:

   ```bash
   SONOS_ROOM="Living Room" npm start
   ```

2. Open http://localhost:8420. The sound you have now is saved as **My settings**, so you can always go back to it.
3. Press **Connect TV**, then accept the request on the TV with its remote.

That only opens on the same computer. To open it from your phone as well, start it with `npm start -- --lan` and use the address it prints.

### Keep it running

Presets only follow the TV while the app is running, so it's best on something that's always on. Mine runs on a Synology NAS, as a package or in Docker: see [Running the dashboard on a Synology NAS](docs/nas.md).

> [!IMPORTANT]
> There's no password: anyone on your Wi-Fi can use it once it's open to other devices. Keep it on your home network, and don't forward its port on your router.

## Find out more

- [Using the dashboard](docs/using.md): how everything behaves, choosing your tiles, and settings
- [Running it on a Synology NAS](docs/nas.md): installing, updating, and adding it to your phone
- [Working on the dashboard](docs/development.md): the code, the tests and the demo

## Good to know

- It uses the internet for two things: listings from Freeview's website, and radio stations' logos. The Sonos fetches the radio itself.
- Sonos, LG and Freeview don't document the ways this talks to them, so an update to any of them could break something.
- This is a personal project, not connected with or endorsed by Sonos, LG or Freeview.

## Licence

[MIT](LICENSE)
