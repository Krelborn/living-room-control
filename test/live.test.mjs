import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProgramme, tidyChannel } from '../lib/live.mjs';

for (const [given, tidy] of [
  ['BBC ONE WMidHD', 'BBC One'], ['BBC ONE W Mid', 'BBC One'], ['BBC TWO HD', 'BBC Two'], ['BBC THREE HD', 'BBC Three'],
  ['BBC NEWS HD', 'BBC News'], ['BBC Radio 4', 'BBC Radio 4'], ['BBC RED BUTTON', 'BBC Red Button'], ['ITV1 HD', 'ITV1'], ['ITV1+1', 'ITV1+1'],
  ['Channel 4 HD', 'Channel 4'], ['5 HD', '5'], ['CBBC HD', 'CBBC'], ['E4 Extra', 'E4 Extra'], ['HD', 'HD'],
]) test(`calls "${given}" ${tidy}`, () => assert.equal(tidyChannel(given), tidy));

test('reads the times as local time and drops the broadcast codes from the description', () => {
  assert.deepEqual(parseProgramme({
    programName: ' Call the Midwife ', description: 'Poplar [in 1959] comes together. [S,AD] [HD]',
    localStartTime: '2026,12,27,20,00,00', localEndTime: '2026,12,27,21,00,00',
  }), {
    title: 'Call the Midwife', about: 'Poplar [in 1959] comes together.',
    start: new Date(2026, 11, 27, 20).toISOString(), end: new Date(2026, 11, 27, 21).toISOString(),
  });
});

test('has nothing to say without a name', () => assert.equal(parseProgramme({ programName: '' }), null));
