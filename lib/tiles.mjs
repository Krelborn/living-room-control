import { loadJson, saveJson } from './store.mjs';

// The main TV tiles, in order, until data/tiles.json says otherwise. Consoles go by name, so they can move to another socket.
export const DEFAULT_TILES = ['Live TV', 'Netflix', 'YouTube', 'Disney+', 'Prime Video', 'Apple TV', 'HBO Max', 'Switch 2', 'PlayStation 5'];

const isTiles = (data) => Array.isArray(data) && data.every((name) => typeof name === 'string');

// The first run saves the usual tiles, so there is something to edit. A problem with the file never stops the dashboard.
export async function openTiles(file) {
  try {
    const saved = await loadJson(file, isTiles);
    if (saved) return saved;
    await saveJson(file, DEFAULT_TILES);
  } catch (error) {
    console.error(`${error.message} Using the usual tiles for now.`);
  }
  return DEFAULT_TILES;
}

export function tidyName(name) {
  if (/switch\s*2/i.test(name)) return 'Switch 2';
  if (/ps5|playstation\s*5/i.test(name)) return 'PlayStation 5';
  return name.replace(/ Game Console$/, '');
}

const plain = (name) => name.trim().toLowerCase();

// `wanted` lists tiles by the name shown on the page, or by the TV's own id. Radio stations it doesn't name
// go beside Live TV rather than in with the other apps.
export function arrange(items, wanted = DEFAULT_TILES, stations = []) {
  const left = new Map();
  for (const item of [...items, ...stations]) if (!left.has(item.id)) left.set(item.id, item);
  const strip = [];
  for (const want of wanted) {
    const item = left.get(want.trim()) ?? [...left.values()].find((i) => plain(i.title) === plain(want));
    if (item && left.delete(item.id)) strip.push(item);
  }
  const rest = [...left.values()];
  const live = strip.findIndex((i) => plain(i.title) === 'live tv');
  strip.splice(live + 1, 0, ...rest.filter((i) => stations.includes(i)));
  return { strip, more: rest.filter((i) => !stations.includes(i)) };
}
