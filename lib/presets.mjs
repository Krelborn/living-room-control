import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { InvalidSetting } from './sonos.mjs';

export class NoSuchPreset extends Error { name = 'NoSuchPreset'; }

// Volume and mute are left out on purpose: choosing a preset must never make the room suddenly louder.
export const SOUND_KEYS = ['bass', 'treble', 'loudness', 'subOn', 'sub', 'height', 'speech', 'night'];

const base = { loudness: true, subOn: true, speech: 0, night: false };

export const BUILT_IN = [
  { id: 'movies', name: 'Movies', note: 'Big sub, sound overhead', sound: { ...base, bass: 2, treble: 1, sub: 7, height: 7 } },
  { id: 'tv', name: 'TV shows', note: 'Voices forward, less rumble', sound: { ...base, bass: 0, treble: 1, sub: 2, height: 3, speech: 2 } },
  { id: 'music', name: 'Music', note: 'Even, with a tighter sub', sound: { ...base, bass: 1, treble: 1, sub: 3, height: 3 } },
  { id: 'sport', name: 'Sport', note: 'Crowd above, clear commentary', sound: { ...base, bass: 1, treble: 2, sub: 3, height: 7, speech: 1 } },
  { id: 'gaming', name: 'Gaming', note: 'Crisp detail, tall space', sound: { ...base, bass: 1, treble: 3, sub: 5, height: 8 } },
  { id: 'night', name: 'Late night', note: 'Soft bass, clear voices', sound: { ...base, bass: -2, treble: 0, sub: -6, height: 2, speech: 3, night: true } },
];

const pickSound = (state) => Object.fromEntries(SOUND_KEYS.map((key) => [key, state[key]]));
const original = (id) => BUILT_IN.find((p) => p.id === id);

function cleanName(name) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 40) throw new InvalidSetting('A preset name needs 1 to 40 characters');
  return clean;
}

async function load(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data.presets)) throw new Error('no presets list');
    return data;
  } catch (cause) {
    throw new Error(`Could not read ${file}. Fix it, or delete it to start again.`, { cause });
  }
}

export async function openPresets(file, captureCurrent) {
  let data = await load(file);

  const save = async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2));
    await rename(`${file}.tmp`, file);
  };

  if (!data) {
    const mine = { id: 'mine', name: 'My settings', sound: pickSound(await captureCurrent()) };
    data = { chosen: 'mine', presets: [mine, ...BUILT_IN.map(({ id, name, sound }) => ({ id, name, sound }))] };
    await save();
  }

  const find = (id) => {
    const preset = data.presets.find((p) => p.id === id);
    if (!preset) throw new NoSuchPreset('That preset no longer exists');
    return preset;
  };

  const describe = (preset) => {
    const source = original(preset.id);
    const sameSound = !!source && isDeepStrictEqual(source.sound, preset.sound);
    return {
      ...preset,
      note: sameSound ? source.note : null,
      builtIn: !!source,
      changed: !!source && !(sameSound && source.name === preset.name),
    };
  };

  return {
    list: () => data.presets.map(describe),
    get: (id) => describe(find(id)),

    active(state) {
      const sound = pickSound(state);
      const matches = (p) => isDeepStrictEqual(p.sound, sound);
      const chosen = data.presets.find((p) => p.id === data.chosen);
      const match = chosen && matches(chosen) ? chosen : data.presets.find(matches);
      if (match) return { id: match.id, edited: false };
      return chosen ? { id: chosen.id, edited: true } : null;
    },

    async choose(id) {
      data.chosen = find(id).id;
      await save();
    },

    async create(name, state) {
      const preset = { id: crypto.randomUUID(), name: cleanName(name), sound: pickSound(state) };
      data.presets.push(preset);
      data.chosen = preset.id;
      await save();
      return describe(preset);
    },

    async update(id, { name, sound }) {
      const preset = find(id);
      if (name !== undefined) preset.name = cleanName(name);
      if (sound) {
        preset.sound = pickSound(sound);
        data.chosen = id;
      }
      await save();
    },

    async reset(id) {
      const preset = find(id);
      const source = original(id);
      if (!source) throw new InvalidSetting('Only the built-in presets can be reset');
      Object.assign(preset, { name: source.name, sound: { ...source.sound } });
      await save();
    },

    async remove(id) {
      find(id);
      data.presets = data.presets.filter((p) => p.id !== id);
      if (data.chosen === id) data.chosen = null;
      await save();
    },
  };
}
