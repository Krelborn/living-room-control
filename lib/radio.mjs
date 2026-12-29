import { createHash } from 'node:crypto';
import { NoArt, fetchImage } from './art.mjs';
import { InvalidSetting, LIVE_STATION, field, unescapeXml } from './sonos.mjs';

// Sonos writes a station's address differently once it is loaded: another scheme, other flags, and capitals and
// escapes changed. What stays the same is the station's name within its service, and the service's number.
export function stationId(uri) {
  const [, rest] = /^[\w-]+:(.*)$/s.exec(uri) ?? [null, uri];
  const [name, query = ''] = rest.split('?');
  const service = new URLSearchParams(query).get('sid');
  let key = service === null ? rest : name;
  try { key = decodeURIComponent(key); } catch {} // not every address is properly escaped
  return `radio-${createHash('sha1').update(`${service ?? ''}:${key.toLowerCase()}`).digest('hex').slice(0, 12)}`;
}

const text = (xml, name) => unescapeXml(field(xml, name)).trim();
const secure = (address) => (URL.canParse(address) && new URL(address).protocol === 'https:' ? address : null);

// Favourites can also be albums, playlists and folders. Only live stations are wanted here.
export function parseStations(didl) {
  const stations = new Map();
  for (const [item] of didl.matchAll(/<item [\s\S]*?<\/item>/g)) {
    const uri = unescapeXml(/<res[^>]*>([^<]*)<\/res>/.exec(item)?.[1] ?? '');
    const metadata = text(item, 'r:resMD');
    if (!uri || field(item, 'r:type') !== 'instantPlay' || field(metadata, 'upnp:class') !== LIVE_STATION) continue;
    const id = stationId(uri);
    if (!stations.has(id)) stations.set(id, { id, title: text(item, 'dc:title'), uri, metadata, art: secure(text(item, 'upnp:albumArtURI')) });
  }
  return [...stations.values()];
}

// Keeps the stations saved in the Sonos app. The page is sent only their names and ids.
export function createRadio({ fetchArt = fetchImage, freshMs = 60_000 } = {}) {
  let stations = [];
  let askedAt = -Infinity;
  const artwork = new Map();
  const find = (id) => stations.find((s) => s.id === id);

  return {
    // The last list will do if this one can't be read, so nothing else on the page waits for it.
    async refresh(speaker) {
      if (performance.now() - askedAt < freshMs) return;
      askedAt = performance.now();
      try { stations = parseStations(await speaker.favourites()); } catch {}
    },

    get(id) {
      const station = find(id);
      if (!station) throw new InvalidSetting('That station is no longer in your Sonos favourites');
      return station;
    },

    tiles: () => stations.map(({ id, title, art }) => ({ id, title, kind: 'radio', color: null, art: art && `/api/radio/art/${id}` })),

    now(station) {
      if (!station) return null;
      const id = stationId(station.uri);
      return { id: find(id) ? id : null, title: station.title, playing: station.playing };
    },

    async art(id) {
      const url = find(id)?.art;
      if (!url) throw new NoArt('There is no artwork for that');
      if (!artwork.has(url)) artwork.set(url, fetchArt(url, { verify: true }).catch((error) => { artwork.delete(url); throw error; }));
      return artwork.get(url);
    },
  };
}
