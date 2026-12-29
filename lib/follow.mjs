import { InvalidSetting, checkSettings } from './sonos.mjs';
import { loadJson, saveJson } from './store.mjs';
import { isHome } from './tv.mjs';

const FOR_RADIO = 'music'; // until another is picked

// Live TV counts as two sources, going by what is on. These are their presets until others are picked.
export const LIVE = { films: 'com.webos.app.livetv/films', other: 'com.webos.app.livetv/other' };
const FOR_LIVE = new Map([[LIVE.films, 'movies'], [LIVE.other, 'tv']]);
const UNKNOWN = ''; // treated like the home screen: nothing to bring back, and nothing to remember it by

const sensible = (held) => {
  try { checkSettings(held.sound); return held; } catch { return null; }
};

// Remembers which preset was picked for each TV app or input, and brings it back when that source returns.
// Radio has one of its own, whatever the TV is doing.
// `restore(preset, { again, wanted })` resolves to true when it is done with, or false to be asked again shortly.
export function createFollower({ file, restore, settleMs = 2000, retryMs = 2000, giveUpMs = 30_000 }) {
  let on = true;
  let remembered = new Map();
  let radio = null;
  let held = null; // what the TV sounded like before the radio, as { chosen, sound }
  let current = null; // what is on screen now, or null while the TV is off
  let last = null; // the last source that was dealt with; survives a restart
  let attempt = null;
  let early = null; // the sound chosen since Live TV came on or changed channel, while it isn't known what is on
  let mayWrite = false;
  let saving = Promise.resolve();

  const save = () => {
    if (!mayWrite) return;
    const data = { on, last, radio, held, remembered: Object.fromEntries(remembered) };
    saving = saveJson(file, data).catch((error) => console.error(error));
  };

  const presetFor = (id) => remembered.get(id) ?? FOR_LIVE.get(id) ?? null;
  const watchable = () => current !== null && !isHome(current);

  const settled = () => {
    clearTimeout(attempt?.timer);
    attempt = null;
    if (watchable() && last !== current) { last = current; save(); }
  };

  const schedule = () => {
    const mine = { timer: null };
    const again = last === current;
    const giveUpAt = Date.now() + settleMs + giveUpMs;
    attempt = mine;
    const run = async () => {
      const preset = presetFor(current);
      let done = true;
      if (on && preset) {
        done = await Promise.resolve(restore(preset, { again, wanted: () => attempt === mine })).catch(() => false);
      }
      if (attempt !== mine) return;
      if (done || Date.now() > giveUpAt) settled();
      else mine.timer = setTimeout(run, retryMs);
    };
    mine.timer = setTimeout(run, settleMs);
  };

  return {
    async start() {
      const data = await loadJson(file, (saved) => typeof saved.remembered === 'object');
      mayWrite = true;
      if (!data) return;
      on = data.on !== false;
      last = data.last ?? null;
      radio = data.radio ?? null;
      held = sensible(data.held);
      remembered = new Map(Object.entries(data.remembered ?? {}));
    },

    stop() {
      clearTimeout(attempt?.timer);
      attempt = null;
      return saving;
    },

    source(id) {
      clearTimeout(attempt?.timer);
      attempt = null;
      early = null;
      current = id;
      if (id === null && last !== null) { last = null; save(); }
      if (watchable()) schedule();
    },

    // Something new is on Live TV. Until `found` says what kind of thing, the sound stays as it is.
    wait() {
      this.source(UNKNOWN);
      early = { changed: false, preset: null };
    },

    waiting: () => early !== null,

    // One of LIVE, or null if there is no telling. A sound chosen while waiting was meant for this.
    found(id) {
      const meanwhile = early;
      if (!meanwhile && current === (id ?? UNKNOWN)) return;
      this.source(id ?? UNKNOWN);
      if (meanwhile?.changed) this.cancel();
      if (meanwhile?.preset) this.remember(meanwhile.preset, true);
    },

    // Someone changed the sound themselves, so whatever was about to be restored no longer applies.
    cancel() {
      if (early) early.changed = true;
      if (attempt) settled();
    },

    remember(preset, playingTv) {
      if (early && on && playingTv) early.preset = preset;
      if (!on || !playingTv || !watchable()) return;
      remembered.set(current, preset);
      last = current;
      save();
    },

    rememberRadio(preset) {
      if (!on) return;
      radio = preset;
      save();
    },

    radioPreset: () => (on ? radio ?? FOR_RADIO : null),

    // The first to be held is the TV's own. Anything after that is the radio's.
    hold(sound) {
      if (held) return;
      held = sound;
      save();
    },

    held: () => held,

    letGo() {
      if (!held) return;
      held = null;
      save();
    },

    // The speaker has gone back to the TV, which may have been on the same thing all along.
    // If it has only just changed, that is already being dealt with.
    soundBack() { if (watchable() && !attempt) this.source(current); },

    forgetPreset(preset) {
      if (radio === preset) radio = null;
      if (early?.preset === preset) early.preset = null;
      for (const [source, id] of remembered) if (id === preset) remembered.delete(source);
      save();
    },

    setOn(want) {
      if (typeof want !== 'boolean') throw new InvalidSetting('Following the TV must be true or false');
      on = want;
      save();
      if (watchable()) this.source(current);
    },

    snapshot: () => ({ on, preset: presetFor(current) }),
  };
}
