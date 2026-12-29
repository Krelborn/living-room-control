import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createSocket } from 'node:dgram';
import { Speaker, createLink, describeAudio, discover, findRoom, parseLocation } from '../lib/sonos.mjs';
import { RADIO_2, favourite, startFakeSpeaker } from './fake-speaker.mjs';

let fake;
let speaker;
beforeEach(async () => { fake = await startFakeSpeaker(); speaker = new Speaker(fake.host); });
afterEach(() => fake.stop());

test('reads every control from the speaker', async () => {
  assert.deepEqual(await speaker.read(), {
    volume: 20, mute: false, bass: 2, treble: 0, loudness: true,
    subOn: true, sub: 6, height: 5, speech: 0, night: false,
    source: 'tv', audio: 'Dolby PCM 2.0', station: null,
  });
});

test('reports the speech level once speech enhancement is switched on', async () => {
  fake.values.SpeechEnhanceEnabled = 1;
  assert.equal((await speaker.read()).speech, 2);
});

test('turning speech on sets the level and the switch', async () => {
  await speaker.write({ speech: 3 });
  assert.deepEqual(fake.writes, [['DialogLevel', 3], ['SpeechEnhanceEnabled', 1]]);
});

test('turning speech off leaves the remembered level alone', async () => {
  await speaker.write({ speech: 0 });
  assert.deepEqual(fake.writes, [['SpeechEnhanceEnabled', 0]]);
});

test('writes only the controls it was given', async () => {
  await speaker.write({ bass: -4, night: true });
  assert.deepEqual(fake.writes, [['Bass', -4], ['NightMode', 1]]);
});

for (const [why, change] of [
  ['above the range', { volume: 101 }],
  ['below the range', { sub: -16 }],
  ['not a whole number', { bass: 1.5 }],
  ['a string', { volume: '30' }],
  ['a number for a switch', { mute: 1 }],
  ['an unknown control', { warp: 9 }],
  ['an inherited property name', { constructor: 1 }],
]) {
  test(`refuses a value that is ${why}, sending nothing`, async () => {
    await assert.rejects(speaker.write({ treble: 1, ...change }), { name: 'InvalidSetting' });
    assert.deepEqual(fake.writes, []);
  });
}

test('surfaces an error code the speaker returns', async () => {
  fake.failWrites = true;
  await assert.rejects(speaker.write({ bass: 1 }), /402/);
});

for (const [code, label] of [
  [63, 'Dolby Atmos'], [59, 'Dolby Atmos'], [18, 'Dolby 5.1'], [2, 'Stereo'],
  [33554434, 'PCM 2.0'], [84934714, 'Dolby Digital Plus 5.1'], [118489148, 'Dolby TrueHD 7.1'],
  [0, 'No signal'], [21, 'No signal'], [22, 'No signal'], [33554454, 'No signal'], [999, null],
]) {
  test(`describes audio code ${code} as ${label}`, () => assert.equal(describeAudio(code), label));
}

test('recognises when something other than the TV is playing', async () => {
  fake.uri = 'x-rincon-queue:RINCON_FAKE#0';
  const state = await speaker.read();
  assert.equal(state.source, 'music');
  assert.equal(state.audio, null);
});

test('plays a station, and says what is playing', async () => {
  await speaker.play(RADIO_2);
  const { source, station, volume } = await speaker.read();
  assert.deepEqual([source, station.title, station.playing, volume], ['music', 'Radio 2', true, 20]);
  assert.match(station.uri, /^x-sonosapi-hls:stations%7eplayable%7e%7ebbc_radio_two.*\?sid=325&flags=8488&sn=6$/);
  assert.deepEqual(fake.actions, ['SetAVTransportURI', 'Play']);
});

test('a station that is still starting counts as playing', async () => {
  await speaker.play(RADIO_2);
  fake.transport = 'TRANSITIONING';
  assert.equal((await speaker.read()).station.playing, true);
});

test('a stopped station is still loaded, but not playing', async () => {
  await speaker.play(RADIO_2);
  await speaker.stop();
  const { source, station } = await speaker.read();
  assert.deepEqual([source, station.title, station.playing], ['music', 'Radio 2', false]);
});

test('returns to the TV', async () => {
  await speaker.play(RADIO_2);
  await speaker.playTv();
  const { source, station } = await speaker.read();
  assert.deepEqual([source, station, fake.uri], ['tv', null, 'x-sonos-htastream:RINCON_FAKE:spdif']);
});

test('a station that will not start gives the sound back to the TV', async () => {
  fake.failPlay = true;
  await assert.rejects(speaker.play(RADIO_2), { name: 'SpeakerError' });
  assert.equal((await speaker.read()).source, 'tv');
});

