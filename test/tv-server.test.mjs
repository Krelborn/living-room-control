import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../lib/app.mjs';
import { createLink } from '../lib/sonos.mjs';
import { fakeFreeview } from './fake-guide.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';
import { stamp, startFakeTv, until } from './fake-tv.mjs';

let dir;
let speaker;
let fake;
let app;
let base;
let find;
let freeview;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'both-'));
  speaker = await startFakeSpeaker();
  fake = await startFakeTv();
  freeview = fakeFreeview();
  find = async () => ({ host: speaker.host, room: 'Living Room', model: 'Arc Ultra' });
  app = createApp({
    link: createLink(() => find()),
    presetsFile: join(dir, 'presets.json'),
    hosts: ['127.0.0.1'],
    tv: { file: join(dir, 'tv.json'), find: async () => ({ uuid: 'tv-1', name: 'LG TV', host: 'tv' }), urlFor: () => fake.url, wake: async () => {}, retryMs: 20, offAfterMs: 60, liveRetryMs: 20, recheckMs: 40 },
    follow: { file: join(dir, 'sources.json'), settleMs: 30, retryMs: 20 },
    guide: { file: join(dir, 'guide.json'), fetchJson: freeview.fetchJson, retryMs: 20 },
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

test('following can be switched off', async () => {
  await pair();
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

test('sends a message without waiting for the speaker', async () => {
  await pair();
  await speaker.stop();
  assert.deepEqual(await send('POST', '/api/tv/message', { text: 'Washing finished' }), { status: 200, json: {} });
  assert.deepEqual(fake.messages, ['Washing finished']);
  assert.equal((await send('POST', '/api/tv/message', {})).status, 400);
  speaker = await startFakeSpeaker();
});

test('says why a message could not be shown', async () => {
  const unpaired = await send('POST', '/api/tv/message', { text: 'hi' });
  assert.equal(unpaired.status, 409);
  await pair();
  fake.setPower('Active Standby');
  await until(async () => (await state()).tv.status === 'off', 'the TV to go off');
  assert.deepEqual(await send('POST', '/api/tv/message', { text: 'hi' }), { status: 409, json: { error: 'The TV is not on' } });
  assert.deepEqual(fake.messages, []);
});

test('other websites cannot put messages on the TV', async () => {
  await pair();
  const res = await fetch(`${base}/api/tv/message`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://elsewhere.example' }, body: '{"text":"hi"}' });
  assert.equal(res.status, 403);
  assert.deepEqual(fake.messages, []);
});

test('asking for messages when they are already allowed does nothing', async () => {
  await pair();
  const { status, json } = await send('POST', '/api/tv/message/allow');
  assert.equal(status, 200);
  assert.equal(json.tv.messages.status, 'ready');
  assert.equal(fake.prompts, 1);
});

// What is on each channel, by when it started, in minutes from now. The TV and Freeview agree.
const MINUTE = 60_000;
const now = Math.floor(Date.now() / 1000) * 1000;
const ITV2 = { number: '6', name: 'ITV2', service: 8325 };
const ITV4 = { number: '26', name: 'ITV4', service: 8330 };
const list = (channel, ...programmes) => { freeview.programmes[channel.service] = programmes.map(([title, genre, from, minutes]) => ({ title, genre, at: now + from * MINUTE, minutes })); };
const play = ({ number, name, service }, title) => {
  const { at, minutes } = freeview.programmes[service].find((p) => p.title === title);
  fake.setChannel({ number, name, programme: { name: title, about: '', start: stamp(at), end: stamp(at + minutes * MINUTE) } });
};
const LIVE_TV = 'com.webos.app.livetv';
const FILM = ['Skyfall', 1, -30, 60];
const NEWS = ['ITV News', 2, -10, 30];
const liveTv = async (channel, title) => {
  play(channel, title);
  await show(LIVE_TV);
  await until(async () => (await state()).tv.live?.programme?.title === title, title);
};

test('a film on Live TV gets Movies and the news gets TV shows, and the volume stays put', async () => {
  list(ITV2, FILM);
  list(ITV4, NEWS);
  await pair();
  await send('PATCH', '/api/state', { volume: 33 });
  await liveTv(ITV2, 'Skyfall');
  await activeIs('movies');
  play(ITV4, 'ITV News');
  await activeIs('tv');
  assert.equal(speaker.values.Volume, 33);
});

test('the sound changes with the programme, on the same channel', async () => {
  list(ITV2, NEWS, ['Skyfall', 1, 20, 120]);
  await pair();
  await liveTv(ITV2, 'ITV News');
  await activeIs('tv');
  play(ITV2, 'Skyfall');
  await activeIs('movies');
});

test('a preset picked during a film is for films, and not for the news', async () => {
  list(ITV2, FILM);
  list(ITV4, NEWS);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await activeIs('movies');
  await send('POST', '/api/presets/night/apply');
  play(ITV4, 'ITV News');
  await activeIs('tv');
  play(ITV2, 'Skyfall');
  await activeIs('night');
});

test('a bulletin in the middle of a film changes nothing, and a preset picked during it is for films', async () => {
  list(ITV2, FILM, ['FYI Daily', 2, 30, 5], ['Skyfall 2', 1, 35, 60]);
  list(ITV4, NEWS);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await activeIs('movies');
  play(ITV2, 'FYI Daily');
  await pause(120);
  assert.equal((await state()).active.id, 'movies');
  await send('POST', '/api/presets/night/apply');
  play(ITV4, 'ITV News');
  await activeIs('tv');
  play(ITV2, 'Skyfall 2');
  await activeIs('night');
});

test('flicking past a channel does not change the sound', async () => {
  list(ITV2, FILM);
  list(ITV4, NEWS);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await activeIs('movies');
  const before = speaker.values.SubGain;
  play(ITV4, 'ITV News');
  play(ITV2, 'Skyfall');
  await pause(120);
  assert.equal(speaker.values.SubGain, before);
  assert.equal((await state()).active.id, 'movies');
});

test('the sound stays as it is when the genre is not known', async () => {
  list(ITV2, ['Shop on TV', 0, -30, 60]);
  await pair();
  await send('POST', '/api/presets/gaming/apply');
  await liveTv(ITV2, 'Shop on TV');
  await pause(120);
  const { active, tv } = await state();
  assert.deepEqual([active.id, tv.follow.preset], ['gaming', null]);
});

test('the sound stays as it is when Freeview cannot be reached, and nothing else suffers', async (t) => {
  t.mock.method(console, 'error', () => {});
  freeview.down = true;
  list(ITV2, FILM);
  await pair();
  await send('POST', '/api/presets/gaming/apply');
  await liveTv(ITV2, 'Skyfall');
  await until(() => freeview.asked.length, 'the listings to be asked for');
  await pause(120);
  const { active, tv, problem } = await state();
  assert.deepEqual([active.id, tv.live.channel, problem], ['gaming', 'ITV2', undefined]);
  await show('com.webos.app.hdmi1');
  await show('netflix');
  await activeIs('gaming');
});

test('catches up once Freeview can be reached again', async (t) => {
  t.mock.method(console, 'error', () => {});
  freeview.down = true;
  list(ITV2, FILM);
  await pair();
  await send('POST', '/api/presets/gaming/apply');
  await liveTv(ITV2, 'Skyfall');
  await until(() => freeview.asked.length, 'the listings to be asked for');
  freeview.down = false;
  await activeIs('movies');
});

test('a preset picked while Freeview cannot be reached is kept when it can, and is for that kind of programme', async (t) => {
  t.mock.method(console, 'error', () => {});
  freeview.down = true;
  list(ITV2, FILM);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await until(() => freeview.asked.length > 2, 'the listings to be asked for twice');
  await send('POST', '/api/presets/night/apply');
  freeview.down = false;
  await until(async () => (await state()).tv.follow.preset === 'night', 'Late night remembered');
  await pause(120);
  assert.equal((await state()).active.id, 'night');
});

test('a preset picked on a channel with no listings is not carried to the next channel', async () => {
  freeview.programmes[ITV4.service] = [];
  list(ITV2, FILM);
  fake.setChannel({ number: ITV4.number, name: ITV4.name, programme: { name: 'Mystery', about: '', from: -600, to: 1200 } });
  await pair();
  await show(LIVE_TV);
  await until(async () => (await state()).tv.live?.programme, 'the programme');
  await until(() => freeview.asked.length, 'the listings to be asked for');
  await send('POST', '/api/presets/night/apply');
  play(ITV2, 'Skyfall');
  await activeIs('movies');
});

test('a preset picked before it is known what is on is kept', async () => {
  let letGo;
  const held = new Promise((done) => { letGo = done; });
  freeview.hold = held;
  list(ITV2, FILM);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await until(() => freeview.asked.length, 'the listings to be asked for');
  await send('POST', '/api/presets/night/apply');
  letGo();
  await until(async () => (await state()).tv.follow.preset === 'night', 'Late night remembered');
  await pause(90);
  assert.equal((await state()).active.id, 'night');
});

test('with following off, Live TV is left alone', async () => {
  list(ITV2, FILM);
  await pair();
  await send('POST', '/api/presets/gaming/apply');
  await send('PATCH', '/api/tv/follow', { on: false });
  await liveTv(ITV2, 'Skyfall');
  await pause(120);
  assert.equal((await state()).active.id, 'gaming');
  await send('PATCH', '/api/tv/follow', { on: true });
  await activeIs('movies');
});

test('the radio is left alone when the programme changes, and the TV comes back with the right preset', async () => {
  list(ITV2, FILM, ['ITV News', 2, 30, 30]);
  await pair();
  await liveTv(ITV2, 'Skyfall');
  await activeIs('movies');
  const { id } = (await state()).tv.strip.find((i) => i.kind === 'radio');
  await send('POST', '/api/radio/play', { id });
  await activeIs('music');
  play(ITV2, 'ITV News');
  await pause(120);
  assert.equal((await state()).active.id, 'music');
  await send('POST', '/api/radio/stop');
  await activeIs('tv');
});
