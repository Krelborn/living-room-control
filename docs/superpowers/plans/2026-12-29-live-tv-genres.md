# Presets by Genre on Live TV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** films and long dramas on Live TV use Movies, everything else uses TV shows, and picks by hand are remembered for each.

**Architecture:** `lib/guide.mjs` keeps each programme's genre and says what kind is on. `lib/follow.mjs` treats Live TV as two sources, plus a waiting state for when it isn't known which. `lib/tv.mjs` announces every channel and programme it hears of, and `lib/app.mjs` joins them up.

**Tech Stack:** Node 20+, `ws`; `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-29-live-tv-genres-design.md`

## Global Constraints

- No new dependencies, and no change to `public/index.html`.
- Films from genre 1, a title starting `FILM:`, or genre 8 of 45 minutes or more. Under 15 minutes is `short`. Genre 0 or none is unknown.
- The volume and mute never change by themselves.
- Tests and the demo never touch the real TV, speaker or Freeview.

## Review Focus

- A preset picked in the moments before it's known what's on is kept, not overridden. (Tasks 2 and 3)
- Freeview is down, or the region unknown: the sound stays as it is and everything else works. (Task 3)
- A bulletin in the middle of a film: nothing changes, and a pick made during it is for films. (Task 3)
- The programme changes while the radio plays: the radio is untouched, and the TV comes back with the right preset. (Task 3)
- Listings saved by the previous version have no genres: they are fetched again at once. (Task 1)

---

### Task 1: Genres in the listings

**Files:** modify `lib/guide.mjs`; test `test/guide.test.mjs`.

**Interfaces, produced:**
- `kindOf({ title, genre, start, end }): 'films' | 'other' | 'short' | 'unknown'`
- `guide.kind({ id, programme }): Promise<same | null>`, null if it isn't listed, given what `tv.live()` returns. `programme` has `title` and ISO `start`, or is null.
- Saved programmes gain `genre`, the main number as text, or `''`.

- [x] Tests: `kindOf` for each rule and its boundary (14/15 and 44/45 minutes); `kind` by title and nearest start, by start alone, by the clock, and null for an unknown channel; saved listings answer at once while Freeview is slow; listings without genres are fetched again; genres are not sent to the page.
- [x] Watch them fail, implement, watch them pass: `node --test test/guide.test.mjs`

### Task 2: Two sources for Live TV

**Files:** modify `lib/follow.mjs`; test `test/follow.test.mjs`.

**Interfaces, produced:**
- `LIVE = { films: 'com.webos.app.livetv/films', other: 'com.webos.app.livetv/other' }`, which start as `movies` and `tv` until another preset is picked.
- `follower.wait()`: something new is on and it isn't known what. Nothing is restored.
- `follower.found(id | null)`: now it is, or null for can't tell. Does nothing if it is the same as before. Applies whatever was picked or changed since `wait()`.
- `follower.waiting(): boolean`

- [x] Tests: the starting presets; a pick replaces one and not the other; found twice restores once; a pick or a slider while waiting wins, and the pick is remembered; nothing is restored or remembered for null; what was picked while waiting is dropped if an app opens instead; a deleted pick goes back to the starting preset.
- [x] Watch them fail, implement, watch them pass: `node --test test/follow.test.mjs`

### Task 3: Join them up

**Files:** modify `lib/tv.mjs`, `lib/app.mjs`, `test/fake-guide.mjs`, `test/fake-tv.mjs`, `test/demo.mjs`; test `test/tv-server.test.mjs`.

**Interfaces:**
- `createTv({ onLive })` is called each time the TV names its channel or programme, changed or not, so at least once a minute on Live TV.
- `tv.live()`: what `snapshot().live` holds.
- `fakeFreeview().programmes[SVCID]` replaces a channel's made-up events, `.down` and `.hold` make it fail or wait, and `.on(channelId)` is what the simulated TV should show to agree with it. The made-up events gain genres.

- [x] Tests, through the web server: a film gets Movies and the news gets TV shows; a new programme on the same channel switches; a pick is remembered for each kind; a bulletin changes nothing; no genre, and Freeview down, change nothing; it catches up when Freeview returns; a pick made while waiting is kept; the switch turns it off; the radio is left alone and the TV returns with the right preset.
- [x] Watch them fail, implement, watch them pass, then run everything: `npm test`

### Task 4: Docs, and a real look

- [x] Update `docs/using.md`, `docs/development.md` and `README.md`: what it does, and that listings are also fetched while Live TV is on.
- [x] Try it in the demo, and the rule on real listings.