// The real speaker accepts any station, and only gives up on one it can't play a moment later.
test('a station that gives up as it starts is a refusal, and the TV gets its sound back', async () => {
  fake.starting = ['TRANSITIONING', 'STOPPED'];
  await assert.rejects(speaker.play(RADIO_2), { name: 'SpeakerError', message: /won't play/ });
  assert.equal((await speaker.read()).source, 'tv');
});

test('a station that is slow to start is waited for', async () => {
  fake.starting = ['STOPPED', 'TRANSITIONING', 'TRANSITIONING', 'PLAYING'];
  await speaker.play(RADIO_2);
  assert.equal(fake.transport, 'PLAYING');
  assert.equal((await speaker.read()).station.playing, true);
});

test('leaves a group before playing', async () => {
  fake.uri = 'x-rincon:RINCON_KITCHEN';
  await speaker.play(RADIO_2);
  assert.equal(fake.actions[0], 'BecomeCoordinatorOfStandaloneGroup');
  assert.equal((await speaker.read()).station.title, 'Radio 2');
});

test('names with & and quotes survive the trip', async () => {
  await speaker.play(favourite('Rock & "Roll" <Live>', { name: 'rock' }));
  assert.equal((await speaker.read()).station.title, 'Rock & "Roll" <Live>');
});

test('music that is not a station has no station', async () => {
  fake.uri = 'x-rincon-queue:RINCON_FAKE#0';
  assert.equal((await speaker.read()).station, null);
});

test('lists the favourites', async () => {
  const list = await speaker.favourites();
  assert.match(list, /^<DIDL-Lite .*<dc:title>Radio 2<\/dc:title>.*<\/DIDL-Lite>$/s);
});

test('pulls the address out of a discovery reply', () => {
  const reply = 'HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.5:1400/xml/device_description.xml\r\nSERVER: Linux Sonos/98.1\r\n\r\n';
  assert.equal(parseLocation(reply), 'http://10.0.0.5:1400/xml/device_description.xml');
});

test('ignores discovery replies from devices that are not Sonos', () => {
  assert.equal(parseLocation('HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.9/d.xml\r\nSERVER: Roku\r\n\r\n'), null);
});

test('finds the requested room among several speakers', async () => {
  const kitchen = await startFakeSpeaker({ roomName: 'Kitchen', modelName: 'Sonos Play:5' });
  try {
    const found = await findRoom([kitchen.location, fake.location], 'living room');
    assert.deepEqual(found, { host: fake.host, room: 'Living Room', model: 'Arc Ultra' });
  } finally { await kitchen.stop(); }
});

test('still finds the room when another speaker does not answer', async () => {
  const dead = await startFakeSpeaker({ roomName: 'Garage' });
  await dead.stop();
  assert.equal((await findRoom([dead.location, fake.location], 'Living Room')).host, fake.host);
});

test('looks the speaker up again after losing it', async () => {
  const moved = await startFakeSpeaker();
  const homes = [fake, moved];
  const link = createLink(async () => ({ host: homes.shift().host, room: 'Living Room', model: 'Arc Ultra' }));
  await link.run((s) => s.read());
  await fake.stop();
  try {
    await assert.rejects(link.run((s) => s.read()), { name: 'SpeakerOffline' });
    moved.values.Volume = 7;
    assert.equal((await link.run((s) => s.read())).volume, 7);
  } finally { await moved.stop(); }
});

test('reports the speaker offline when the room cannot be found', async () => {
  const link = createLink(async () => null);
  await assert.rejects(link.run((s) => s.read()), { name: 'SpeakerOffline' });
});

// Stands in for the network: answers searches for one speaker, but loses everything sent in the first `deafMs`.
async function startResponder(location, deafMs = 0) {
  const socket = createSocket('udp4');
  let first = null;
  socket.on('message', (_, from) => {
    first ??= performance.now();
    if (performance.now() - first < deafMs) return;
    socket.send(`HTTP/1.1 200 OK\r\nLOCATION: ${location}\r\nSERVER: Linux Sonos/98.1\r\n\r\n`, from.port, from.address);
  });
  await new Promise((done) => socket.bind(0, '127.0.0.1', done));
  return { target: { address: '127.0.0.1', port: socket.address().port }, stop: () => socket.close() };
}

test('finds the speaker even when the first searches are lost', async () => {
  const network = await startResponder(fake.location, 150);
  try {
    assert.equal((await discover('Living Room', { ...network.target, waitMs: 3000 }))?.host, fake.host);
  } finally { network.stop(); }
});

test('stops searching as soon as the room is found', async () => {
  const network = await startResponder(fake.location);
  const started = performance.now();
  try {
    await discover('Living Room', { ...network.target, waitMs: 3000 });
    assert.ok(performance.now() - started < 1000, 'kept waiting after finding the room');
  } finally { network.stop(); }
});

test('gives up when the room never answers', async () => {
  const network = await startResponder(fake.location);
  try {
    assert.equal(await discover('Attic', { ...network.target, waitMs: 300 }), null);
  } finally { network.stop(); }
});
