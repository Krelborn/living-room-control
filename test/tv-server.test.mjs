import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../lib/app.mjs';
import { createLink } from '../lib/sonos.mjs';
import { fakeFreeview } from './fake-guide.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';
import { startFakeTv, until } from './fake-tv.mjs';

let dir;
let speaker;
let fake;
let app;
let base;
let find;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'both-'));
  speaker = await startFakeSpeaker();
  fake = await startFakeTv();
  find = async () => ({ host: speaker.host, room: 'Living Room', model: 'Arc Ultra' });
  app = createApp({
    link: createLink(() => find()),
    presetsFile: join(dir, 'presets.json'),
    hosts: ['127.0.0.1'],
    tv: { file: join(dir, 'tv.json'), find: async () => ({ uuid: 'tv-1', name: 'LG TV', host: 'tv' }), urlFor: () => fake.url, wake: async () => {}, retryMs: 20, offAfterMs: 60 },
    follow: { file: join(dir, 'sources.json'), settleMs: 30, retryMs: 20 },
    guide: { file: join(dir, 'guide.json'), fetchJson: fakeFreeview().fetchJson },
  });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${app.address().port}`;
});
afterEach(async () => {
  app.closeAllConnections();
  await new Promise((done) => app.close(done));
  await app.stopped;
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
const show = async (id) => { fake.setApp(id); await until(async () => (await state()).tv.current?.id === id, id); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const activeIs = (id) => until(async () => { const { active } = await state(); return active?.id === id && !active.edited; }, `${id} active`);

test('before pairing, the TV is offered but not contacted', async () => {
  const { tv } = await state();
  assert.equal(tv.status, 'unpaired');
  assert.equal(fake.registrations.length, 0);
});

test('a preset picked on Netflix comes back when Netflix does, and the volume stays put', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  assert.equal((await state()).tv.follow.preset, 'movies');
  await show('com.webos.app.hdmi1');
  await send('POST', '/api/presets/gaming/apply');
  await send('PATCH', '/api/state', { volume: 33 });
  await show('netflix');
  await activeIs('movies');
  assert.equal(speaker.values.SubGain, 7);
  assert.equal(speaker.values.Volume, 33);
  await show('com.webos.app.hdmi1');
  await activeIs('gaming');
});

test('saving a new preset remembers it too', async () => {
  await pair();
  await send('PATCH', '/api/state', { bass: -5 });
  const { json } = await send('POST', '/api/presets', { name: 'Mine' });
  assert.equal(json.tv.follow.preset, json.active.id);
});

test('unsaved tweaks survive a trip to the home screen', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  await send('PATCH', '/api/state', { bass: -5 });
  await show('com.webos.app.home');
  await show('netflix');
  await pause(90);
  assert.equal(speaker.values.Bass, -5);
});

test('moving a slider just after switching stops the restore', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  await show('com.webos.app.hdmi1');
  await send('POST', '/api/presets/gaming/apply');
  fake.setApp('netflix');
  await send('PATCH', '/api/state', { bass: -5 });
  await pause(90);
  assert.equal(speaker.values.Bass, -5);
  assert.equal(speaker.values.SubGain, 5);
});

test('changing only the volume just after switching does not stop it', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  await show('com.webos.app.hdmi1');
  await send('POST', '/api/presets/gaming/apply');
  fake.setApp('netflix');
  await send('PATCH', '/api/state', { volume: 18 });
  await activeIs('movies');
});

test('music playing on the speaker is left alone until the TV sound is back', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  await show('com.webos.app.hdmi1');
  await send('POST', '/api/presets/gaming/apply');
  speaker.uri = 'x-rincon-queue:RINCON_FAKE#0';
  await show('netflix');
  await pause(80);
  assert.equal((await state()).active.id, 'gaming');
  speaker.uri = 'x-sonos-htastream:RINCON_FAKE:spdif';
  await activeIs('movies');
});

test('a preset picked for music is not remembered for the TV app in the background', async () => {
  await pair();
  speaker.uri = 'x-rincon-queue:RINCON_FAKE#0';
  await send('POST', '/api/presets/music/apply');
  assert.equal((await state()).tv.follow.preset, null);
});

test('deleting a preset forgets it', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  assert.equal((await send('DELETE', '/api/presets/movies')).json.tv.follow.preset, null);
});

test('forgets on request, and can be switched off', async () => {
  await pair();
  await send('POST', '/api/presets/movies/apply');
  assert.equal((await send('DELETE', '/api/tv/memory')).json.tv.follow.preset, null);
  assert.equal((await send('PATCH', '/api/tv/follow', { on: false })).json.tv.follow.on, false);
});

test('opens apps, pauses and switches off from the dashboard', async () => {
  await pair();
  assert.equal((await send('POST', '/api/tv/open', { id: 'youtube.leanback.v4' })).status, 200);
  await until(() => fake.app === 'youtube.leanback.v4');
  assert.equal((await send('POST', '/api/tv/media', { action: 'pause' })).status, 200);
  assert.equal((await send('POST', '/api/tv/power', { on: false })).status, 200);
  await until(async () => (await state()).tv.status === 'off');
});

test('a TV that is off is an ordinary refusal, not a lost speaker', async () => {
  await pair();
  fake.setPower('Active Standby');
  await until(async () => (await state()).tv.status === 'off');
  assert.equal((await send('POST', '/api/tv/open', { id: 'netflix' })).status, 409);
});

test('the TV still works while the speaker is missing', async () => {
  find = async () => null;
  assert.equal((await send('POST', '/api/tv/pair')).status, 200);
  await until(async () => (await state()).tv?.current?.id === 'netflix', 'Netflix on screen');
  const { status, json } = await send('POST', '/api/tv/open', { id: 'youtube.leanback.v4' });
  assert.equal(status, 200);
  assert.equal(fake.app, 'youtube.leanback.v4');
  assert.equal(json.state, null);
  assert.match(json.problem, /speaker was not found/);
});

test('a speaker lost along the way leaves the TV working, and returns by itself', async () => {
  await pair();
  await speaker.stop();
  assert.equal((await send('POST', '/api/tv/media', { action: 'pause' })).status, 200);
  assert.equal((await state()).state, null);
  speaker = await startFakeSpeaker();
  await until(async () => (await state()).state?.volume === 20, 'the speaker');
  assert.equal((await state()).problem, undefined);
});

test('a long search for a missing speaker does not hold up the TV', { timeout: 5000 }, async () => {
  find = async () => null;
  await state();
  find = () => new Promise(() => {});
  assert.equal((await send('POST', '/api/tv/pair')).status, 200);
  await until(async () => (await state()).tv?.current?.id === 'netflix', 'Netflix on screen');
});

test('changing the sound while the speaker is missing is still refused', async () => {
  find = async () => null;
  assert.equal((await send('PATCH', '/api/state', { bass: 1 })).status, 503);
});

test('serves the artwork as an image, and nothing for an unknown app', async () => {
  await pair();
  const { art } = await until(async () => (await state()).tv.strip.find((i) => i.id === 'netflix' && i.art), 'the artwork address');
  const res = await fetch(base + art);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(`${base}/api/tv/art/com.evil.app`)).status, 404);
  assert.match((await fetch(base)).headers.get('content-security-policy'), /img-src 'self' data:/);
});

test('the pairing key and network addresses never reach the page', async () => {
  await pair();
  const text = JSON.stringify(await state());
  for (const secret of ['key-1', '10:20:30', 'uuid', 'tv-1']) assert.ok(!text.includes(secret), secret);
});

test('serves the guide, describes a programme and changes channel', async () => {
  assert.match((await send('GET', '/api/tv/guide')).json.problem, /Turn the TV on/);
  await pair();
  const { json: { channels, problem } } = await send('GET', '/api/tv/guide');
  assert.equal(problem, null);
  assert.deepEqual([channels[0].number, channels[0].name], ['1', 'BBC One']);
  const { start, end } = channels[0].programmes.at(-1);
  assert.ok(end > start);
  const about = await send('GET', `/api/tv/guide/about?channel=${channels[0].id}&start=${start}`);
  assert.match(about.json.about, /made-up/);
  assert.equal((await send('GET', '/api/tv/guide/about?channel=nope&start=1')).status, 400);
  assert.equal((await send('POST', '/api/tv/channel', { id: '1_3' })).status, 200);
  await until(async () => (await state()).tv.live?.id === '1_3', 'ITV1');
  assert.equal((await send('POST', '/api/tv/channel', { id: 'nope' })).status, 400);
});

test('presses remote buttons, even while the speaker is slow to answer', { timeout: 5000 }, async () => {
  await pair();
  assert.equal((await state()).tv.remote.status, 'ready');
  find = () => new Promise(() => {});
  await speaker.stop();
  assert.deepEqual(await send('POST', '/api/tv/button', { button: 'ok' }), { status: 200, json: {} });
  await until(() => fake.buttons[0] === 'ENTER', 'OK');
  assert.equal((await send('POST', '/api/tv/button', { button: 'EXIT' })).status, 400);
  speaker = await startFakeSpeaker();
});

test('asking for the remote when it is already allowed does nothing', async () => {
  await pair();
  assert.equal((await send('POST', '/api/tv/remote')).status, 200);
  assert.equal(fake.prompts, 1);
});
