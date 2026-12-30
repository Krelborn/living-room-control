import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createTv, isHome, parseTv, wakePacket } from '../lib/tv.mjs';
import { PNG, startFakeTv, until } from './fake-tv.mjs';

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
  retryMs: 20, offAfterMs: 60, pingMs: 5000, rolloverMs: 20, liveRetryMs: 15, guideRetryMs: 2000,
  ...options,
});
const status = (want) => until(() => tv.snapshot().status === want, `status ${want}, last ${JSON.stringify(tv.snapshot())}`);
const pairUp = async () => { await tv.start(); await tv.pair(); await status('on'); await until(() => tv.snapshot().strip.length === 9, 'the tiles'); };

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
  assert.ok(permissions.includes('LAUNCH') && permissions.includes('READ_CURRENT_CHANNEL'));
  assert.ok(permissions.includes('CONTROL_MOUSE_AND_KEYBOARD') && permissions.includes('WRITE_NOTIFICATION_TOAST'));
  for (const extra of ['CONTROL_AUDIO', 'WRITE_SETTINGS', 'CONTROL_INPUT_TEXT']) assert.ok(!permissions.includes(extra), extra);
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

const titles = (items) => items.map((i) => i.title);

test('puts the main tiles in the chosen order, and everything else under more', async () => {
  await pairUp();
  assert.deepEqual(titles(tv.snapshot().strip), ['Live TV', 'Netflix', 'YouTube', 'Disney+', 'Prime Video', 'Apple TV', 'HBO Max', 'Switch 2', 'PlayStation 5']);
  assert.deepEqual(titles(tv.snapshot().more), ['LG Channels', 'Explore Freeview Play']);
});

test('shows the tiles chosen in the file', async () => {
  const tilesFile = join(dir, 'tiles.json');
  await writeFile(tilesFile, '["YouTube", "PlayStation 5"]');
  tv = make({ tilesFile });
  await tv.start();
  await tv.pair();
  await until(() => tv.snapshot().strip.length === 2, 'the tiles');
  assert.deepEqual(titles(tv.snapshot().strip), ['YouTube', 'PlayStation 5']);
  assert.ok(titles(tv.snapshot().more).includes('Netflix'));
});

test('leaves out the soundbar and empty sockets, but keeps a console in standby', async () => {
  await pairUp();
  const all = titles([...tv.snapshot().strip, ...tv.snapshot().more]);
  assert.ok(all.includes('Switch 2'));
  assert.ok(!all.includes('Arc Ultra') && !all.includes('HDMI 4'));
});

test('says what is on screen', async () => {
  await pairUp();
  assert.deepEqual(tv.snapshot().current, { id: 'netflix', title: 'Netflix', kind: 'app' });
  fake.setApp('com.webos.app.hdmi3');
  await until(() => tv.snapshot().current.id === 'com.webos.app.hdmi3');
  assert.deepEqual(tv.snapshot().current, { id: 'com.webos.app.hdmi3', title: 'Switch 2', kind: 'input' });
});

test('an empty socket is listed while it is the one on screen', async () => {
  await pairUp();
  fake.setApp('com.webos.app.hdmi4');
  await until(() => titles(tv.snapshot().more).includes('HDMI 4'), 'HDMI 4');
});

test('gives each tile its colour, and artwork where the TV has some', async () => {
  await pairUp();
  const { strip } = tv.snapshot();
  const netflix = strip.find((i) => i.id === 'netflix');
  assert.equal(netflix.color, '#ffffff');
  assert.match(netflix.art, /^\/api\/tv\/art\/netflix\?v=\w+$/);
  assert.equal(strip.find((i) => i.title === 'PlayStation 5').art, null);
});

test('fetches artwork from the TV once, then keeps it', async () => {
  await pairUp();
  assert.deepEqual(await tv.art('netflix'), { type: 'image/png', data: PNG });
  await Promise.all([tv.art('netflix'), tv.art('netflix')]);
  assert.equal(fake.artRequests.length, 1);
});

test('has no artwork for something the TV did not list', async () => {
  await pairUp();
  await assert.rejects(tv.art('com.evil.app'), { name: 'NoArt' });
  assert.equal(fake.artRequests.length, 0);
});

