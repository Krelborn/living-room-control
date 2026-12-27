import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createTv, isHome, parseTv, wakePacket } from '../lib/tv.mjs';
import { startFakeTv, until } from './fake-tv.mjs';

let dir;
let file;
let fake;
let tv;
let sources;
let woken;
const found = () => ({ uuid: 'tv-1', name: 'LG TV', host: String(fake.port) });
const make = (options = {}) => createTv({
  file,
  find: async () => found(),
  urlFor: (host) => `ws://127.0.0.1:${host}`,
  wake: async (macs) => { woken.push(macs); },
  onSource: (id) => sources.push(id),
  retryMs: 20, offAfterMs: 60, pingMs: 40,
  ...options,
});
const status = (want) => until(() => tv.snapshot().status === want, `status ${want}, last ${JSON.stringify(tv.snapshot())}`);
const pairUp = async () => { await tv.start(); await tv.pair(); await status('on'); await until(() => tv.snapshot().apps.length && tv.snapshot().inputs.length, 'apps'); };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tv-'));
  file = join(dir, 'tv.json');
  fake = await startFakeTv();
  sources = [];
  woken = [];
  tv = make();
});
afterEach(async () => { await tv.stop(); await fake.stop(); await rm(dir, { recursive: true }); });

test('never contacts the TV until asked to pair', async () => {
  await tv.start();
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(tv.snapshot().status, 'unpaired');
  assert.equal(fake.registrations.length, 0);
});

test('waits for the request on the TV to be accepted', async () => {
  fake.answer = 'wait';
  await tv.start();
  await tv.pair();
  await until(() => fake.prompts === 1, 'the prompt');
  await status('asking');
  fake.accept();
  await status('on');
});

test('asks only for the permissions it uses', async () => {
  await pairUp();
  const { permissions } = fake.registrations[0].manifest;
  assert.ok(permissions.includes('LAUNCH'));
  for (const extra of ['CONTROL_AUDIO', 'CONTROL_MOUSE_AND_KEYBOARD', 'WRITE_SETTINGS', 'CONTROL_INPUT_TEXT']) assert.ok(!permissions.includes(extra), extra);
});

test('saves the key privately and never shows it', async () => {
  await pairUp();
  await until(async () => /key-1/.test(await readFile(file, 'utf8').catch(() => '')), 'the saved key');
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.ok(!JSON.stringify(tv.snapshot()).includes('key-1'));
});

test('reconnects with the saved key after a restart, without asking again', async () => {
  await pairUp();
  await until(() => readFile(file, 'utf8').catch(() => null), 'the saved key');
  await tv.stop();
  tv = make();
  await tv.start();
  await status('on');
  assert.equal(fake.prompts, 1);
});

test('a declined request leaves the TV unpaired and says why', async () => {
  fake.answer = 'decline';
  await tv.start();
  await tv.pair();
  await status('unpaired');
  assert.match(tv.snapshot().problem, /declined/i);
});

test('pressing connect twice shows only one request', async () => {
  fake.answer = 'wait';
  await tv.start();
  await Promise.all([tv.pair(), tv.pair()]);
  await tv.pair();
  await until(() => fake.prompts, 'the prompt');
  assert.equal(fake.prompts, 1);
});

test('stops, rather than prompting on the TV over and over, when the TV has forgotten the key', async () => {
  await pairUp();
  fake.keys.clear();
  fake.answer = 'wait';
  fake.drop();
  await status('unpaired');
  await new Promise((done) => setTimeout(done, 120));
  assert.equal(fake.prompts, 2);
  assert.match(tv.snapshot().problem, /connect/i);
});

test('connecting while the dashboard is still starting up is not lost', async () => {
  const starting = tv.start();
  await tv.pair();
  await starting;
  await status('on');
});

test('a garbled message from the TV is ignored', async () => {
  await pairUp();
  for (const text of ['{oops', 'null', '[]', '"x"']) fake.sendRaw(text);
  fake.setApp('com.webos.app.hdmi1');
  await until(() => tv.snapshot().current.id === 'com.webos.app.hdmi1', 'the next real message');
});

test('says so when no TV can be found', async () => {
  tv = make({ find: async () => null });
  await tv.start();
  await assert.rejects(tv.pair(), { name: 'TvUnavailable' });
  assert.equal(tv.snapshot().status, 'unpaired');
});

test('lists consoles that are plugged in but switched off, and leaves out the soundbar and empty sockets', async () => {
  await pairUp();
  assert.deepEqual(tv.snapshot().inputs.map((i) => i.title), ['Live TV', 'PlayStation 5', 'Switch2']);
});

test('lists the inputs and apps, using the names given on the TV', async () => {
  await pairUp();
  const { inputs, apps, current } = tv.snapshot();
  assert.deepEqual(inputs, [
    { id: 'com.webos.app.livetv', title: 'Live TV' },
    { id: 'com.webos.app.hdmi1', title: 'PlayStation 5' },
    { id: 'com.webos.app.hdmi3', title: 'Switch2' },
  ]);
  assert.deepEqual(apps.map((a) => a.title), ['Netflix', 'Disney+', 'YouTube']);
  assert.deepEqual(current, { id: 'netflix', title: 'Netflix', kind: 'app' });
});

