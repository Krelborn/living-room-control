import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../lib/app.mjs';
import { createLink } from '../lib/sonos.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';
import { until } from './fake-tv.mjs';

let dir;
let speaker;
let app;
let port;
let names;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stop-'));
  speaker = await startFakeSpeaker();
  names = ['127.0.0.1'];
  app = createApp({
    link: createLink(async () => ({ host: speaker.host, room: 'Living Room', model: 'Arc Ultra' })),
    presetsFile: join(dir, 'presets.json'),
    hosts: () => names,
  });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  port = app.address().port;
});
afterEach(async () => { await app.stop(); await speaker.stop(); await rm(dir, { recursive: true }); });

const send = (method, path, { body, host = `127.0.0.1:${port}` } = {}) => new Promise((resolve, reject) => {
  const req = request({ port, host: '127.0.0.1', method, path, headers: { host, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  req.end(body && JSON.stringify(body));
});

test('a preset being chosen when it is told to stop is finished and saved', async () => {
  await send('GET', '/api/state');
  const choosing = send('POST', '/api/presets/night/apply', { body: {} });
  await until(() => speaker.writes.length, 'the first change to reach the speaker');
  await app.stop();
  assert.equal(await choosing, 200);
  assert.equal(JSON.parse(await readFile(join(dir, 'presets.json'), 'utf8')).chosen, 'night');
});

test('stopping does not wait for an open page', async () => {
  await fetch(`http://127.0.0.1:${port}/api/state`); // keeps its connection open
  const started = performance.now();
  await app.stop();
  assert.ok(performance.now() - started < 1500);
});

test('stopping twice is harmless', async () => {
  await Promise.all([app.stop(), app.stop()]);
});

test('recognises an address the computer gains after starting, such as when the network comes up late', async () => {
  assert.equal(await send('GET', '/', { host: '10.0.0.5:8420' }), 403);
  names = [...names, '10.0.0.5'];
  assert.equal(await send('GET', '/', { host: '10.0.0.5:8420' }), 200);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`the program stops cleanly on ${signal}`, async () => {
    const child = spawn(process.execPath, ['test/demo.mjs'], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((done) => child.stdout.once('data', done));
    child.kill(signal);
    const [code, by] = await new Promise((done) => child.on('exit', (...how) => done(how)));
    assert.deepEqual([code, by], [0, null]);
  });
}
