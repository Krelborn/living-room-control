# TV messages implementation plan

**Goal:** show a short message on the TV, from the page or from anything else on the home network.

**Architecture:** `lib/tv.mjs` treats the remote and messages as two things a key may allow, sharing one permission request, and gains `message(text)`. `lib/app.mjs` exposes both. `public/index.html` gets a button and a dialog.

**Tech stack:** Node, `ws`, plain HTML, CSS and JavaScript; `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-30-tv-messages-design.md`

## Global constraints

- No new dependencies, no build step. Touch targets are at least 44px. Very little text on the page.
- Messages are 1 to 80 characters once spaces are tidied.
- Never send a permission request that nobody asked for.

## Review focus

- A TV that already allows the remote: asking for messages keeps the remote working, before and after.
- Declined, ignored or disconnected: the old key still works, and the box says what happened.
- The TV takes the permission away: the box offers Allow messages again.
- Sending fails: the text is still there to try again, and the reason shows in the box, not behind it.
- The TV goes off, or the request is accepted, while the box is open.

## Task 1: TV and server

Files: `lib/tv.mjs`, `lib/app.mjs`, `test/fake-tv.mjs`, `test/tv.test.mjs`, `test/tv-server.test.mjs`.

Produces: `tv.message(text)`, `tv.allow('remote' | 'messages')`, `snapshot().messages` of `{ status: 'ready' | 'needed' | 'asking', problem }`, `POST /api/tv/message {text}` replying `{}`, `POST /api/tv/message/allow {}` replying with the state.

- [x] Failing tests for the points above that aren't about the page, then the code.

## Task 2: Page

- [x] Message button, hidden until a TV is connected.
- [x] Dialog: write and send, allow, waiting, TV off.

## Task 3: Check

- [x] README and `docs/using.md`. All tests.
- [x] 393x660, 360x640 and 740x340 (touch), and 1280x800, light and dark.
- [x] The real TV, with Matt's OK: the request, a short message, and 80 characters.
