# TV messages: design

**Status:** approved 2026-12-30

## Why

To show a notification on the TV, typed by someone or sent by something else on the home network.

## What it does

- **Message** button beside TV guide opens a small box: type, then Send. The TV shows it as a pop-up for a few seconds.
- **Permission:** a TV connected before this must accept one more request. The box shows Allow messages until then. Everything else carries on if the request is declined or missed.
- **Length:** up to 80 characters, about two lines.
- **TV off:** it says so. The message isn't kept for later.
- **From elsewhere:** anything on the home network can send one with a web request. There's no password, as with the rest of the dashboard.

## Not included

Icons, a choice of how long it stays, a history, scheduled or repeated messages, and anything that sends notifications by itself.

## Approaches

1. **The TV's own pop-up (chosen).** Goes away by itself and doesn't interrupt what's on.
2. **The TV's alert box.** Stays until someone presses OK on it, which interrupts for longer than a message needs.

## How it reaches the TV

- `system.notifications/createToast` with `{ message }`.
- Checked on the real TV on 2026-12-30: with the permissions of a key that already allows the remote, it answers `401 insufficient permissions`. Other LG clients ask for `WRITE_NOTIFICATION_TOAST`. With that allowed, it accepted messages of 16 and 80 characters the same day, and the remote stayed allowed.
- LG's guidance for its own pop-ups is five seconds. No length limit was found. Matt saw both test messages on the TV, so 80 stays.

## Calls made while building

- One request asks for everything the dashboard uses, so a TV that has allowed neither the remote nor messages is only asked once.
- A saved key goes on registering with only what it was granted, as with the remote. `messages: true` is saved beside a key that has it.
- The remote stays usable while the request for messages waits.
- Sending doesn't wait for the speaker, and works when the speaker is offline.
- Line breaks become spaces.
