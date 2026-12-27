import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { BUILT_IN, SOUND_KEYS, openPresets } from '../lib/presets.mjs';
import { checkSettings } from '../lib/sonos.mjs';

const MINE = { bass: 2, treble: 0, loudness: true, subOn: true, sub: 6, height: 5, speech: 0, night: false };
const OTHER = { ...MINE, bass: -7, treble: 7 };

let dir;
let file;
let presets;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'presets-'));
  file = join(dir, 'data', 'presets.json');
  presets = await openPresets(file, async () => ({ ...MINE, volume: 20, mute: false }));
});
afterEach(() => rm(dir, { recursive: true }));

test('first run keeps the existing sound as the first preset', () => {
  assert.equal(presets.list()[0].name, 'My settings');
  assert.deepEqual(presets.list()[0].sound, MINE);
  assert.deepEqual(presets.active(MINE), { id: 'mine', edited: false });
});

test('later runs keep what was saved and do not capture the sound again', async () => {
  await presets.create('Vinyl', OTHER);
  const again = await openPresets(file, async () => { throw new Error('captured twice'); });
  assert.ok(again.list().some((p) => p.name === 'Vinyl'));
  assert.deepEqual(again.list(), presets.list());
});

test('a damaged presets file is reported and left untouched', async () => {
  await writeFile(file, '{oops');
  await assert.rejects(openPresets(file, async () => MINE), /presets\.json/);
  assert.equal(await readFile(file, 'utf8'), '{oops');
});

test('every built-in preset is something the speaker accepts, and sets the whole sound', () => {
  for (const { sound } of BUILT_IN) {
    checkSettings(sound);
    assert.deepEqual(Object.keys(sound).sort(), [...SOUND_KEYS].sort());
  }
});

test('no two built-in presets are the same', () => {
  assert.equal(new Set(BUILT_IN.map((p) => JSON.stringify(p.sound))).size, BUILT_IN.length);
});

test('presets never store the volume', async () => {
  const saved = await presets.create('Loud', { ...OTHER, volume: 90, mute: true });
  assert.deepEqual(saved.sound, OTHER);
});

test('the chosen preset shows as edited once the sound moves away from it', async () => {
  await presets.choose('movies');
  assert.deepEqual(presets.active(OTHER), { id: 'movies', edited: true });
});

test('a sound that matches another preset shows as that preset', async () => {
  await presets.choose('movies');
  assert.deepEqual(presets.active(MINE), { id: 'mine', edited: false });
});

test('saving over a preset replaces its sound', async () => {
  await presets.update('movies', { sound: OTHER });
  assert.deepEqual(presets.get('movies').sound, OTHER);
});

test('two presets with the same name stay separate', async () => {
  const a = await presets.create('Vinyl', OTHER);
  const b = await presets.create('Vinyl', MINE);
  assert.notEqual(a.id, b.id);
});

test('a new preset becomes the chosen one', async () => {
  const { id } = await presets.create('Vinyl', OTHER);
  assert.deepEqual(presets.active(OTHER), { id, edited: false });
});

test('renames a preset, trimming the name', async () => {
  await presets.update('movies', { name: '  Film night ' });
  assert.equal(presets.get('movies').name, 'Film night');
});

for (const name of ['', '   ', 'x'.repeat(41), 7]) {
  test(`refuses ${JSON.stringify(name).slice(0, 12)} as a name`, () => assert.rejects(presets.create(name, MINE), { name: 'InvalidSetting' }));
}

test('resetting a built-in preset restores its original sound and name', async () => {
  const original = structuredClone(presets.get('movies'));
  await presets.update('movies', { name: 'Changed', sound: OTHER });
  assert.equal(presets.get('movies').changed, true);
  await presets.reset('movies');
  assert.deepEqual(presets.get('movies'), original);
});

test('a preset of your own cannot be reset', async () => {
  await assert.rejects(presets.reset('mine'), { name: 'InvalidSetting' });
});

test('deletes a preset, leaving nothing chosen', async () => {
  const { id } = await presets.create('Vinyl', OTHER);
  await presets.remove(id);
  assert.equal(presets.active(OTHER), null);
  await assert.rejects(async () => presets.get(id), { name: 'NoSuchPreset' });
});

test('deleted presets stay deleted after a restart', async () => {
  await presets.remove('gaming');
  const again = await openPresets(file, async () => MINE);
  assert.ok(again.list().some((p) => p.id === 'movies'));
  assert.ok(!again.list().some((p) => p.id === 'gaming'));
});
