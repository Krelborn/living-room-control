// Stands in for Freeview's website, with made-up programmes for the channels the simulated TV has.
import { CHANNELS } from './fake-tv.mjs';

const TITLES = ['Harbour Lights', 'The Allotment', 'News and Weather', 'Quiz Hour', 'Canal Journeys', 'Night Shift', 'The Long Way Home: A Winter Special', 'Bake It Better', 'Match Report', 'Old House, New Start', 'Wild Coast', 'Film: The Last Ferry'];
const MINUTES = [30, 60, 30, 45, 15, 90, 60, 5, 55, 30, 60, 120];

export function fakeFreeview() {
  const asked = [];
  const fetchJson = async (address) => {
    const url = new URL(address);
    asked.push(url);
    if (url.pathname.endsWith('/program')) return { data: { programs: [{ synopsis: { medium: 'A made-up programme for trying out the guide.' } }] } };
    const from = Number(url.searchParams.get('start')) * 1000;
    return { data: { programs: CHANNELS.map((channel, row) => {
      const events = [];
      for (let at = from, i = row * 5; at < from + 86_400_000; i++) {
        const minutes = MINUTES[i % MINUTES.length];
        events.push({ program_id: `crid://demo/${row}/${i}`, main_title: TITLES[i % TITLES.length], secondary_title: i % 3 ? undefined : `Episode ${i % 8 + 1}`, start_time: new Date(at).toISOString().replace('.000Z', '+0000'), duration: `PT${minutes}M` });
        at += minutes * 60_000;
      }
      return { service_id: String(channel.SVCID), title: channel.channelName, events };
    }) } };
  };
  return { asked, fetchJson };
}
