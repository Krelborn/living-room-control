# TV remote: design

**Status:** approved 2026-12-28

## Why

The dashboard can open Netflix and other apps but not move around inside them, so the real remote is still needed.

## What it does

- **Buttons:** arrows, OK, Back and Home. Holding an arrow repeats it.
- **Phone:** a fourth tab, Remote, between TV and Sound. The buttons sit low, just above the volume.
- **Computer:** a Remote button beside TV guide opens a small floating panel. It stays open while the rest of the page is used. While the panel has focus, the arrow keys, Enter (OK) and Backspace (Back) work too; Escape closes it.
- **Permission:** a TV paired before this must accept one more request. The remote shows Allow remote until then. The existing connection and remembered presets are kept if the request is declined or missed.
- **TV off:** the buttons are greyed out, and only power works.

## Not included

Typing text, a pointer, and any promise about consoles or streaming boxes on HDMI.

## Approaches

1. **Tab on phones, floating panel on computers (chosen).** Large buttons, one tap away. The tab bar is tighter.
2. **Inside the TV page.** Saves a tap after opening an app, but pushes the tiles down or makes the buttons small.

## How it reaches the TV

- Checked on the real TV: with today's permissions, `getPointerInputSocket` answers `401 insufficient permissions`. It needs `CONTROL_MOUSE_AND_KEYBOARD`.
- The TV replies with the address of a second socket, which takes `type:button\nname:UP\n\n`.

## Calls made while building

- A key saved without the new permission goes on registering with the old list, so an update can't make the TV ask again or drop the pairing. `remote: true` is saved beside a key that has it.
- The new request goes over its own connection. The old key is replaced only once the TV accepts.
- The second socket is only opened at the TV's own address.
- Play and Pause were on the remote at first, and removed after trying it: OK pauses and resumes. The TV doesn't report whether something is playing, so one button for both would have to guess.
- Button presses don't wait for the speaker, and are sent one at a time so they can't arrive out of order.
