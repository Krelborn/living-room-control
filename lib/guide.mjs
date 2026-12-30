import { tidyAbout } from './live.mjs';
import { InvalidSetting } from './sonos.mjs';
import { loadJson, saveJson } from './store.mjs';

const SITE = 'https://www.freeview.co.uk/api';
const DAY = 86_400_000;
const EARLY = 4 * 3_600_000; // until this long after midnight, what's on may have started yesterday
const JUST_GONE = 3_600_000; // finished programmes are kept this long, as the page starts a little before now

const NEAR = 2 * 3_600_000; // how far a programme's start can be from the listed one, as broadcasters run late

// Freeview's numbers for what a programme is. Soaps and sitcoms are drama to it too, but are shorter than the rest.
const FILM = '1';
const DRAMA = '8';
const LONG_DRAMA = 45 * 60_000;
const SHORT = 15 * 60_000; // a bulletin in the middle of a film, say

// Freeview's number for each region, and the broadcast ids of its BBC One and ITV1 (or STV).
const REGIONS = {
  64257: ['4164', '8261'], // London
  64273: ['4163', '8270'], // South
  64289: ['4163', '8271'], // South, with a different ITV1
  64305: ['4167', '8257'], // East
  64321: ['4161', '8268'], // West
  64337: ['4165', '8262'], // West Midlands
  64353: ['4175', '8283'], // Yorkshire and Lincolnshire
  64369: ['4169', '8274'], // North East and Cumbria
  64385: ['4169', '8260'], // the same, with ITV1 Border
  64401: ['4220', '8273'], // Scotland
  64417: ['4222', '8269'], // Wales
};

export function regionOf(channels) {
  const ids = new Set(channels.map((c) => c.serviceId));
  return Object.keys(REGIONS).find((region) => REGIONS[region].every((id) => ids.has(id))) ?? null;
}

// Freeview writes an hour and a half as "PT1H30M".
export function readLength(text) {
  const [, days, hours, minutes, seconds] = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text ?? '') ?? [];
  return ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes ?? 0)) * 60_000 + Number(seconds ?? 0) * 1000;
}

// "urn:fvc:metadata:cs:ContentSubjectCS:2014-07:3.1" is a finer sort of 3. Nought means it doesn't know.
const readGenre = (text) => /:([1-9]\d*)(?:\.\d+)*$/.exec(text ?? '')?.[1] ?? '';

// The TV cuts long titles short: "Harry Potter and the Order of...". Freeview has some like that too.
function sameTitle(a, b) {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  const start = /^(.*\S)\s*\.\.\.$/.exec(short)?.[1];
  return a === b || (!!start && long.startsWith(start));
}

// Sorts programmes by how they should sound.
export function kindOf({ title, genre, start, end }) {
  const length = end - start;
  if (length < SHORT) return 'short';
  if (genre === FILM || /^film:/i.test(title) || (genre === DRAMA && length >= LONG_DRAMA)) return 'films';
  return genre ? 'other' : 'unknown';
}

