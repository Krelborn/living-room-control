import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { DEFAULT_TILES, arrange, openTiles, tidyName } from '../lib/tiles.mjs';

const item = (id, title = id) => ({ id, title });
const ids = (items) => items.map((i) => i.id);

let dir;
let file;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tiles-')); file = join(dir, 'tiles.json'); });
afterEach(() => rm(dir, { recursive: true }));

test('follows the chosen order whatever order the TV uses', () => {
  const { strip } = arrange([item('hdmi1', 'Switch 2'), item('youtube.leanback.v4', 'YouTube'), item('netflix', 'Netflix')], ['Netflix', 'YouTube', 'Switch 2']);
  assert.deepEqual(ids(strip), ['netflix', 'youtube.leanback.v4', 'hdmi1']);
});

test('ignores capitals and stray spaces in names', () => {
  const { strip } = arrange([item('youtube.leanback.v4', 'YouTube')], [' youtube ']);
  assert.deepEqual(ids(strip), ['youtube.leanback.v4']);
});

test("accepts the TV's own id, ahead of anything that has it as a name", () => {
  const { strip } = arrange([item('other', 'amazon'), item('amazon', 'Prime Video')], ['amazon']);
  assert.deepEqual(ids(strip), ['amazon']);
});

test('skips names the TV does not have, and names listed twice', () => {
  const { strip, more } = arrange([item('netflix', 'Netflix')], ['Nothing', 'Netflix', 'Netflix']);
  assert.deepEqual(ids(strip), ['netflix']);
  assert.deepEqual(more, []);
});

test('keeps everything else, in the order given, with nothing listed twice', () => {
  const { strip, more } = arrange([item('zzz'), item('netflix'), item('zzz'), item('aaa')], ['netflix']);
  assert.deepEqual(ids(strip), ['netflix']);
  assert.deepEqual(ids(more), ['zzz', 'aaa']);
});

test('the first run saves the usual tiles, ready to edit', async () => {
  assert.deepEqual(await openTiles(file), DEFAULT_TILES);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), DEFAULT_TILES);
});

test('uses the saved tiles and leaves the file as it was', async () => {
  const text = '["YouTube","Netflix"]';
  await writeFile(file, text);
  assert.deepEqual(await openTiles(file), ['YouTube', 'Netflix']);
  assert.equal(await readFile(file, 'utf8'), text);
});

for (const [what, text] of [['a typing mistake', '["YouTube",]'], ['something other than a list', '{"tiles":["YouTube"]}'], ['something other than names', '["YouTube",5]']]) {
  test(`${what} is reported, and the usual tiles are used without touching the file`, async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    await writeFile(file, text);
    assert.deepEqual(await openTiles(file), DEFAULT_TILES);
    assert.match(log.mock.calls[0].arguments[0], /tiles\.json/);
    assert.equal(await readFile(file, 'utf8'), text);
  });
}

test('still works when the file cannot be saved', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  await writeFile(join(dir, 'blocked'), '');
  assert.deepEqual(await openTiles(join(dir, 'blocked', 'tiles.json')), DEFAULT_TILES);
  assert.equal(log.mock.callCount(), 1);
});

for (const [given, tidy] of [
  ['Switch2 Game Console', 'Switch 2'], ['Nintendo Switch 2', 'Switch 2'], ['PS5 Game Console', 'PlayStation 5'],
  ['PlayStation 5', 'PlayStation 5'], ['Xbox Game Console', 'Xbox'], ['HDMI 4', 'HDMI 4'],
]) test(`calls "${given}" ${tidy}`, () => assert.equal(tidyName(given), tidy));

const RADIO = [{ id: 'radio-1', title: 'Radio 2', kind: 'radio' }, { id: 'radio-2', title: 'Radio 4 Extra', kind: 'radio' }];
const LIVE = { id: 'live', title: 'Live TV' };
const NETFLIX = { id: 'netflix', title: 'Netflix' };
const named = (items) => items.map((i) => i.title);

test('stations follow Live TV', () => {
  const { strip, more } = arrange([NETFLIX, LIVE, { id: 'itvx', title: 'ITVX' }], ['Live TV', 'Netflix'], RADIO);
  assert.deepEqual(named(strip), ['Live TV', 'Radio 2', 'Radio 4 Extra', 'Netflix']);
  assert.deepEqual(named(more), ['ITVX']);
});

test('a station named in tiles.json goes where it is named', () => {
  const { strip } = arrange([LIVE, NETFLIX], ['Netflix', 'radio 4 extra', 'Live TV'], RADIO);
  assert.deepEqual(named(strip), ['Netflix', 'Radio 4 Extra', 'Live TV', 'Radio 2']);
});

test('stations come first when there is no Live TV', () => {
  assert.deepEqual(arrange([], ['Live TV', 'Netflix'], RADIO), { strip: RADIO, more: [] });
  assert.deepEqual(named(arrange([LIVE, NETFLIX], ['Netflix'], RADIO).strip), ['Radio 2', 'Radio 4 Extra', 'Netflix']);
});
