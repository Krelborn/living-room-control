# Using the dashboard

How everything behaves, and what you can change. For an overview and how to start, see the [README](../README.md).

## On a phone

The page has four tabs, **TV**, **Remote**, **Sound** and **Guide**, with the volume above them on each. A computer or Chromebook shows it all on one page.

- Sliders move by as much as your finger does, from anywhere along them. Tapping one does nothing, so a stray touch can't make it loud.
- Hold **−** or **+** to keep changing the volume.
- To put it on the home screen, see [Add it to your phone](nas.md#add-it-to-your-phone).

## Presets

- The first run saves the sound you already had as **My settings**.
- Presets set bass, treble, loudness, sub, height, speech enhancement and night sound. They never change volume or mute.
- They are stored in `data/presets.json`. Delete that file to start again; the next run captures the current sound as **My settings**.

## Radio

Live stations saved in your Sonos favourites sit beside **Live TV**. Tap one and it plays on the speaker, whether the TV is on or off. To add one, save it as a favourite in the Sonos app; it appears here within a minute or so.

- Only live stations are shown, not catch-up shows, playlists or folders such as "Listen Live".
- With the TV on, its picture stays and the radio replaces its sound. Pick any TV tile or a channel in the guide to get the sound back, including what is already on. **Stop** does the same; with the TV off, it leaves silence. Changing app with a remote, the TV's own or the one here, leaves the radio playing.
- Turning the TV on takes over from the radio, as long as TV Autoplay is on for the room in the Sonos app.
- Radio uses the **Music** preset until you pick another while it's playing. That one is then remembered for every station. When the TV's sound comes back, it is as it was before the radio, or as the app now on is remembered. With **Presets follow the TV** off, the sound stays as it is.
- If the room is grouped under another one, it leaves the group to play the station.
- The TV doesn't need to be connected to the dashboard. Station logos come from the stations' own websites.

## TV

Press **Connect TV** and accept the request on the TV with the remote. This works with LG webOS TVs.

- The main tiles and their order are set in `data/tiles.json` (see [Choosing the main tiles](#choosing-the-main-tiles)). Everything else is under **More apps**. Logos and colours come from the TV itself.
- While Live TV is on, the page shows the channel and programme. Both come from the TV itself.
- The preset you pick while watching an app or input is remembered for it, and comes back about two seconds after you return to it. To change it, pick another.
- Live TV has two remembered presets instead of one. Films, and dramas of 45 minutes or more, start with **Movies**. Everything else, soaps and sitcoms included, starts with **TV shows**. Pick another while one is on and it's remembered for that kind.
- On Live TV the sound changes when the next programme starts, or a few seconds after you change channel. It stays as it is for anything under 15 minutes, such as a bulletin in the middle of a film, and when the genre isn't known. Genres come from the same Freeview listings as the guide, so satellite channels don't have them.
- The sound is left alone on the home screen, on anything with no remembered preset, and while the speaker is playing something other than the TV. When the TV's sound comes back, so does its preset, within a few seconds.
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

### Messages

**Message** shows a short message on the TV, such as "Dinner's ready". It pops up over whatever is on and goes away by itself after a few seconds.

- A TV connected before messages were added needs to accept one more request. Press **Allow messages**, then accept it on the TV. Until then, and if it's declined, everything else carries on as before.
- A message can be up to 80 characters. If the TV is off you're told so, and the message isn't kept for later.
- Anything on your home network that can make a web request can send one too, such as a script or a home automation system. Use the address you open the dashboard at:

```bash
curl -H "Content-Type: application/json" -d '{"text": "Washing finished"}' http://localhost:8420/api/tv/message
```

If the message can't be shown, the reply says why.

### TV guide

**TV guide** shows what's on Freeview now, tonight and tomorrow. Tap a channel to switch to it, or a programme for its details. The channel the TV is on is highlighted.

- The channels come from the TV. Only its Freeview channels that have listings are shown, not satellite or radio.
- The listings come from Freeview's website, because the TV's own are too patchy. They are fetched only while the guide is open or Live TV is on, at most every three hours, and the last ones are kept in `data/guide.json`. Freeview is told only the region and which programme's details to show.
- The region is worked out from the TV's BBC One and ITV1. Northern Ireland and some English regions aren't recognised yet; there, the guide shows only the channels.
- Freeview doesn't document these listings, so they could stop working. The guide then shows the last ones it saved, changing channel still works, and presets stop following what's on Live TV.
- A TV connected before the guide was added may need connecting again, so it can share its channels.

### Choosing the main tiles

The first run creates `data/tiles.json`, a list of names in the order they appear:

```json
["Live TV", "Netflix", "YouTube", "Switch 2"]
```

Edit it, then restart the dashboard. Use the names shown on the page; capitals don't matter. The TV's own id for an app, such as `youtube.leanback.v4`, works too. Radio stations can be listed too; any that aren't go straight after Live TV. Names the TV doesn't have are skipped. If the file has a mistake in it, the log says so and the usual tiles are shown until it is fixed. Delete the file to go back to the usual tiles.

## Settings

- `SONOS_ROOM="Living Room"`: which room to control. The controls assume an Arc Ultra with a sub.
- `PORT=8420`: which port to use.
- `DATA_DIR=data`: the folder for presets, tiles and the TV pairing.
