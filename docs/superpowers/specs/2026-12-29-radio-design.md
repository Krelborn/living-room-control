# Radio: design

**Status:** approved 2026-12-29, then changed the same day to put stations in with the TV apps

## Why

BBC Radio 2 is usually played in the living room through BBC Sounds on the TV, so the TV has to be on. The Sonos can play it by itself. It should take one tap, from a phone, with the TV off.

## What it does

It's one system with one volume, so radio isn't a separate part of the page.

- **Station tiles:** in with the TV apps, one for each live station saved in Sonos Favourites, with its logo. Stations are added in the Sonos app. They come straight after Live TV, which is the top row on a phone, and `data/tiles.json` can put them elsewhere by name.
- **Tap to play:** the station plays in the living room. The TV is left alone: if it's off it stays off, and if it's on the picture stays and the radio replaces its sound. With the TV off its apps are dimmed, as now, but stations aren't.
- **What's playing:** one tile is highlighted, for what you're hearing. While that's a station, its name is also in the picture of the room and the heading, and a Stop button takes the place of Play and Pause.
- **Back to the TV:** turning the TV on, or picking any TV app or channel, brings its sound back. That includes the one already on screen. Stop does it too if the TV is on; if it's off, Stop leaves silence.
- **Preset:** radio uses the Music preset, until another is picked while it plays. That one is then remembered, as for each app. The volume never changes by itself.

### Less text on the page

Asked for after seeing the mockup:

- The line under the tiles ("Live TV brings back TV shows.") goes, and so does its Forget button, which means nothing without it. Picking another preset replaces the remembered one, and the switch turns remembering off.
- The line under the presets ("Using TV shows. Presets never change the volume.") goes. The buttons beside it stay on the right.
- The note under Night sound is only "Night sound softens loud moments and lifts quiet ones."
- The heading above the volume names what's on, such as "BBC One", "Radio 2" or "TV off", on a computer as it already does on a phone. The programme below then gives only its times, not the channel again.

## Not included

- Catch-up shows, podcasts, playlists, and browsing or searching BBC Sounds.
- Favourites that are folders, such as "Listen Live".
- Other rooms, and the name of the programme on air.

## Approaches

1. **Live stations from Sonos Favourites (chosen).** Already set up, works for any station, and nothing to maintain here. Adding one means using the Sonos app.
2. **A list of BBC stations built into the dashboard.** Nothing to save first, but it breaks whenever the BBC or Sonos changes an address.
3. **Browsing BBC Sounds.** Everything the app has, but it needs the account's sign-in and is a far bigger job.

For the page, a separate Radio row above the apps was approved first. Matt chose one set of tiles instead, which also removes the need for a "TV sound" button.

## What the real speakers say

Read on 2026-12-29, without playing anything:

- Favourites come from `Browse` on `FV:2`, and are the same from every room. "Radio 2" is `instantPlay` with class `audioBroadcast`; "Listen Live" is a `shortcut` with no address.
- Each favourite carries the address and the details that `SetAVTransportURI` needs.
- Once playing, the address is different: `x-sonosapi-stream:stations~playable…?flags=100` becomes `x-sonosapi-hls:stations%7eplayable…?flags=8488`. Stations have to be matched on the decoded middle part and the `sid`.
- TV Autoplay is on for the living room, which should bring the TV's sound back when the TV is turned on.

Tried on 2026-12-29, with Matt's go-ahead:

- Radio 2 plays within about 1.5 seconds, at the same volume, with the TV on or off. With the TV off, it stays off.
- Setting the address back to the TV's own brings its sound back without `Play`. The sound itself takes about five seconds.
- After Stop, the station stays loaded.
- The speaker accepts a station it can't play, then stops within about 0.2 seconds without saying why. A good one goes from starting to playing in about half a second. So the dashboard waits to see which, and if the station stopped it says so and gives the sound back to the TV.
- Turning the TV on takes over from the radio, playing or stopped, by the time the TV can be controlled again (about 25 seconds).
- The finished dashboard was tried there too, with the TV on and off. The radio carries on when the TV is turned off. When the TV comes on, it takes over after about 10 seconds and has its own sound back within a second of that, with no page open.
- While a station plays, the speaker does report the programme on air. It isn't used here, but could be.

## Calls made while designing

- All radio shares one preset, rather than one per station.
- If the preset radio would use has been deleted, it goes back to Music. If Music has been deleted too, the sound stays as it is.
- "Presets follow the TV" covers radio too: with it off, radio leaves the sound alone.
- When the TV's sound comes back, so does the preset remembered for what is on.
- Where nothing is remembered, such as the home screen, the TV gets back the sound it had before the radio, unsaved changes included. Found in review: radio choosing Music by itself would otherwise leave the TV on it. The sound is kept in `sources.json`, and the speaker is looked at every five seconds while it is waiting, so this works with no page open.
- A sound chosen by hand once the radio has stopped is kept instead.
- Tapping a station that is already playing does nothing, and a station tapped while a channel is still opening is not cut off by it.
- Only radio gives way when a TV app is picked. Other music started from the Sonos app is left playing, as now.
- If the living room is grouped under another room, it leaves the group to play the station. If other rooms are grouped under it, they play it too.
- Station logos sit on a white tile with a margin, as they are square or round and often see-through.
- Logos come from the station's own website, fetched by the dashboard over HTTPS so the page still only talks to the dashboard. The guide is no longer the only thing that uses the internet, so the README changes.
- Favourites are looked up at most once a minute. If that fails, the last ones stay and everything else carries on.
- With no stations saved, nothing is added to the page. The instructions say how to add one.
- Live TV's programme details are hidden while radio plays, as they aren't what you're hearing.
- Stations also show before a TV is connected, and are dimmed while the speaker is missing.
- The phone's tab stays "TV".
