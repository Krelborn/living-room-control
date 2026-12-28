import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../lib/app.mjs';
import { createLink } from '../lib/sonos.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';

let fake;
let dir;
let app;
let port;
beforeEach(async () => {
  fake = await startFakeSpeaker();
  dir = await mkdtemp(join(tmpdir(), 'dash-'));
  const link = createLink(async () => ({ host: fake.host, room: 'Living Room', model: 'Arc Ultra' }));
  app = createApp({ link, presetsFile: join(dir, 'presets.json'), hosts: ['localhost', '127.0.0.1'] });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  port = app.address().port;
});
afterEach(async () => {
  app.closeAllConnections();
  await new Promise((done) => app.close(done));
  await fake.stop().catch(() => {});
  await rm(dir, { recursive: true });
});

// node:http rather than fetch, so the Host and Origin headers can be forged.
const send = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
  const req = request({ port, host: '127.0.0.1', method, path, headers: { 'content-type': 'application/json', ...headers } }, async (res) => {
    let text = '';
    for await (const chunk of res) text += chunk;
    const json = res.headers['content-type']?.includes('json') ? JSON.parse(text) : null;
    resolve({ status: res.statusCode, type: res.headers['content-type'], policy: res.headers['content-security-policy'], text, json });
  });
  req.on('error', reject);
  req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
});

test('serves the dashboard page', async () => {
  const { status, type } = await send('GET', '/');
  assert.equal(status, 200);
  assert.match(type, /text\/html/);
});

test('serves what a phone needs to put the dashboard on its home screen', async () => {
  const icon = await send('GET', '/icon.png');
  assert.deepEqual([icon.status, icon.type], [200, 'image/png']);
  const manifest = await send('GET', '/manifest.webmanifest');
  assert.deepEqual([manifest.status, manifest.type], [200, 'application/manifest+json']);
  assert.equal(manifest.json.display, 'standalone');
  assert.equal(manifest.json.icons[0].src, '/icon.png');
  assert.match((await send('GET', '/')).policy, /manifest-src 'self'/);
  assert.equal((await send('GET', '/index.html')).status, 404);
});

test('state carries the speaker, its settings, the presets and the active one', async () => {
  const { json } = await send('GET', '/api/state');
  assert.deepEqual(json.speaker, { room: 'Living Room', model: 'Arc Ultra' });
  assert.equal(json.state.volume, 20);
  assert.equal(json.presets[0].name, 'My settings');
  assert.deepEqual(json.active, { id: 'mine', edited: false });
});

test('changing a control reaches the speaker and comes back in the reply', async () => {
  const { json } = await send('PATCH', '/api/state', { volume: 31 });
  assert.equal(fake.values.Volume, 31);
  assert.equal(json.state.volume, 31);
});

test('an impossible value is refused before it reaches the speaker', async () => {
  const { status, json } = await send('PATCH', '/api/state', { volume: 400 });
  assert.equal(status, 400);
  assert.match(json.error, /volume/);
  assert.deepEqual(fake.writes, []);
});

for (const body of ['{nope', 'null', '[1]', '"x"']) {
  test(`refuses the body ${body}`, async () => assert.equal((await send('PATCH', '/api/state', body)).status, 400));
}

test('applying a preset changes the sound but never the volume or mute', async () => {
  const { json } = await send('POST', '/api/presets/night/apply', {});
  assert.equal(fake.values.NightMode, 1);
  assert.deepEqual(json.active, { id: 'night', edited: false });
  assert.ok(!fake.writes.some(([name]) => name === 'Volume' || name === 'Mute'));
});

test('a preset that fails to apply is not shown as chosen', async () => {
  await send('GET', '/api/state');
  fake.failWrites = true;
  assert.equal((await send('POST', '/api/presets/night/apply', {})).status, 502);
  fake.failWrites = false;
  assert.equal((await send('GET', '/api/state')).json.active.id, 'mine');
});

test('saves the current sound as a new preset', async () => {
  await send('PATCH', '/api/state', { bass: -9 });
  const { json } = await send('POST', '/api/presets', { name: 'Vinyl' });
  const saved = json.presets.find((p) => p.name === 'Vinyl');
  assert.equal(saved.sound.bass, -9);
  assert.equal(json.active.id, saved.id);
});

test('saves the current sound over an existing preset', async () => {
  await send('POST', '/api/presets/movies/apply', {});
  await send('PATCH', '/api/state', { bass: -9 });
  const { json } = await send('PUT', '/api/presets/movies', { saveCurrent: true });
  assert.equal(json.presets.find((p) => p.id === 'movies').sound.bass, -9);
  assert.deepEqual(json.active, { id: 'movies', edited: false });
});

test('renames, resets and deletes presets', async () => {
  const name = (json) => json.presets.find((p) => p.id === 'movies')?.name;
  assert.equal(name((await send('PUT', '/api/presets/movies', { name: 'Film' })).json), 'Film');
  assert.equal(name((await send('POST', '/api/presets/movies/reset', {})).json), 'Movies');
  assert.equal(name((await send('DELETE', '/api/presets/movies')).json), undefined);
});

test('an unknown preset or address is a 404', async () => {
  assert.equal((await send('POST', '/api/presets/nope/apply', {})).status, 404);
  assert.equal((await send('GET', '/etc/passwd')).status, 404);
});

test('says so when the speaker cannot be reached', async () => {
  await fake.stop();
  const { status, json } = await send('GET', '/api/state');
  assert.equal(status, 503);
  assert.match(json.error, /not answering/);
});

test('refuses a page on another site that points its own name at this computer', async () => {
  assert.equal((await send('GET', '/api/state', undefined, { host: `evil.example:${port}` })).status, 403);
});

test('refuses changes sent from another site', async () => {
  const { status } = await send('PATCH', '/api/state', { volume: 90 }, { origin: 'https://evil.example' });
  assert.equal(status, 403);
  assert.deepEqual(fake.writes, []);
});

test('accepts changes sent from the dashboard itself', async () => {
  const { status } = await send('PATCH', '/api/state', { volume: 21 }, { host: `localhost:${port}`, origin: `http://localhost:${port}` });
  assert.equal(status, 200);
});

test('refuses changes that are not JSON, which other sites can send without asking', async () => {
  assert.equal((await send('PATCH', '/api/state', { volume: 90 }, { 'content-type': 'text/plain' })).status, 415);
});

test('a control moved while a preset is being applied is not lost', async () => {
  await Promise.all([send('POST', '/api/presets/movies/apply', {}), send('PATCH', '/api/state', { bass: -8 })]);
  assert.equal(fake.writes.filter(([name]) => name === 'Bass').at(-1)[1], fake.values.Bass);
  const names = fake.writes.map(([name]) => name);
  assert.ok(names.lastIndexOf('Bass') === 0 || names.lastIndexOf('Bass') === names.length - 1, 'writes were interleaved');
});
