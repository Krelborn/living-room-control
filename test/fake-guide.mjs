// Stands in for Freeview's website, with made-up programmes for the channels the simulated TV has.
import { CHANNELS, stamp } from './fake-tv.mjs';

const TITLES = ['Harbour Lights', 'The Allotment', 'News and Weather', 'Quiz Hour', 'Canal Journeys', 'Night Shift', 'The Long Way Home: A Winter Special', 'Bake It Better', 'Match Report', 'Old House, New Start', 'Wild Coast', 'Film: The Last Ferry'];
const MINUTES = [30, 60, 30, 45, 15, 90, 60, 5, 55, 30, 60, 120];
const GENRES = [8, 7, 2, '3.1', 7, 8, 3, 3, 4, 7, 2, 1];
const genre = (n) => `urn:fvc:metadata:cs:ContentSubjectCS:2014-07:${n}`;
const freeviewTime = (at) => new Date(at).toISOString().replace(/\.\d+Z$/, '+0000');

function madeUp(row, from) {
  const events = [];
  for (let at = from, i = row * 5; at < from + 86_400_000; i++) {
    const minutes = MINUTES[i % MINUTES.length];
    events.push({ program_id: `crid://demo/${row}/${i}`, main_title: TITLES[i % TITLES.length], secondary_title: i % 3 ? undefined : `Episode ${i % 8 + 1}`, start_time: freeviewTime(at), duration: `PT${minutes}M`, genre: genre(GENRES[i % GENRES.length]) });
    at += minutes * 60_000;
  }
  return events;
}

export function fakeFreeview() {
  const freeview = {
    asked: [],
    down: false,
    hold: null, // a promise to wait for before answering
    programmes: {}, // by service, instead of the made-up ones: { title, genre, at, minutes }
    async fetchJson(address) {
      const url = new URL(address);
      freeview.asked.push(url);
      await freeview.hold;
      if (freeview.down) throw new Error('down');
      if (url.pathname.endsWith('/program')) return { data: { programs: [{ synopsis: { medium: 'A made-up programme for trying out the guide.' } }] } };
      const from = Number(url.searchParams.get('start')) * 1000;
      return { data: { programs: CHANNELS.map((channel, row) => ({
        service_id: String(channel.SVCID),
        title: channel.channelName,
        events: freeview.programmes[channel.SVCID]?.map((p) => ({ program_id: `crid://demo/${p.title}`, main_title: p.title, start_time: freeviewTime(p.at), duration: `PT${p.minutes}M`, genre: genre(p.genre) })) ?? madeUp(row, from),
      })) } };
    },
    // What the simulated TV should say is on, to agree with the listings.
    on(channelId) {
      const row = CHANNELS.findIndex((c) => c.channelId === channelId);
      const now = Date.now();
      const ends = (e) => Date.parse(e.start_time) + Number(/\d+/.exec(e.duration)) * 60_000;
      const event = madeUp(row, Math.floor(now / 86_400_000) * 86_400_000).find((e) => ends(e) > now);
      return { name: event.main_title, about: 'A made-up programme.', start: stamp(Date.parse(event.start_time)), end: stamp(ends(event)) };
    },
  };
  return freeview;
}