test('an unplugged input is listed while it is the one on screen', async () => {
  await pairUp();
  fake.setApp('com.webos.app.hdmi4');
  await until(() => tv.snapshot().current.id === 'com.webos.app.hdmi4');
  assert.ok(tv.snapshot().inputs.some((i) => i.id === 'com.webos.app.hdmi4'));
  assert.equal(tv.snapshot().current.kind, 'input');
});

test('reports each change of what is on screen, once', async () => {
  await pairUp();
  fake.setApp('com.webos.app.hdmi1');
  fake.setApp('com.webos.app.hdmi1');
  fake.setApp('com.disney.disneyplus-prod');
  await until(() => sources.length >= 3, 'three sources');
  assert.deepEqual(sources, ['netflix', 'com.webos.app.hdmi1', 'com.disney.disneyplus-prod']);
});

for (const [state, processing] of [['Active Standby'], ['Power Off'], ['Suspend'], ['Active', 'Request Power Off']]) {
  test(`counts "${processing ?? state}" as off`, async () => {
    await pairUp();
    fake.setPower(state, processing);
    await status('off');
    assert.equal(sources.at(-1), null);
    assert.equal(tv.snapshot().current, null);
  });
}

test('a brief connection drop is not reported as the TV turning off', async () => {
  tv = make({ offAfterMs: 500 });
  await pairUp();
  fake.drop();
  await until(() => fake.registrations.length === 2, 'the reconnection');
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual(sources, ['netflix']);
});

test('a TV that disappears is reported as off, then picked up when it returns', async () => {
  await pairUp();
  const { port, keys } = fake;
  await fake.stop();
  await status('off');
  fake = await startFakeTv({ port });
  keys.forEach((k) => fake.keys.add(k));
  await status('on');
  assert.deepEqual(sources, ['netflix', null, 'netflix']);
});

test('follows the TV to a new address', async () => {
  await pairUp();
  const { keys } = fake;
  await fake.stop();
  fake = await startFakeTv();
  keys.forEach((k) => fake.keys.add(k));
  await status('off');
  await status('on');
});

test('opens an app or input', async () => {
  await pairUp();
  await tv.open('com.webos.app.hdmi1');
  await until(() => tv.snapshot().current.id === 'com.webos.app.hdmi1');
});

test('refuses to open something the TV did not list', async () => {
  await pairUp();
  await assert.rejects(tv.open('com.evil.app'), { name: 'InvalidSetting' });
  assert.ok(!fake.requests.some(([path]) => path === 'system.launcher/launch'));
});

test('plays and pauses, and refuses anything else', async () => {
  await pairUp();
  await tv.media('pause');
  await tv.media('play');
  assert.deepEqual(fake.requests.filter(([p]) => p.startsWith('media.')).map(([p]) => p), ['media.controls/pause', 'media.controls/play']);
  await assert.rejects(tv.media('rewind'), { name: 'InvalidSetting' });
});

test('turns off, then wakes over the network using the addresses the TV gave', async () => {
  await pairUp();
  await until(async () => /10:20/.test(await readFile(file, 'utf8').catch(() => '')), 'the wake addresses');
  await tv.power(false);
  await status('off');
  await tv.power(true);
  assert.deepEqual(woken, [['10:20:30:40:50:60', 'a0:b0:c0:d0:e0:f0']]);
});

test('controls are refused while the TV is off', async () => {
  await pairUp();
  fake.setPower('Active Standby');
  await status('off');
  await assert.rejects(tv.open('netflix'), { name: 'TvUnavailable' });
});

test('still follows what is on screen when the TV withholds its app list', async () => {
  fake.deny = ['com.webos.applicationManager/listLaunchPoints'];
  await tv.start();
  await tv.pair();
  await until(() => tv.snapshot().current?.id === 'netflix');
  assert.deepEqual(tv.snapshot().apps, []);
});

test('a damaged pairing file is reported and kept', async () => {
  await writeFile(file, '{oops');
  await assert.rejects(tv.start(), /tv\.json/);
});

test('forgetting the TV removes the key and disconnects', async () => {
  await pairUp();
  await tv.forget();
  assert.equal(tv.snapshot().status, 'unpaired');
  await until(() => fake.connections() === 0, 'the disconnection');
  assert.ok(!(await readFile(file, 'utf8')).includes('key-1'));
});

test('builds a wake packet: six 0xff bytes, then the address sixteen times', () => {
  const packet = wakePacket('10:20:30:40:50:60');
  assert.equal(packet.length, 102);
  assert.equal(packet.subarray(0, 6).toString('hex'), 'ffffffffffff');
  assert.equal(packet.subarray(96).toString('hex'), '102030405060');
});

test('reads the address and identity from an LG TV reply', () => {
  const reply = 'HTTP/1.1 200 OK\r\nLocation: http://10.0.0.8:1482/\r\nServer: WebOS/4.1.0 UPnP/1.0\r\nUSN: uuid:7a3e-1::urn:lge-com:service:webos-second-screen:1\r\n\r\n';
  assert.deepEqual(parseTv(reply), { host: '10.0.0.8', uuid: '7a3e-1' });
  assert.equal(parseTv(reply.replace('WebOS', 'Roku')), null);
});

test('knows the home screen is not something you watch', () => {
  assert.ok(isHome('com.webos.app.home') && isHome(''));
  assert.ok(!isHome('netflix'));
});
