# Presets by genre on Live TV: design

**Status:** approved by Matt 2026-12-29

**Why:** Live TV should sound right without touching anything. It has one remembered preset whatever is on, but a film and the news want different ones.

## What it does

- While Live TV is on, **films, and dramas of 45 minutes or more**, use **Movies**. Everything else uses **TV shows**.
- A preset picked by hand is remembered for whichever of the two is on, as it is for each app. Both start afresh, whatever was remembered for Live TV before.
- It switches when the next programme starts, or a few seconds after changing channel. Flicking through channels doesn't set it off.
- The sound stays as it is for anything under 15 minutes, with no genre, or when Freeview can't be reached. A bulletin in the middle of a film counts as part of the film.
- Nothing new on the page. **Presets follow the TV** turns it on and off.
- Left out: sport using the Sport preset, and genres shown in the guide.

## Approaches

For where the genre comes from, only one is sensible: the Freeview listings the guide already downloads. The TV's own guide was found empty when the guide was designed.

For what a pick by hand means:

1. **Remembered for that kind of programme (chosen).** Works like the apps do now.
2. **Lasts until the programme ends.** Nothing to undo later, but the same pick has to be made for every film.

## Facts found

Two days of listings for one region, 29 and 30 December 2026, main channels:

- Each programme has a `genre` such as `urn:fvc:metadata:cs:ContentSubjectCS:2014-07:1`. The last part is 1 film, 2 news and factual, 3 entertainment, 4 sport, 5 children's, 6 and 7 factual and lifestyle, 8 drama. A few are finer, such as `3.1`. 0 means unknown.
- About 96% of programmes of 15 minutes or more have one. The gaps are mostly shopping, and films on Legend.
- Soaps and sitcoms are 8 too, and nearly all run 40 minutes or less. Longer dramas start at 50.
- ITV2, ITV4 and the Great! channels split films around bulletins of 5 to 10 minutes.
- Sky Mix labels its films 3, but starts their titles with `FILM:`.

Read from the real TV on 29 December 2026, with Matt's go-ahead and without changing anything:

- ITV1 had the same start and end times as Freeview, and was recognised as a film.
- The TV cuts long titles short: "Harry Potter and the Order of...". So a shortened title matches one that starts the same way.
- Only ITV1 was checked. Other channels may name programmes differently.

## Calls made while designing

- A title starting `FILM:` counts as a film.
- The TV says which programme is on, and the listings say what kind it is. They are matched by title and nearest start, then by start alone, as broadcasters run late. If the TV doesn't name the programme, the listings go by the clock.
- Listings are now fetched while Live TV is on, as well as while the guide is open, still at most every three hours.
- If a preset is picked before it is known what's on, it is kept, and remembered once that is known. That includes Freeview being out of reach and coming back.
- If Movies or TV shows has been deleted, the sound stays as it is.
