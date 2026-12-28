import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createGuide, readLength, regionOf } from '../lib/guide.mjs';

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 11, 28, 12);
const LIST = [
  { id: 'a', number: '1', name: 'BBC One', hd: false, serviceId: '4165' },
  { id: 'b', number: '3', name: 'ITV1', hd: false, serviceId: '8262' },
  { id: 'c', number: '100', name: 'Freeview', hd: false, serviceId: '8600' },
];
const event = (at, minutes, title, more = {}) => ({ program_id: `crid://x/${title}`, main_title: title, start_time: new Date(at).toISOString().replace('.000Z', '+0000'), duration: `PT${minutes}M`, ...more });

let dir;
let file;
let now;
let list;
let asked;
let days; // by midnight: what BBC One shows
let down;
let quiet;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'guide-'));
  file = join(dir, 'guide.json');
  [now, list, asked, down] = [NOON, LIST, [], false];
  days = {
    [NOON - 12 * HOUR]: [event(NOON - 6 * HOUR, 60, 'Breakfast'), event(NOON - HOUR / 2, 60, 'Lunch', { secondary_title: 'Soup' }), event(NOON + HOUR / 2, 90, 'Film')],
    [NOON + 12 * HOUR]: [event(NOON + 12 * HOUR, 60, 'Late News')],
  };
  quiet = mock.method(console, 'error', () => {});
});
afterEach(async () => { quiet.mock.restore(); await rm(dir, { recursive: true }); });

const fetchJson = async (address) => {
  const url = new URL(address);
  asked.push(url);
  if (down) throw new Error('down');
  if (url.pathname.endsWith('/program')) return { data: { programs: [{ synopsis: { medium: 'About it [S,AD]' } }] } };
  const events = days[Number(url.searchParams.get('start')) * 1000];
  if (!events) throw new Error('no such day');
  return { data: { programs: [{ service_id: '4165', events }, { service_id: '8262', events: [event(now, 60, 'Drama')] }, { service_id: '1', events }] } };
};
const open = () => createGuide({ file, channels: async () => list, fetchJson, now: () => now });
const titles = (view, i = 0) => view.channels[i].programmes.map((p) => p.title);

test('tells regions apart by their BBC One and ITV1', () => {
  assert.equal(regionOf(LIST), '64337');
  assert.equal(regionOf([{ serviceId: '4163' }, { serviceId: '8271' }]), '64289');
  assert.equal(regionOf([{ serviceId: '4165' }]), null);
});

for (const [text, minutes] of [['PT30M', 30], ['PT1H', 60], ['PT1H25M', 85], ['P1DT1H', 1500], ['PT90S', 1.5], ['soon', 0], [undefined, 0]]) {
  test(`reads ${text} as ${minutes} minutes`, () => assert.equal(readLength(text), minutes * 60_000));
}

test("lists today's and tomorrow's programmes, leaving out channels without any", async () => {
  const view = await open().view();
  assert.equal(view.problem, null);
  assert.deepEqual(view.channels.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(titles(view), ['Lunch', 'Film', 'Late News']);
  assert.deepEqual(view.channels[0].programmes[0], { title: 'Lunch', episode: 'Soup', start: NOON - HOUR / 2, end: NOON + HOUR / 2 });
  assert.equal(asked[0].searchParams.get('nid'), '64337');
});

test('asks Freeview once for several viewers, and again only when the listings are old', async () => {
  const guide = open();
  await Promise.all([guide.view(), guide.view()]);
  assert.equal(asked.length, 2);
  now += 2 * HOUR;
  await guide.view();
  assert.equal(asked.length, 2);
  now += 2 * HOUR;
  await guide.view();
  assert.equal(asked.length, 4);
});

test('shows saved listings when the TV is off and Freeview is down', async () => {
  await open().view();
  [list, down] = [null, true];
  now += 4 * HOUR;
  const guide = open();
  const view = await guide.view();
  assert.match(view.problem, /last listings saved/);
  assert.deepEqual(titles(view), ['Late News']);
  const before = asked.length;
  await guide.view();
  assert.equal(asked.length, before, 'waits before trying again');
  now += 6 * 60_000;
  down = false;
  assert.equal((await guide.view()).problem, null);
});

test('shows just the channels when there are no listings at all', async () => {
  down = true;
  const view = await open().view();
  assert.match(view.problem, /only the channels/);
  assert.deepEqual(view.channels.map((c) => c.id), ['a', 'b', 'c']);
});

test('copes with Freeview changing its format', async () => {
  const guide = createGuide({ file, channels: async () => list, fetchJson: async () => ({ hello: [] }), now: () => now });
  assert.match((await guide.view()).problem, /only the channels/);
});

test('keeps a programme that runs past midnight', async () => {
  const midnight = NOON + 12 * HOUR;
  days[NOON - 12 * HOUR].push(event(midnight - HOUR / 2, 60, 'Late Film'));
  days[midnight] = [event(midnight + HOUR / 2, 60, 'Late News')];
  days[midnight + 24 * HOUR] = [];
  now = midnight + 60_000;
  assert.deepEqual(titles(await open().view()).slice(-2), ['Late Film', 'Late News']);
});

test('says what to do when the TV has never shared its channels', async () => {
  list = null;
  assert.match((await open().view()).problem, /Turn the TV on/);
  const refusing = createGuide({ file, channels: async () => { throw new Error('The TV refused (401 insufficient permissions)'); }, fetchJson, now: () => now });
  assert.match((await refusing.view()).problem, /connect it again/);
});

test('a damaged saved copy is replaced', async () => {
  await writeFile(file, '{oops');
  assert.deepEqual(titles(await open().view()).slice(0, 1), ['Lunch']);
  assert.equal((await open().view()).problem, null);
});

test('describes a programme, asking only once', async () => {
  const guide = open();
  await guide.view();
  assert.deepEqual(await guide.about('a', NOON + HOUR / 2), { about: 'About it' });
  await guide.about('a', NOON + HOUR / 2);
  const about = asked.filter((u) => u.pathname.endsWith('/program'));
  assert.equal(about.length, 1);
  assert.equal(about[0].searchParams.get('pid'), 'crid://x/Film');
  await assert.rejects(guide.about('a', 5), { name: 'InvalidSetting' });
});

test('a description that cannot be fetched is left blank', async () => {
  const guide = open();
  await guide.view();
  down = true;
  assert.deepEqual(await guide.about('a', NOON + HOUR / 2), { about: '' });
});