test('refuses artwork that is not an image, and tries again next time', async () => {
  await pairUp();
  fake.art = () => Buffer.from('<script>alert(1)</script>');
  await assert.rejects(tv.art('netflix'), { name: 'NoArt' });
  fake.art = () => PNG;
  assert.equal((await tv.art('netflix')).type, 'image/png');
});

test('only fetches artwork from the TV itself', async () => {
  await fake.stop();
  const elsewhere = [{ id: 'netflix', title: 'Netflix', largeIcon: 'http://localhost:1/x.png' }, { id: 'amazon', title: 'Prime Video', largeIcon: 'file:///etc/passwd' }];
  fake = await startFakeTv({ apps: elsewhere });
  await tv.start();
  await tv.pair();
  await until(() => tv.snapshot().strip.some((i) => i.id === 'netflix'), 'Netflix');
  for (const { id } of elsewhere) {
    assert.equal(tv.snapshot().strip.find((i) => i.id === id).art, null);
    await assert.rejects(tv.art(id), { name: 'NoArt' });
  }
});

test('ignores a colour that is not a plain colour', async () => {
  await fake.stop();
  fake = await startFakeTv({ apps: [{ id: 'netflix', title: 'Netflix', iconColor: 'red;background:url(//evil)' }] });
  await tv.start();
  await tv.pair();
  await until(() => tv.snapshot().strip.some((i) => i.id === 'netflix'), 'Netflix');
  assert.equal(tv.snapshot().strip.find((i) => i.id === 'netflix').color, null);
});

const LIVE = 'com.webos.app.livetv';
const watchLive = async () => { fake.app = LIVE; await tv.start(); await tv.pair(); await until(() => tv.snapshot().live, 'the channel'); };

test('says which channel and programme are on', async () => {
  await watchLive();
  const { channel, number, programme } = await until(() => tv.snapshot().live?.programme && tv.snapshot().live, 'the programme');
  assert.deepEqual([channel, number, programme.title, programme.about], ['BBC One', '101', 'Call the Midwife', '3/3. Poplar comes together.']);
  assert.ok(Math.abs(new Date(programme.start) - (Date.now() - 1_800_000)) < 5000);
  assert.ok(Math.abs(new Date(programme.end) - (Date.now() + 1_800_000)) < 5000);
});

test('says nothing about channels in an app, and picks them up again afterwards', async () => {
  await pairUp();
  assert.equal(tv.snapshot().live, null);
  fake.setApp(LIVE);
  await until(() => tv.snapshot().live?.programme, 'the programme');
  fake.setApp('netflix');
  await until(() => tv.snapshot().live === null, 'no channel');
  fake.channel = { name: 'BBC TWO HD', number: '102', programme: { name: 'University Challenge', about: '', from: -60, to: 60 } };
  fake.setApp(LIVE);
  await until(() => tv.snapshot().live?.programme?.title === 'University Challenge', 'the new channel');
  assert.equal(tv.snapshot().live.channel, 'BBC Two');
});

test('still follows channel changes after a trip to an app', async () => {
  await watchLive();
  fake.setApp('netflix');
  await until(() => tv.snapshot().live === null, 'no channel');
  fake.setApp(LIVE);
  await until(() => tv.snapshot().live?.programme, 'the programme');
  await new Promise((done) => setTimeout(done, 150));
  fake.setChannel({ name: 'BBC TWO HD', number: '102', programme: { name: 'University Challenge', about: '', from: -60, to: 60 } });
  await until(() => tv.snapshot().live.programme?.title === 'University Challenge', 'the new channel');
});

test('notices a channel change the TV never announced', async () => {
  tv = make({ recheckMs: 60 });
  await watchLive();
  await until(() => tv.snapshot().live.programme, 'the programme');
  fake.setChannel({ name: 'BBC TWO HD', number: '102', unannounced: true, programme: { name: 'University Challenge', about: '', from: -60, to: 60 } });
  await until(() => tv.snapshot().live.programme?.title === 'University Challenge', 'the new channel');
  assert.equal(tv.snapshot().live.channel, 'BBC Two');
});

