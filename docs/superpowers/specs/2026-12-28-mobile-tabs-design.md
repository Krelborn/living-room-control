# Mobile tabs: design

**Status:** approved 2026-12-28

## Why

The dashboard is used from the sofa on an iPhone 16 (Safari) and an Android phone (Chrome). On both it is the desktop page made narrower: nearly four screens long, with volume at the top and presets a screen and a half down. It should suit quick, one-handed use: volume, switching app, picking a preset.

## What changes on a phone

- **Three tabs along the bottom:** TV, Sound and Guide.
  - TV: a shorter room picture, what's on, play, pause and power, the app tiles, and the presets-follow switch.
  - Sound: presets first, then the tone controls.
  - Guide: the existing TV guide.
- **Volume sits just above the tabs**, on every tab.
  - Its slider moves only when dragged. Touching the track does nothing, on either phone.
  - Holding − or + keeps going.
- **Pop-ups** slide up from the bottom edge.
- **Fit:** nothing sits under the iPhone's home bar or Android's gesture bar, and the layout stays steady as browser bars come and go.
- **Home screen icon:** opens full screen on iPhone. On Android it is a shortcut into Chrome, because installing needs https and the NAS serves http.

## What stays the same

- The Chromebook and computer layout.
- What every control does, and the server's API.
- `#guide` still opens the guide, and the phone's back gesture still leaves it.

## Approaches

1. **Three tabs (chosen).** Everything common is one tap away and volume is always under the thumb. More change to the page.
2. **One tidied scrolling page.** Smaller change, but presets stay a scroll away.

## Calls made while building

- "Phone" means up to 640px wide, or a touch screen up to 500px high, so a phone on its side counts too. A Chromebook window is neither.
- Without a connected TV, the Guide tab is hidden. The TV tab shows Connect TV.
- No new dependencies and no build step: it stays one HTML file, plus an icon and a manifest served by the dashboard.

## Can't be checked here

Real iPhone Safari and Android Chrome. Both phones need a quick try at the end.
