import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, tidyName } from '../lib/tiles.mjs';

const item = (id, title = id) => ({ id, title });
const ids = (items) => items.map((i) => i.id);

test('follows the chosen order whatever order the TV uses', () => {
  const { strip } = arrange([item('com.wbd.stream'), item('hdmi3', 'PlayStation 5'), item('netflix'), item('com.webos.app.livetv'), item('hdmi1', 'Switch 2')]);
  assert.deepEqual(ids(strip), ['com.webos.app.livetv', 'netflix', 'com.wbd.stream', 'hdmi1', 'hdmi3']);
});

test('keeps everything else, in the order given, with nothing listed twice', () => {
  const { strip, more } = arrange([item('zzz'), item('netflix'), item('zzz'), item('aaa')]);
  assert.deepEqual(ids(strip), ['netflix']);
  assert.deepEqual(ids(more), ['zzz', 'aaa']);
});

for (const [given, tidy] of [
  ['Switch2 Game Console', 'Switch 2'], ['Nintendo Switch 2', 'Switch 2'], ['PS5 Game Console', 'PlayStation 5'],
  ['PlayStation 5', 'PlayStation 5'], ['Xbox Game Console', 'Xbox'], ['HDMI 4', 'HDMI 4'],
]) test(`calls "${given}" ${tidy}`, () => assert.equal(tidyName(given), tidy));
