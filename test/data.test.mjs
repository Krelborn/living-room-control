import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dataFile } from '../lib/data.mjs';

test('files are kept in DATA_DIR', () => {
  assert.equal(dataFile('tv.json', { DATA_DIR: '/x/y' }), '/x/y/tv.json');
});

test('files are kept in data beside the server when DATA_DIR is not set', () => {
  const usual = join(fileURLToPath(new URL('..', import.meta.url)), 'data', 'tv.json');
  assert.equal(dataFile('tv.json', {}), usual);
  assert.equal(dataFile('tv.json', { DATA_DIR: '' }), usual);
});
