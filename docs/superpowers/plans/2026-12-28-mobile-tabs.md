# Mobile tabs implementation plan

**Goal:** a three-tab phone layout with volume always at the bottom.

**Architecture:** all in `public/index.html`. A media query switches the layout; script moves the existing volume bar into a bottom dock and picks the tab from the address. The server gains two static files.

**Tech stack:** plain HTML, CSS and JavaScript; `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-28-mobile-tabs-design.md`

## Global constraints

- Phone query, the same in CSS and script: `(max-width: 640px), (max-height: 500px) and (pointer: coarse)`.
- The computer and Chromebook layout doesn't change.
- No new dependencies, no build step.
- Touch targets are at least 44px.

## Review focus

- Holding − or + when the page is hidden or the speaker drops out: volume must stop moving.
- Scrolling the page with a thumb that starts on a tone slider: the value must not change.
- The keyboard opening over the name sheet: the field and Save stay visible.
- Opening `#guide` directly, then leaving it: goes to the TV tab, not out of the site.
- Turning the phone mid-use: volume still works in either layout.

## Task 1: Icon and manifest

Files: `lib/app.mjs`, `public/icon.png`, `public/manifest.webmanifest`, `test/server.test.mjs`.

- [ ] Failing test: `GET /icon.png` is `image/png`; `GET /manifest.webmanifest` is `application/manifest+json` with `display: standalone`; the page's policy includes `manifest-src 'self'`; other file names stay 404.
- [ ] Serve both from a fixed list, never from the requested path.

## Task 2: Tabs and dock

- [ ] `go(tab)` and `showTab()` replace the guide's hash handling. Tabs are `tv` (no hash), `sound`, `guide`. Leaving TV adds a history entry; moving between the others replaces it.
- [ ] `#dock` holds the volume bar (on phones) and the tab buttons. The Guide tab hides until a TV is connected.
- [ ] Shorter picture, showing only the app or channel name.

## Task 3: Volume

- [ ] Relative dragging on `.slide` wrappers where the main pointer is a finger, starting after 6px of mostly sideways movement.
- [ ] Hold to repeat: after 400ms, one step every 120ms; stops on release, blur, hiding, or when disabled.

## Task 4: Sheets

- [ ] Dialogs sit on the bottom edge and slide up. They rise with the keyboard using `visualViewport`.

## Task 5: Check

- [ ] 393x660, 360x640, 412x785, 740x340 (touch) and 1280x800, light and dark. All tests. README and NAS guide.
