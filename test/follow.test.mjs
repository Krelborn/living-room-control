import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { LIVE, createFollower } from '../lib/follow.mjs';
import { until } from './fake-tv.mjs';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const SETTLE = 30;

let dir;
let file;
let restored;
let outcome;
let follower;
const make = () => createFollower({
  file, settleMs: SETTLE, retryMs: 10, giveUpMs: 100,
  restore: async (preset, { again }) => { restored.push(again ? `${preset} again` : preset); return outcome(); },
});
const settle = () => pause(SETTLE + 25);
const watch = async (id) => { follower.source(id); await settle(); };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'follow-'));
  file = join(dir, 'sources.json');
  restored = [];
  outcome = () => true;
  follower = make();
  await follower.start();
});
afterEach(async () => { await follower.stop(); await rm(dir, { recursive: true }); });

test('brings back the preset picked for each source', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  follower.remember('gaming', true);
  await watch('netflix');
  await watch('hdmi1');
  assert.deepEqual(restored, ['movies', 'gaming']);
});

test('leaves the sound alone for a source with nothing remembered', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('youtube');
  assert.deepEqual(restored, []);
});

test('ignores sources that are only passed through', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  follower.source('netflix');
  follower.source('hdmi1');
  await settle();
  assert.deepEqual(restored, []);
});

test('flicking away and back restores just once', async () => {
  await watch('hdmi1');
  follower.remember('gaming', true);
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  restored = [];
  follower.source('netflix');
  follower.source('hdmi1');
  follower.source('netflix');
  await settle();
  assert.deepEqual(restored, ['movies']);
});

test('the home screen restores nothing, and nothing is remembered for it', async () => {
  await watch('com.webos.app.home');
  follower.remember('movies', true);
  assert.equal(follower.snapshot().preset, null);
  await watch('netflix');
  await watch('com.webos.app.home');
  assert.deepEqual(restored, []);
});

test('says when a source is unchanged, so unsaved tweaks can be kept', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('com.webos.app.home');
  await watch('netflix');
  assert.deepEqual(restored, ['movies again']);
});

test('turning the TV off and on counts as a fresh start', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  follower.source(null);
  await watch('netflix');
  assert.deepEqual(restored, ['movies']);
});

test('a restart of the dashboard keeps what was remembered and where it was', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await follower.stop();
  follower = make();
  await follower.start();
  await watch('netflix');
  assert.deepEqual(restored, ['movies again']);
});

test('does not remember a preset picked while something other than the TV is playing', async () => {
  await watch('netflix');
  follower.remember('music', false);
  assert.equal(follower.snapshot().preset, null);
});

test('a choice made while waiting to restore wins', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  follower.source('netflix');
  follower.cancel();
  await settle();
  assert.deepEqual(restored, []);
});

test('a restore already under way can tell it has been overruled', async () => {
  let stillWanted;
  await follower.stop();
  follower = createFollower({
    file, settleMs: 5, retryMs: 10, giveUpMs: 100,
    restore: async (_, { wanted }) => { follower.cancel(); stillWanted = wanted(); return true; },
  });
  await follower.start();
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  await watch('netflix');
  assert.equal(stillWanted, false);
});

test('keeps trying while the speaker is not ready', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  let tries = 0;
  outcome = () => { tries++; if (tries === 1) throw new Error('offline'); return tries === 3; };
  follower.source('netflix');
  await until(() => tries === 3, 'three tries');
  await pause(40);
  assert.equal(tries, 3);
});

test('gives up after a while', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  outcome = () => false;
  follower.source('netflix');
  await pause(220);
  const tries = restored.length;
  await pause(60);
  assert.equal(restored.length, tries);
});

test('switched off, it neither restores nor remembers', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  follower.setOn(false);
  await watch('hdmi1');
  follower.remember('gaming', true);
  await watch('netflix');
  assert.deepEqual(restored, []);
  assert.deepEqual(follower.snapshot(), { on: false, preset: 'movies' });
  await watch('hdmi1');
  assert.equal(follower.snapshot().preset, null);
});

test('switched back on, it catches up with what is on screen', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  follower.setOn(false);
  await watch('netflix');
  follower.setOn(true);
  await settle();
  assert.equal(restored.length, 1);
});

test('refuses anything but on or off', () => assert.throws(() => follower.setOn('yes'), { name: 'InvalidSetting' }));

test('radio uses Music until another preset is picked for it, and remembers that after a restart', async () => {
  assert.equal(follower.radioPreset(), 'music');
  follower.rememberRadio('sport');
  await follower.stop();
  follower = make();
  await follower.start();
  assert.equal(follower.radioPreset(), 'sport');
});

test('radio goes back to Music when its preset is deleted', () => {
  follower.rememberRadio('sport');
  follower.forgetPreset('movies');
  assert.equal(follower.radioPreset(), 'sport');
  follower.forgetPreset('sport');
  assert.equal(follower.radioPreset(), 'music');
});

test('radio has no preset, and is given none, while following is off', () => {
  follower.setOn(false);
  follower.rememberRadio('sport');
  assert.equal(follower.radioPreset(), null);
  follower.setOn(true);
  assert.equal(follower.radioPreset(), 'music');
});

test('holds on to the sound the TV had, through a restart, until it is let go', async () => {
  const sound = { bass: -3, treble: 0, loudness: true, subOn: true, sub: 6, height: 5, speech: 0, night: false };
  assert.equal(follower.held(), null);
  follower.hold({ chosen: 'mine', sound });
  follower.hold({ chosen: 'music', sound: { ...sound, bass: 1 } }); // by now that is the radio's
  await follower.stop();
  follower = make();
  await follower.start();
  assert.deepEqual(follower.held(), { chosen: 'mine', sound });
  follower.letGo();
  await follower.stop();
  follower = make();
  await follower.start();
  assert.equal(follower.held(), null);
});

