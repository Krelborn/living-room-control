import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../lib/app.mjs';
import { NoArt } from '../lib/art.mjs';
import { createLink } from '../lib/sonos.mjs';
import { RADIO_2, startFakeSpeaker } from './fake-speaker.mjs';
import { PNG, startFakeTv, until } from './fake-tv.mjs';

const TV_SOUND = 'x-sonos-htastream:RINCON_FAKE:spdif';
const MUSIC = 'x-rincon-queue:RINCON_FAKE#0';

let dir;
let speaker;
let fake;
let app;
let base;
let find;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'radio-'));
  speaker = await startFakeSpeaker();
  fake = await startFakeTv();
  find = async () => ({ host: speaker.host, room: 'Living Room', model: 'Arc Ultra' });
  app = createApp({
    link: createLink(() => find()),
    presetsFile: join(dir, 'presets.json'),
    hosts: ['127.0.0.1'],
    tv: { file: join(dir, 'tv.json'), find: async () => ({ uuid: 'tv-1', name: 'LG TV', host: 'tv' }), urlFor: () => fake.url, wake: async () => {}, retryMs: 20, offAfterMs: 60 },
    follow: { file: join(dir, 'sources.json'), settleMs: 30, retryMs: 20 },
    radio: { freshMs: 0, checkMs: 20, fetchArt: async (url) => { if (url !== RADIO_2.art) throw new NoArt('no'); return { type: 'image/png', data: PNG }; } },
  });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${app.address().port}`;
});
afterEach(async () => {
  await app.stop(); // finishes what is under way, such as giving the TV its sound back
  await fake.stop();
  await speaker.stop();
  await rm(dir, { recursive: true });
});

const send = async (method, path, body = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
};
const state = async () => (await send('GET', '/api/state')).json;
const pair = async () => { await send('POST', '/api/tv/pair'); await until(async () => (await state()).tv.current?.id === 'netflix', 'Netflix on screen'); };
const tvOff = async () => { fake.setPower('Active Standby'); await until(async () => (await state()).tv.status === 'off', 'the TV off'); };
const show = async (id) => { fake.setApp(id); await until(async () => (await state()).tv.current?.id === id, id); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const pick = (id) => send('POST', `/api/presets/${id}/apply`);
const activeIs = (id) => until(async () => { const { active } = await state(); return active?.id === id && !active.edited; }, `${id} active`);
const radioTiles = ({ tv }) => tv.strip.filter((i) => i.kind === 'radio');
const play = async (title = 'Radio 2') => send('POST', '/api/radio/play', { id: radioTiles(await state()).find((i) => i.title === title)?.id });
const onAir = async () => assert.equal((await play()).json.radio?.playing, true);

test('plays a favourite with the TV off, and leaves the TV off', async () => {
  await pair();
  await tvOff();
  const { status, json } = await play();
  assert.equal(status, 200);
  assert.deepEqual(json.radio, { id: radioTiles(json)[0].id, title: 'Radio 2', playing: true });
  assert.equal(json.state.source, 'music');
  assert.equal(json.state.station, undefined);
  await pause(80);
  assert.equal((await state()).tv.status, 'off');
});

test('stopping with the TV off leaves silence', async () => {
  await pair();
  await tvOff();
  await play();
  const { json } = await send('POST', '/api/radio/stop');
  assert.equal(json.radio.playing, false);
  assert.equal(speaker.transport, 'STOPPED');
});

test('stopping with the TV on brings its sound and preset back', async () => {
  await pair();
  await pick('movies');
  await play();
  const { json } = await send('POST', '/api/radio/stop');
  assert.deepEqual([json.state.source, json.radio], ['tv', null]);
  await activeIs('movies');
});

test('stopping when there is no radio leaves the speaker alone', async () => {
  assert.equal((await send('POST', '/api/radio/stop')).status, 200);
  assert.deepEqual(speaker.actions, []);
});

test('stations are listed before a TV is connected, and beside Live TV after', async () => {
  const before = await state();
  assert.equal(before.tv.status, 'unpaired');
  assert.deepEqual(before.tv.strip.map((i) => i.title), ['Radio 2', 'Radio 4 Extra']);
  await pair();
  const names = await until(async () => { const { strip } = (await state()).tv; return strip.length > 4 && strip.map((i) => i.title); }, 'the apps');
  assert.deepEqual(names.slice(0, 4), ['Live TV', 'Radio 2', 'Radio 4 Extra', 'Netflix']);
});

test('radio uses Music until another preset is picked, and the volume stays put', async () => {
  await pair();
  await pick('movies');
  await send('PATCH', '/api/state', { volume: 33 });
  assert.deepEqual((await play()).json.active, { id: 'music', edited: false });
  await pick('sport');
  await send('POST', '/api/radio/stop');
  await activeIs('movies');
  assert.equal((await play()).json.active.id, 'sport');
  assert.equal(speaker.values.Volume, 33);
});

test('changing station keeps changes that have not been saved', async () => {
  await play();
  await send('PATCH', '/api/state', { bass: -5 });
  const { json } = await play('Radio 4 Extra');
  assert.equal(json.radio.title, 'Radio 4 Extra');
  assert.deepEqual([json.state.bass, json.active], [-5, { id: 'music', edited: true }]);
});

test('with Music deleted, radio leaves the sound alone', async () => {
  await send('DELETE', '/api/presets/music');
  assert.equal((await play()).status, 200);
  assert.deepEqual(speaker.writes, []);
});

test('radio leaves the sound alone when presets do not follow', async () => {
  await send('PATCH', '/api/tv/follow', { on: false });
  assert.equal((await play()).json.radio.playing, true);
  assert.deepEqual(speaker.writes, []);
});

test('a preset picked once the radio has stopped is not remembered for it', async () => {
  await play();
  await send('POST', '/api/radio/stop');
  await pick('gaming');
  assert.equal((await play()).json.active.id, 'music');
});

test('picking a TV app brings the TV sound back, with its preset', async () => {
  await pair();
  await pick('movies');
  await show('com.webos.app.hdmi1');
  await onAir();
  const { json } = await send('POST', '/api/tv/open', { id: 'netflix' });
  assert.equal(json.state.source, 'tv');
  await activeIs('movies');
});

test('changing channel brings the TV sound back too', async () => {
  await pair();
  await onAir();
  assert.equal((await send('POST', '/api/tv/channel', { id: '1_3' })).json.state.source, 'tv');
});

test('other music is left playing when a TV app is picked', async () => {
  await pair();
  speaker.uri = MUSIC;
  assert.equal((await send('POST', '/api/tv/open', { id: 'youtube.leanback.v4' })).json.state.source, 'music');
  assert.equal(speaker.uri, MUSIC);
});

test('the TV coming on gets its own preset, not the radio one', async () => {
  await pair();
  await pick('movies');
  await tvOff();
  await play();
  fake.setPower('Active');
  await until(async () => (await state()).tv.status === 'on', 'the TV on');
  await pause(80);
  assert.equal((await state()).active.id, 'music');
  speaker.uri = TV_SOUND; // the speaker does this by itself
  await activeIs('movies');
  assert.equal((await state()).tv.follow.preset, 'movies');
});

// The TV's sound is put back as it was, even where no preset is remembered.
const HOME = 'com.webos.app.home';
const soundIs = (values) => until(() => Object.entries(values).every(([key, value]) => speaker.values[key] === value), JSON.stringify(values));

test('stopping puts back the sound the TV had, when nothing is remembered for what is on', async () => {
  await pair();
  await send('PATCH', '/api/state', { bass: -3 });
  await onAir();
  assert.equal(speaker.values.Bass, 1);
  const { json } = await send('POST', '/api/radio/stop');
  assert.deepEqual([json.state.bass, json.state.sub, json.active], [-3, 6, { id: 'mine', edited: true }]);
});

test('the TV home screen gets its sound back too', async () => {
  await pair();
  await show(HOME);
  await pick('movies');
  await onAir();
  assert.deepEqual((await send('POST', '/api/radio/stop')).json.active, { id: 'movies', edited: false });
});

test('the TV coming on to something with no preset is not left with the radio one', async () => {
  await pair();
  await show(HOME);
  await pick('movies');
  await tvOff();
  await onAir();
  fake.setApp('youtube.leanback.v4');
  fake.setPower('Active');
  speaker.uri = TV_SOUND;
  await activeIs('movies');
});

test('the TV gets its sound back with no page open to notice', async () => {
  await pair();
  await show(HOME);
  await pick('movies');
  await onAir();
  speaker.uri = TV_SOUND;
  await soundIs({ SubGain: 7, HeightChannelLevel: 7 });
});

// The real TV can be heard some 15 seconds before the dashboard can reach it.
test('the TV gets its sound back as soon as it is heard, before it can be reached', async () => {
  await pair();
  await show(HOME);
  await pick('movies');
  await tvOff();
  await onAir();
  speaker.uri = TV_SOUND;
  await soundIs({ SubGain: 7, HeightChannelLevel: 7 });
});

test('changes made for the radio do not follow the sound back to the TV', async () => {
  await pair();
  await pick('music');
  await onAir();
  await send('PATCH', '/api/state', { bass: -8, night: true });
  const { json } = await send('POST', '/api/radio/stop');
  assert.deepEqual([json.state.bass, json.state.night, json.active], [1, false, { id: 'music', edited: false }]);
});

test('a sound chosen after the radio has stopped is kept when the TV comes on', async () => {
  for (const [choose, active] of [[() => pick('gaming'), { id: 'gaming', edited: false }], [() => send('PATCH', '/api/state', { bass: -4 }), { id: 'music', edited: true }]]) {
    speaker.uri = TV_SOUND;
    await pick('movies');
    await onAir();
    await send('POST', '/api/radio/stop');
    await choose();
    speaker.uri = TV_SOUND;
    await pause(80);
    assert.deepEqual((await state()).active, active);
  }
});

test('a slider moved just as the TV sound returns is not undone', async () => {
  await pick('movies');
  await onAir();
  speaker.uri = TV_SOUND;
  await send('PATCH', '/api/state', { bass: -4 });
  await pause(80);
  const { state: sound } = await state();
  assert.deepEqual([sound.bass, sound.sub], [-4, 7]);
});

test('a preset deleted during the radio leaves its sound, but not its name', async () => {
  await pick('movies');
  await onAir();
  await send('DELETE', '/api/presets/movies');
  const { json } = await send('POST', '/api/radio/stop');
  speaker.uri = TV_SOUND;
  await soundIs({ SubGain: 7 });
  assert.equal((await state()).active, null);
  assert.equal(json.presets.some((p) => p.id === 'movies'), false);
});

test('a speaker that refuses the TV its old sound does not refuse everything after', async () => {
  await pick('movies');
  await onAir();
  speaker.failWrites = true;
  speaker.uri = TV_SOUND;
  assert.equal((await send('PUT', '/api/presets/gaming', { name: 'Games' })).status, 200);
});

test('tapping a station twice starts it once', async () => {
  const { id } = radioTiles(await state())[0];
  const replies = await Promise.all([1, 2].map(() => send('POST', '/api/radio/play', { id })));
  assert.deepEqual(replies.map((r) => r.json.radio.playing), [true, true]);
  assert.deepEqual(speaker.actions, ['SetAVTransportURI', 'Play']);
});

test('a station tapped while a channel is still opening keeps playing', async () => {
  await pair();
  const opening = send('POST', '/api/tv/channel', { id: '1_3' });
  await until(() => fake.app === 'com.webos.app.livetv', 'Live TV');
  await onAir();
  assert.equal((await opening).status, 200);
  await pause(50);
  assert.equal((await state()).radio.playing, true);
});

test('a deleted favourite is refused, and the TV sound carries on', async () => {
  const [{ id }] = radioTiles(await state());
  speaker.favourites = [];
  const { status, json } = await send('POST', '/api/radio/play', { id });
  assert.equal(status, 400);
  assert.match(json.error, /no longer in your Sonos favourites/);
  assert.deepEqual(speaker.actions, []);
});

test('a station the speaker refuses changes nothing', async () => {
  await pick('movies');
  speaker.failPlay = true;
  assert.equal((await play()).status, 502);
  const { radio, active, state: sound } = await state();
  assert.deepEqual([radio, active, sound.source], [null, { id: 'movies', edited: false }, 'tv']);
});

test('a station that gives up as it starts changes nothing either, and says so', async () => {
  await pick('movies');
  speaker.starting = ['TRANSITIONING', 'STOPPED'];
  const { status, json } = await play();
  assert.equal(status, 502);
  assert.match(json.error, /won't play/);
  const { radio, active, state: sound } = await state();
  assert.deepEqual([radio, active, sound.source], [null, { id: 'movies', edited: false }, 'tv']);
});

test('unreadable favourites leave everything else working', async () => {
  speaker.failBrowse = true;
  const json = await state();
  assert.deepEqual(radioTiles(json), []);
  assert.equal(json.state.volume, 20);
  assert.equal((await send('PATCH', '/api/state', { volume: 21 })).json.state.volume, 21);
});

test('a TV app still opens while the speaker is missing, and the stations stay listed', async () => {
  await pair();
  await speaker.stop();
  find = async () => null;
  const { status, json } = await send('POST', '/api/tv/open', { id: 'youtube.leanback.v4' });
  assert.equal(status, 200);
  assert.equal(fake.app, 'youtube.leanback.v4');
  assert.deepEqual([json.state, json.radio, radioTiles(json).length], [null, null, 2]);
  speaker = await startFakeSpeaker();
});

test('serves a logo as an image, and nothing for an unknown station', async () => {
  const [{ art }] = radioTiles(await state());
  const res = await fetch(base + art);
  assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('x-content-type-options')], [200, 'image/png', 'nosniff']);
  assert.equal((await fetch(`${base}/api/radio/art/radio-000000000000`)).status, 404);
});
