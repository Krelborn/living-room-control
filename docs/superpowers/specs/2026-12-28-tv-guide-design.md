# TV guide: design

**Why:** see what's on and coming up on Freeview, and change channel, without using the TV's own guide or remote.

## What it does

- A **TV guide** button in the TV section opens a full-page view at `#guide`. Channels run down the side and time runs across; both stay in place while scrolling, on a phone too. A line marks the current time.
- **Now**, **Tonight** and **Tomorrow** jump along the timeline.
- While Live TV is on, its channel is highlighted and scrolled into view, and what's playing is shown above the grid. It keeps up with changes made by remote. Otherwise nothing is highlighted.
- Tapping a channel switches to it, opening Live TV first if needed. Tapping a programme shows its details and **Watch channel**. With the TV off, the guide is for browsing only.
- It lists the TV's own Freeview channels, in its order, that have listings. The TV's satellite channels and channels with no listings are left out.
- If Freeview can't be reached, the last saved listings are shown, or just the channels.
- Left out: recording, reminders, search, a region setting.

## Approaches

1. **Freeview's website for listings, the TV for channels (chosen, approved by Matt).** By region, and it matches the TV's channels by broadcast ID. Unofficial, so it may change.
2. **The TV's own guide.** Nothing online, but on the real TV (LG G1) it held no current programme for any channel.
3. **The volunteer Freeview-EPG file.** A 21 MB download with nothing to match channels by except their names.

## Facts found

- `tv/getChannelList` needs the `READ_TV_CHANNEL_LIST` permission, sent with each connection. Channels have `channelId`, `channelNumber`, `channelName`, `SVCID`, `channelTypeId` (1 is aerial), `TV`, `HDTV`, `Invisible` and `skipped`.
- `https://www.freeview.co.uk/api/tv-guide?nid=<region>&start=<midnight UTC, in seconds>` gives one day. `service_id` equals `SVCID`. Other start times are refused.
- `/api/program?sid&nid&pid&start_time&duration` gives a description.
- Regions are told apart by the broadcast IDs of BBC One and ITV1. Eleven are known; elsewhere the guide says it couldn't work out the region.
- Only the region, and the programme being looked at, are sent to Freeview.