test('a held sound that makes no sense is dropped', async () => {
  for (const held of ['loud', { chosen: 'mine' }, { chosen: 'mine', sound: { bass: 99 } }]) {
    await follower.stop();
    await writeFile(file, JSON.stringify({ on: true, last: null, remembered: {}, held }));
    follower = make();
    await follower.start();
    assert.equal(follower.held(), null);
  }
});

test('files from before radio still load', async () => {
  await follower.stop();
  await writeFile(file, JSON.stringify({ on: true, last: null, remembered: { netflix: 'movies' } }));
  follower = make();
  await follower.start();
  assert.equal(follower.radioPreset(), 'music');
  await watch('netflix');
  assert.deepEqual(restored, ['movies']);
});

test('looks again at what is on when the TV sound comes back', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('netflix');
  restored = [];
  follower.soundBack();
  await settle();
  assert.deepEqual(restored, ['movies again']);
});

test('the TV sound coming back means nothing while the TV is off or on its home screen', async () => {
  follower.soundBack();
  await watch('com.webos.app.home');
  follower.soundBack();
  await settle();
  assert.deepEqual(restored, []);
});

const find = async (id) => { follower.found(id); await settle(); };

test('films on Live TV start with Movies, and everything else with TV shows', async () => {
  follower.wait();
  await find(LIVE.films);
  assert.equal(follower.snapshot().preset, 'movies');
  await find(LIVE.other);
  assert.deepEqual(restored, ['movies', 'tv']);
});

test('a preset picked for one kind of programme leaves the other alone, and lasts', async () => {
  follower.wait();
  await find(LIVE.films);
  follower.remember('night', true);
  await find(LIVE.other);
  await follower.stop();
  follower = make();
  await follower.start();
  follower.wait();
  await find(LIVE.films);
  assert.deepEqual(restored, ['movies', 'tv', 'night']);
});

test('hearing again what is already known restores nothing', async () => {
  follower.wait();
  await find(LIVE.films);
  follower.found(LIVE.films);
  await find(LIVE.films);
  assert.deepEqual(restored, ['movies']);
});

test('the same kind of programme on another channel keeps unsaved tweaks', async () => {
  follower.wait();
  await find(LIVE.films);
  follower.wait();
  await find(LIVE.films);
  assert.deepEqual(restored, ['movies', 'movies again']);
});

test('restores nothing while waiting, or when there is no telling what is on', async () => {
  await watch('netflix');
  follower.remember('gaming', true);
  follower.wait();
  assert.equal(follower.waiting(), true);
  await settle();
  await find(null);
  assert.equal(follower.waiting(), false);
  assert.deepEqual(restored, []);
  follower.remember('sport', true);
  assert.equal(follower.snapshot().preset, null);
  await watch('netflix');
  assert.equal(follower.snapshot().preset, 'gaming');
});

test('a preset picked while waiting is kept, and remembered once it is known what for', async () => {
  follower.wait();
  follower.cancel();
  follower.remember('night', true);
  await find(LIVE.films);
  assert.deepEqual(restored, []);
  assert.equal(follower.snapshot().preset, 'night');
});

test('a sound control moved while waiting is kept, and nothing is remembered', async () => {
  follower.wait();
  follower.cancel();
  await find(LIVE.films);
  assert.deepEqual(restored, []);
  assert.equal(follower.snapshot().preset, 'movies');
});

test('a preset picked while waiting is not for an app opened instead', async () => {
  follower.wait();
  follower.cancel();
  follower.remember('night', true);
  await watch('netflix');
  assert.equal(follower.snapshot().preset, null);
  follower.wait();
  await find(LIVE.films);
  assert.deepEqual(restored, ['movies']);
});

test('a preset picked while waiting is not remembered if it was for music', async () => {
  follower.wait();
  follower.cancel();
  follower.remember('music', false);
  await find(LIVE.films);
  assert.equal(follower.snapshot().preset, 'movies');
});

test('Live TV goes back to its first preset when the one picked is deleted', async () => {
  follower.wait();
  await find(LIVE.films);
  follower.remember('night', true);
  follower.forgetPreset('night');
  assert.equal(follower.snapshot().preset, 'movies');
});

test('switched off, Live TV is left alone, and it catches up when switched on', async () => {
  follower.setOn(false);
  follower.wait();
  await find(LIVE.films);
  assert.deepEqual(restored, []);
  follower.setOn(true);
  await settle();
  assert.equal(restored.length, 1);
});

test('forgets a deleted preset everywhere', async () => {
  await watch('netflix');
  follower.remember('movies', true);
  await watch('hdmi1');
  follower.remember('movies', true);
  follower.forgetPreset('movies');
  await watch('netflix');
  assert.equal(follower.snapshot().preset, null);
  assert.deepEqual(restored, []);
});

test('a source with an awkward name is still only a name', async () => {
  await watch('__proto__');
  assert.equal(follower.snapshot().preset, null);
  follower.remember('movies', true);
  await watch('constructor');
  assert.equal(follower.snapshot().preset, null);
});

test('a damaged file is reported and never overwritten', async () => {
  await follower.stop();
  await writeFile(file, '{oops');
  follower = make();
  await assert.rejects(follower.start(), /sources\.json/);
  await watch('netflix');
  follower.remember('movies', true);
  await follower.stop();
  assert.equal(await readFile(file, 'utf8'), '{oops');
});
