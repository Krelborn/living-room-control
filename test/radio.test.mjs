import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchImage } from '../lib/art.mjs';
import { createRadio, parseStations, stationId } from '../lib/radio.mjs';
import { Speaker } from '../lib/sonos.mjs';
import { RADIO_2, RADIO_4_EXTRA, favourite, startFakeSpeaker } from './fake-speaker.mjs';
import { PNG } from './fake-tv.mjs';

const LOADED = 'x-sonosapi-hls:stations%7eplayable%7e%7ebbc_radio_two%7e%7eurn%3abbc%3aradio%3anetwork%3abbc_radio_two?sid=325&flags=8488&sn=6';

// Favourites as the speaker sends them.
const listed = async (favourites) => {
  const fake = await startFakeSpeaker();
  fake.favourites = favourites;
  try { return await new Speaker(fake.host).favourites(); } finally { await fake.stop(); }
};
const stations = async (...favourites) => parseStations(await listed(favourites));
const withFavourites = (favourites) => ({ calls: 0, async favourites() { this.calls++; return favourites(); } });

test('a playing station is recognised as its favourite', () => assert.equal(stationId(LOADED), stationId(RADIO_2.uri)));

test('different stations, and the same name from another service, differ', () => {
  assert.notEqual(stationId(RADIO_2.uri), stationId(RADIO_4_EXTRA.uri));
  assert.notEqual(stationId(RADIO_2.uri), stationId(RADIO_2.uri.replace('sid=325', 'sid=254')));
});

test('a station with its own web address is told apart by all of it', () => {
  assert.notEqual(stationId('x-rincon-mp3radio://radio.example/play?id=1'), stationId('x-rincon-mp3radio://radio.example/play?id=2'));
});

test('an address with a stray % does not throw', () => assert.match(stationId('x-sonosapi-stream:100%?sid=1'), /^radio-[0-9a-f]{12}$/));

test('lists live stations, but not folders or playlists', async () => {
  const playlist = favourite('Christmas', { name: 'christmas', kind: 'object.container.playlistContainer' });
  const folder = favourite('Listen Live', { name: 'live', kind: 'object.container', type: 'shortcut' });
  const found = await stations(folder, RADIO_2, playlist, RADIO_4_EXTRA, RADIO_2);
  assert.deepEqual(found.map((s) => s.title), ['Radio 2', 'Radio 4 Extra']);
  const [{ id, uri, metadata, art }] = found;
  assert.deepEqual({ id, uri, metadata, art }, { id: stationId(RADIO_2.uri), uri: RADIO_2.uri, metadata: RADIO_2.metadata, art: RADIO_2.art });
});

test('names with & and quotes are shown as they are written', async () => {
  assert.equal((await stations(favourite('Rock & "Roll"', { name: 'rock' })))[0].title, 'Rock & "Roll"');
});

test('refuses artwork that is not https', async () => {
  for (const art of ['http://192.168.1.1/logo.png', 'file:///etc/passwd', 'nonsense', null]) {
    assert.equal((await stations(favourite('Radio 2', { name: 'two', art })))[0].art, null);
  }
});

test('keeps the last stations when favourites cannot be read', async () => {
  const radio = createRadio({ freshMs: 0 });
  const list = await listed([RADIO_2]);
  await radio.refresh(withFavourites(() => list));
  await radio.refresh(withFavourites(() => { throw new Error('no'); }));
  assert.deepEqual(radio.tiles().map((t) => t.title), ['Radio 2']);
});

test('asks for favourites once while they are fresh, even when they cannot be read', async () => {
  for (const reply of [await listed([RADIO_2]), null]) {
    const radio = createRadio();
    const speaker = withFavourites(() => { if (!reply) throw new Error('no'); return reply; });
    await radio.refresh(speaker);
    await radio.refresh(speaker);
    assert.equal(speaker.calls, 1);
  }
});

const ready = async (options) => {
  const radio = createRadio(options);
  const list = await listed([RADIO_2]);
  await radio.refresh(withFavourites(() => list));
  return radio;
};

test('stations look like the TV tiles they sit beside', async () => {
  const id = stationId(RADIO_2.uri);
  assert.deepEqual((await ready()).tiles(), [{ id, title: 'Radio 2', kind: 'radio', color: null, art: `/api/radio/art/${id}` }]);
});

test('says what is playing, whether or not it is a favourite', async () => {
  const radio = await ready();
  assert.deepEqual(radio.now({ uri: LOADED, title: 'Radio 2', playing: true }), { id: stationId(RADIO_2.uri), title: 'Radio 2', playing: true });
  assert.deepEqual(radio.now({ uri: RADIO_4_EXTRA.uri, title: 'Radio 4 Extra', playing: false }), { id: null, title: 'Radio 4 Extra', playing: false });
  assert.equal(radio.now(null), null);
});

test('refuses a station that is no longer saved', async () => {
  const radio = await ready();
  assert.equal(radio.get(stationId(RADIO_2.uri)).uri, RADIO_2.uri);
  assert.throws(() => radio.get('radio-000000000000'), { name: 'InvalidSetting', message: /no longer in your Sonos favourites/ });
});

test('fetches a logo once, checking who sent it, and tries again after a failure', async () => {
  const asked = [];
  let fail = true;
  const radio = await ready({ fetchArt: async (...args) => { asked.push(args); if (fail) throw new Error('no'); return { type: 'image/png', data: 'png' }; } });
  const id = stationId(RADIO_2.uri);
  await assert.rejects(radio.art(id));
  fail = false;
  await radio.art(id);
  assert.equal((await radio.art(id)).data, 'png');
  assert.deepEqual(asked, [[RADIO_2.art, { verify: true }], [RADIO_2.art, { verify: true }]]);
  await assert.rejects(radio.art('radio-000000000000'), { name: 'NoArt' });
});

test('the page is never sent a station address or its account details', async () => {
  const radio = await ready();
  const text = JSON.stringify([radio.tiles(), radio.now({ uri: LOADED, title: 'Radio 2', playing: true })]);
  for (const secret of ['sid=', 'SA_RINCON', 'x-sonosapi']) assert.ok(!text.includes(secret), secret);
});

test('a logo is only taken from a site that can prove who it is', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'logo-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  let server;
  try {
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    } catch { return t.skip('needs openssl'); }
    server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (_, res) => res.end(PNG));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const url = `https://localhost:${server.address().port}/logo.png`;
    assert.equal((await fetchImage(url)).type, 'image/png'); // the TV signs its own
    await assert.rejects(fetchImage(url, { verify: true }), { name: 'NoArt' });
  } finally {
    server?.close();
    await rm(dir, { recursive: true });
  }
});
