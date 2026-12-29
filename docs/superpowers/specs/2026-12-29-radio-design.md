# Radio: design

**Status:** approved 2026-12-29

## Why

BBC Radio 2 is usually played in the living room through BBC Sounds on the TV, so the TV has to be on. The Sonos can play it by itself. It should take one tap, from a phone, with the TV off.

## What it does

- **Radio row:** above the TV apps, visible on a phone without scrolling. One tile per live station saved in Sonos Favourites, with its logo. Stations are added in the Sonos app.
- **Tap to play:** the station plays in the living room. The TV is left alone: if it's off it stays off, and if it's on the picture stays and the radio replaces its sound.
- **What's playing:** the picture of the room shows the station's name instead of "Music", its tile is highlighted, and there is a Stop button.
- **Back to the TV:** turning the TV on, or picking a TV app or channel on the dashboard, brings its sound back. If the TV was on all along, a **TV sound** button does it.
- **Preset:** radio remembers a preset, as each app does. Until one is picked, the sound stays as it is. The volume never changes by itself.

## Not included

- Catch-up shows, podcasts, playlists, and browsing or searching BBC Sounds.
- Favourites that are folders, such as "Listen Live".
- Other rooms, and the name of the programme on air.

## Approaches

1. **Live stations from Sonos Favourites (chosen).** Already set up, works for any station, and nothing to maintain here. Adding one means using the Sonos app.
2. **A list of BBC stations built into the dashboard.** Nothing to save first, but it breaks whenever the BBC or Sonos changes an address.
3. **Browsing BBC Sounds.** Everything the app has, but it needs the account's sign-in and is a far bigger job.

## What the real speakers say

Read on 2026-12-29, without playing anything:

- Favourites come from `Browse` on `FV:2`, and are the same from every room. "Radio 2" is `instantPlay` with class `audioBroadcast`; "Listen Live" is a `shortcut` with no address.
- Each favourite carries the address and the details that `SetAVTransportURI` needs.
- Once playing, the address is different: `x-sonosapi-stream:stations~playable…?flags=100` becomes `x-sonosapi-hls:stations%7eplayable…?flags=8488`. Stations have to be matched on the decoded middle part and the `sid`.
- TV Autoplay is on for the living room, which should bring the TV's sound back when the TV is turned on.

**Still to check, before building:** that a favourite plays when sent this way, that Stop and returning to the TV work, and that turning the TV on takes over from the radio. This makes a noise in the living room, so ask first.

## Calls made while designing

- All radio shares one preset, rather than one per station.
- "Presets follow the TV" covers radio too: with it off, radio leaves the sound alone.
- When the TV's sound comes back, so does the preset remembered for what is on.
- Only radio gives way when a TV app is picked. Other music started from the Sonos app is left playing, as now.
- If the living room is grouped under another room, it leaves the group to play the station. If other rooms are grouped under it, they play it too.
- Logos come from the station's own website, fetched by the dashboard over HTTPS so the page still only talks to the dashboard. The guide is no longer the only thing that uses the internet, so the README changes.
- Favourites are looked up at most once a minute. If that fails, the last ones stay and everything else carries on.
- With no stations saved, the row says how to add one.