function readProgramme(event) {
  const start = Date.parse(String(event?.start_time ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  const length = readLength(event?.duration);
  const title = String(event?.main_title ?? '').trim();
  if (!title || !(start > 0) || !length) return null;
  const episode = String(event.secondary_title ?? '').trim();
  return { title, episode: episode === title ? '' : episode, start, end: start + length, id: String(event.program_id ?? ''), length: event.duration, genre: readGenre(event.genre) };
}

async function fetchFromFreeview(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Freeview answered ${res.status}`);
  return res.json();
}

// `channels` gives the TV's channels, or null while it is off.
export function createGuide({ file, channels, fetchJson = fetchFromFreeview, now = Date.now, freshMs = 3 * 3_600_000, retryMs = 5 * 60_000 }) {
  let saved = { channels: [], region: null, at: 0, listings: {} };
  let failedAt = -Infinity;
  const descriptions = new Map();

  let loading = null;
  const load = () => (loading ??= loadJson(file, (data) => Array.isArray(data.channels) && !!data.listings)
    .then((data) => {
      if (!data) return;
      const complete = Object.values(data.listings).flat().every((p) => p?.genre !== undefined); // they weren't always kept
      saved = complete ? data : { ...data, at: 0 };
    }, (error) => console.error(error.message))); // it is only a copy, so carry on without it

  const fetchDay = async (region, day) => {
    const reply = await fetchJson(`${SITE}/tv-guide?nid=${region}&start=${day / 1000}`);
    if (!Array.isArray(reply?.data?.programs)) throw new Error('Freeview sent something unexpected');
    return reply.data.programs;
  };

  async function download(region, list) {
    const today = Math.floor(now() / DAY) * DAY;
    const days = await Promise.all([
      now() - today < EARLY ? fetchDay(region, today - DAY).catch(() => []) : [],
      fetchDay(region, today),
      fetchDay(region, today + DAY).catch(() => []), // today alone is still worth having
    ]);
    const wanted = new Set(list.map((c) => c.serviceId));
    const earlier = region === saved.region ? saved.listings : {};
    const found = new Map(); // service, then programmes by start time
    for (const { service_id: service, events } of days.flat()) {
      if (!wanted.has(String(service)) || !Array.isArray(events)) continue;
      const byStart = found.get(String(service)) ?? new Map();
      for (const event of events) {
        const programme = readProgramme(event);
        if (programme && programme.end > now() - JUST_GONE) byStart.set(programme.start, programme);
      }
      found.set(String(service), byStart);
    }
    const listings = {};
    for (const [service, byStart] of found) {
      const first = Math.min(...byStart.keys());
      const running = (earlier[service] ?? []).filter((p) => p.end > now() - JUST_GONE && p.end <= first); // from before midnight
      const all = [...running, ...byStart.values()].sort((a, b) => a.start - b.start);
      if (all.length) listings[service] = all;
    }
    if (!Object.keys(listings).length) throw new Error('Freeview had no listings for these channels');
    saved = { channels: list, region, at: now(), listings };
    await saveJson(file, saved);
  }

  // Everyone looking at once shares the same download.
  let refreshing = null;
  const refresh = () => (refreshing ??= (async () => {
    await load();
    let refused = false;
    const list = await channels().catch((error) => { refused = /refused/.test(error.message); return null; });
    const all = list?.length ? list : saved.channels;
    if (!all.length) {
      return refused ? "The TV won't share its channels. Disconnect it at the bottom of the main page, then connect it again."
        : 'Turn the TV on to load its channels.';
    }
    const region = regionOf(all);
    if (!region) { saved.channels = all; return "Couldn't tell which Freeview region this is, so only the channels are shown."; }
    const same = region === saved.region && all.length === saved.channels.length;
    saved.channels = all;
    if (same && now() - saved.at < freshMs) return null;
    if (now() - failedAt >= retryMs) {
      try {
        await download(region, all);
        failedAt = -Infinity;
        return null;
      } catch (error) {
        console.error(`Freeview listings: ${error.message}`);
        failedAt = now();
      }
    }
    return Object.values(saved.listings).flat().some((p) => p.end > now())
      ? "Freeview can't be reached, so these are the last listings saved."
      : "Freeview can't be reached, so only the channels are shown.";
  })().finally(() => { refreshing = null; }));

  // The TV and Freeview don't always agree on a programme's title, or on when it starts.
  const listingFor = ({ id, programme }) => {
    const all = saved.listings[saved.channels.find((c) => c.id === id)?.serviceId] ?? [];
    if (!programme) return all.find((p) => p.start <= now() && p.end > now());
    const start = Date.parse(programme.start) || now();
    const apart = (p) => Math.abs(p.start - start);
    const [nearest] = all.filter((p) => sameTitle(p.title, programme.title) && apart(p) <= NEAR).sort((a, b) => apart(a) - apart(b));
    return nearest ?? all.find((p) => p.start === start);
  };

  return {
    // What kind of programme the TV is showing, or null if it isn't listed. New listings are only waited for if the
    // saved ones don't have it.
    async kind(live) {
      await load();
      const known = listingFor(live);
      const fresh = refresh();
      if (!known) await fresh;
      const listing = known ?? listingFor(live);
      return listing ? kindOf(listing) : null;
    },

    async view() {
      const problem = await refresh();
      const lists = saved.channels.map(({ serviceId, ...channel }) => ({
        ...channel,
        programmes: (saved.listings[serviceId] ?? []).filter((p) => p.end > now() - JUST_GONE)
          .map(({ title, episode, start, end }) => ({ title, episode, start, end })),
      }));
      const listed = lists.filter((c) => c.programmes.length);
      return { channels: listed.length ? listed : lists, problem };
    },

    async about(id, start) {
      await load();
      const channel = saved.channels.find((c) => c.id === id);
      const programme = saved.listings[channel?.serviceId]?.find((p) => p.start === start);
      if (!programme) throw new InvalidSetting('That programme is no longer in the guide');
      const key = `${channel.serviceId} ${start}`;
      if (!descriptions.has(key)) {
        const query = new URLSearchParams({
          sid: channel.serviceId, nid: saved.region, pid: programme.id, start_time: new Date(start).toISOString().replace('.000Z', '+0000'), duration: programme.length,
        });
        const reply = await fetchJson(`${SITE}/program?${query}`).catch(() => null);
        if (!reply) return { about: '' }; // not kept, so it is tried again next time
        const { long, medium, short } = reply.data?.programs?.[0]?.synopsis ?? {};
        if (descriptions.size > 500) descriptions.clear();
        descriptions.set(key, tidyAbout(long ?? medium ?? short));
      }
      return { about: descriptions.get(key) };
    },
  };
}