test('keeps showing a programme that is still on when the TV refuses to repeat it', async () => {
  await watchLive();
  await until(() => tv.snapshot().live.programme, 'the programme');
  fake.setApp('netflix');
  await until(() => tv.snapshot().live === null, 'no channel');
  fake.deny = ['tv/getChannelCurrentProgramInfo'];
  fake.setApp(LIVE);
  await until(() => tv.snapshot().live, 'the channel');
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(tv.snapshot().live.programme?.title, 'Call the Midwife');
});

test('drops a programme that finished long ago', async () => {
  fake.channel = { ...fake.channel, programme: { name: 'Old', about: '', from: -7200, to: -3600 } };
  await watchLive();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(tv.snapshot().live.programme, null);
});

test('takes the channel from the programme when the TV only answers for that', async () => {
  await watchLive();
  fake.setApp('netflix');
  await until(() => tv.snapshot().live === null, 'no channel');
  fake.deny = ['tv/getCurrentChannel'];
  fake.channel = { name: 'BBC TWO HD', number: '102', programme: { name: 'University Challenge', about: '', from: -60, to: 60 } };
  fake.setApp(LIVE);
  await until(() => tv.snapshot().live?.programme?.title === 'University Challenge', 'the programme');
  assert.deepEqual([tv.snapshot().live.channel, tv.snapshot().live.number], ['BBC Two', '102']);
});

test('never shows the last channel\'s programme against a new channel', async () => {
  await watchLive();
  await until(() => tv.snapshot().live.programme, 'the programme');
  fake.setChannel({ name: '5 HD', number: '105', slow: true, programme: { name: 'News', about: '', from: -60, to: 60 } });
  await until(() => tv.snapshot().live.channel === '5', 'the new channel');
  assert.notEqual(tv.snapshot().live.programme?.title, 'Call the Midwife');
});

test('moves on to the next programme when one ends', async () => {
  fake.channel = { name: 'ITV1 HD', number: '103', programme: { name: 'First', about: '', from: -60, to: 1 } };
  await watchLive();
  await until(() => tv.snapshot().live.programme?.title === 'First', 'the first programme');
  fake.channel = { ...fake.channel, programme: { name: 'Second', about: '', from: 0, to: 60 } };
  await until(() => tv.snapshot().live.programme?.title === 'Second', 'the second programme', 3000);
});

test('shows just the channel when there is no guide for it', async () => {
  fake.channel = { name: 'Local TV', number: '7', programme: null };
  await watchLive();
  assert.deepEqual(tv.snapshot().live, { id: '1_7', channel: 'Local TV', number: '7', programme: null });
});

test('finds the programme after leaving a channel that had no guide', async () => {
  fake.channel = { name: 'Local TV', number: '7', programme: null };
  await watchLive();
  fake.setChannel({ name: 'ITV1 HD', number: '103', programme: { name: 'Vera', about: '', from: -60, to: 60 } });
  await until(() => tv.snapshot().live.programme?.title === 'Vera', 'the programme');
});

test('tries again when the guide is briefly unavailable', async () => {
  fake.channel = { name: 'ITV1 HD', number: '103', programme: null };
  await watchLive();
  fake.channel = { ...fake.channel, programme: { name: 'Vera', about: '', from: -60, to: 60 } };
  await until(() => tv.snapshot().live.programme?.title === 'Vera', 'the programme');
});

test('copes with a programme that has no usable times', async () => {
  fake.channel = { name: 'BBC FOUR HD', number: '107', programme: { name: 'Odd', about: '', start: 'soon', end: '' } };
  await watchLive();
  const { programme } = await until(() => tv.snapshot().live.programme && tv.snapshot().live, 'the programme');
  assert.deepEqual([programme.title, programme.start, programme.end], ['Odd', null, null]);
});

test('works without channel details when the TV withholds them', async () => {
  fake.deny = ['tv/getCurrentChannel', 'tv/getChannelCurrentProgramInfo'];
  fake.app = LIVE;
  await tv.start();
  await tv.pair();
  await until(() => tv.snapshot().current?.id === LIVE, 'Live TV');
  assert.equal(tv.snapshot().live, null);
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
  assert.ok(!tv.snapshot().strip.some((i) => i.id === 'amazon'));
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

test('lists the Freeview channels in order, without radio, satellite or hidden ones', async () => {
  await tv.start(); await tv.pair(); await until(() => tv.snapshot().status === 'on', 'the TV');
  const list = await tv.channels();
  assert.deepEqual(list.slice(0, 2).map((c) => c.number), ['1', '2']);
  assert.deepEqual(list.at(-1), { id: '1_231', number: '231', name: 'BBC News', hd: false, serviceId: '4415' });
  assert.ok(!list.some((c) => ['704', '105', '300'].includes(c.number)));
  await tv.channels();
  assert.equal(fake.requests.filter(([path]) => path === 'tv/getChannelList').length, 1);
});

test('changes channel, and says which it is on', async () => {
  await watchLive();
  await tv.tune('1_2');
  await until(() => tv.snapshot().live?.id === '1_2', 'the new channel');
});

test('opens Live TV first when something else is on', async () => {
  await tv.start(); await tv.pair(); await until(() => tv.snapshot().current?.id === 'netflix', 'Netflix');
  await tv.tune('1_3');
  await until(() => tv.snapshot().live?.id === '1_3', 'the channel');
});

test('the last of two quick choices wins while Live TV opens', async () => {
  await tv.start(); await tv.pair(); await until(() => tv.snapshot().current?.id === 'netflix', 'Netflix');
  await Promise.all([tv.tune('1_3'), tv.tune('1_4')]);
  await until(() => tv.snapshot().live?.id === '1_4', 'the last choice');
  assert.deepEqual(fake.requests.filter(([path]) => path === 'tv/openChannel').map(([, p]) => p.channelId), ['1_4']);
});

test('refuses a channel the TV lacks, and any channel while it is off', async () => {
  await watchLive();
  await assert.rejects(tv.tune('7_105'), { name: 'InvalidSetting' });
  fake.setPower('Active Standby');
  await until(() => tv.snapshot().status === 'off', 'the TV to go off');
  await assert.rejects(tv.tune('1_1'), { name: 'TvUnavailable' });
  assert.equal(await tv.channels(), null);
});

// A TV paired before the remote was added.
const OLD = { uuid: 'tv-1', name: 'LG TV', key: 'old-key' };
const pairedBefore = async () => {
  await writeFile(file, JSON.stringify({ ...OLD, host: String(fake.port) }));
  fake.keys.add(OLD.key);
  fake.grants.set(OLD.key, ['LAUNCH']);
  await tv.start();
  await status('on');
};
const remote = (want) => until(() => tv.snapshot().remote.status === want, `remote ${want}, last ${JSON.stringify(tv.snapshot().remote)}`);
const savedKey = async () => JSON.parse(await readFile(file, 'utf8')).key;

test('presses remote buttons in order, over one connection', async () => {
  await pairUp();
  assert.deepEqual(tv.snapshot().remote, { status: 'ready', problem: null });
  await Promise.all(['up', 'down', 'left', 'right', 'ok', 'back', 'home'].map((b) => tv.press(b)));
  await until(() => fake.buttons.length === 7, 'the buttons');
  assert.deepEqual(fake.buttons, ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'BACK', 'HOME']);
  assert.equal(fake.pointers.size, 1);
});

test('refuses unknown buttons, and any button while the TV is off', async () => {
  await pairUp();
  for (const bad of ['POWER', 'up\n', 'constructor', undefined]) await assert.rejects(tv.press(bad), { name: 'InvalidSetting' });
  fake.setPower('Active Standby');
  await status('off');
  await assert.rejects(tv.press('up'), { name: 'TvUnavailable' });
  assert.deepEqual(fake.buttons, []);
});

test('opens the remote again after the TV drops it or is switched off', async () => {
  await pairUp();
  await tv.press('up');
  await until(() => fake.buttons.length === 1, 'up');
  for (const ws of fake.pointers) ws.terminate();
  await until(() => fake.pointers.size === 0);
  await new Promise((done) => setTimeout(done, 20));
  await tv.press('down');
  await until(() => fake.buttons.length === 2, 'down');
  fake.setPower('Active Standby');
  await status('off');
  await until(() => fake.pointers.size === 0, 'the remote to close');
  fake.setPower('Active');
  await status('on');
  await tv.press('ok');
  await until(() => fake.buttons.at(-1) === 'ENTER', 'ok');
});

test('only opens the remote at the address of the TV', async () => {
  await pairUp();
  fake.pointerUrl = `ws://localhost:${fake.port}/resources/abc123/netinput.pointer.sock`;
  await assert.rejects(tv.press('up'), { name: 'TvUnavailable' });
  assert.equal(fake.pointers.size, 0);
});

test('stopping closes the remote', async () => {
  await pairUp();
  await tv.press('up');
  await tv.stop();
  await until(() => fake.connections() === 0, 'everything to close');
});

test('a TV paired before the remote keeps working, and is not asked for more by itself', async () => {
  await pairedBefore();
  assert.deepEqual(tv.snapshot().remote, { status: 'needed', problem: null });
  assert.ok(!fake.registrations[0].manifest.permissions.includes('CONTROL_MOUSE_AND_KEYBOARD'));
  await assert.rejects(tv.press('up'), { name: 'TvUnavailable' });
  assert.equal(fake.prompts, 0);
  assert.equal(tv.snapshot().status, 'on');
});

test('allowing the remote swaps to a new key, still knows what is on, and lasts', async () => {
  fake.app = 'com.webos.app.livetv';
  await pairedBefore();
  await until(() => tv.snapshot().live?.programme, 'the programme');
  fake.answer = 'wait';
  await Promise.all([tv.allow('remote'), tv.allow('remote')]);
  await until(() => fake.prompts, 'the request');
  assert.equal(tv.snapshot().remote.status, 'asking');
  assert.equal(tv.snapshot().status, 'on');
  await tv.media('pause');
  fake.accept();
  await remote('ready');
  assert.equal(fake.prompts, 1);
  await until(() => tv.press('up').then(() => true, () => false), 'a press');
  await until(async () => (await savedKey()) === 'key-2', 'the new key');
  await until(() => fake.connections() === 2, 'the old connections to close');
  fake.setChannel({ name: 'ITV1', number: '3', programme: { name: 'News', about: '', from: -60, to: 600 } });
  await until(() => tv.snapshot().live?.programme?.title === 'News', 'the next programme');
  assert.ok(sources.every((s) => s === 'com.webos.app.livetv'), sources.join());

  await tv.stop();
  tv = make();
  await tv.start();
  await status('on');
  await tv.press('ok');
  assert.equal(fake.prompts, 1);
});

test('declining the remote leaves everything else as it was', async () => {
  await pairedBefore();
  fake.answer = 'decline';
  await tv.allow('remote');
  await remote('needed');
  assert.match(tv.snapshot().remote.problem, /declined/i);
  assert.equal(tv.snapshot().status, 'on');
  assert.equal(await savedKey(), OLD.key);
  await tv.media('pause');
  fake.answer = 'accept';
  await tv.allow('remote');
  await remote('ready');
  assert.equal(tv.snapshot().remote.problem, null);
});

test('gives up on a request nobody answers', async () => {
  tv = make({ allowMs: 40 });
  await pairedBefore();
  fake.answer = 'wait';
  await tv.allow('remote');
  await remote('needed');
  assert.match(tv.snapshot().remote.problem, /timed out/i);
  assert.equal(await savedKey(), OLD.key);
});

test('disconnecting while a request waits cannot pair the TV again', async () => {
  await pairedBefore();
  fake.answer = 'wait';
  await tv.allow('remote');
  await until(() => fake.prompts, 'the request');
  await tv.forget();
  fake.accept();
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(tv.snapshot().status, 'unpaired');
  await until(() => fake.connections() === 0, 'everything to close');
});

test('the remote can only be asked for while the TV is on', async () => {
  await pairedBefore();
  fake.setPower('Active Standby');
  await status('off');
  await assert.rejects(tv.allow('remote'), { name: 'TvUnavailable' });
  assert.equal(fake.prompts, 0);
});

test('asks again if the TV takes the permission away', async () => {
  await pairUp();
  fake.deny.push('com.webos.service.networkinput/getPointerInputSocket');
  await assert.rejects(tv.press('up'), /allow/i);
  assert.equal(tv.snapshot().remote.status, 'needed');
  assert.equal(tv.snapshot().status, 'on');
});

// A TV that allowed the remote before messages were added.
const allowedRemote = async () => {
  await writeFile(file, JSON.stringify({ ...OLD, host: String(fake.port), remote: true }));
  fake.keys.add(OLD.key);
  fake.grants.set(OLD.key, ['LAUNCH', 'CONTROL_MOUSE_AND_KEYBOARD']);
  await tv.start();
  await status('on');
};
const messages = (want) => until(() => tv.snapshot().messages.status === want, `messages ${want}, last ${JSON.stringify(tv.snapshot().messages)}`);

test('shows a message, on one line', async () => {
  await pairUp();
  assert.deepEqual(tv.snapshot().messages, { status: 'ready', problem: null });
  await tv.message("  Dinner's\n ready 🍝 ");
  await tv.message('x'.repeat(80));
  assert.deepEqual(fake.messages, ["Dinner's ready 🍝", 'x'.repeat(80)]);
});

test('refuses an empty or long message, and any message while the TV is off', async () => {
  await pairUp();
  for (const bad of ['', ' \n ', 'x'.repeat(81), undefined, 7, ['hi']]) await assert.rejects(tv.message(bad), { name: 'InvalidSetting' });
  fake.setPower('Active Standby');
  await status('off');
  await assert.rejects(tv.message('hi'), { name: 'TvUnavailable', message: /not on/ });
  assert.deepEqual(fake.messages, []);
});

test('a TV that only allows the remote keeps it, and is not asked about messages by itself', async () => {
  await allowedRemote();
  assert.deepEqual(tv.snapshot().messages, { status: 'needed', problem: null });
  const { permissions } = fake.registrations[0].manifest;
  assert.ok(permissions.includes('CONTROL_MOUSE_AND_KEYBOARD') && !permissions.includes('WRITE_NOTIFICATION_TOAST'));
  await assert.rejects(tv.message('hi'), /allow/i);
  assert.equal(fake.prompts, 0);
  assert.deepEqual(fake.messages, []);
});

test('the remote works before, during and after allowing messages, and both last', async () => {
  await allowedRemote();
  fake.answer = 'wait';
  await tv.allow('messages');
  await until(() => fake.prompts, 'the request');
  assert.equal(tv.snapshot().messages.status, 'asking');
  assert.equal(tv.snapshot().remote.status, 'ready');
  await tv.press('up');
  fake.accept();
  await messages('ready');
  await until(() => tv.message('hi').then(() => true, () => false), 'a message');
  await tv.press('ok');
  await until(async () => (await savedKey()) === 'key-2', 'the new key');

  await tv.stop();
  tv = make();
  await tv.start();
  await status('on');
  await tv.message('again');
  await tv.press('back');
  assert.deepEqual(fake.messages, ['hi', 'again']);
  assert.equal(fake.prompts, 1);
});

test('one request covers the remote and messages', async () => {
  await pairedBefore();
  await tv.allow('remote');
  await remote('ready');
  await messages('ready');
  await tv.allow('messages');
  assert.equal(fake.prompts, 1);
});

test('declining messages leaves the remote as it was', async () => {
  await allowedRemote();
  fake.answer = 'decline';
  await tv.allow('messages');
  await until(() => tv.snapshot().messages.problem, 'the answer');
  assert.match(tv.snapshot().messages.problem, /declined/i);
  assert.equal(tv.snapshot().messages.status, 'needed');
  assert.deepEqual(tv.snapshot().remote, { status: 'ready', problem: null });
  assert.equal(await savedKey(), OLD.key);
  await tv.press('up');
});

test('messages have to be allowed again if the TV takes the permission away', async () => {
  await pairUp();
  fake.deny.push('system.notifications/createToast');
  await assert.rejects(tv.message('hi'), /allow/i);
  assert.equal(tv.snapshot().messages.status, 'needed');
  assert.equal(tv.snapshot().remote.status, 'ready');
  assert.equal(tv.snapshot().status, 'on');
});
