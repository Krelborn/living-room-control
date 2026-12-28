import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from '../scripts/build.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

let dir;
let out;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'build-')); out = join(dir, 'living-room-control'); });
afterEach(() => rm(dir, { recursive: true }));

test('contains what the NAS needs and nothing else', async () => {
  await build(out);
  assert.deepEqual((await readdir(out)).sort(), [
    '.dockerignore', 'Dockerfile', 'docker-compose.yml', 'lib', 'package-lock.json', 'package.json', 'public', 'server.mjs',
  ]);
});

test('has every file the Dockerfile copies', async () => {
  await build(out);
  const copied = [...(await readFile(join(out, 'Dockerfile'), 'utf8')).matchAll(/^COPY (.+) \S+$/gm)].flatMap((m) => m[1].split(' '));
  assert.ok(copied.length >= 4);
  for (const file of copied) await access(join(out, file));
});

test('never includes saved presets or the pairing key, even when the last build had them', async () => {
  await mkdir(join(out, 'data'), { recursive: true });
  await writeFile(join(out, 'data', 'tv.json'), '{"key":"secret"}');
  await build(out);
  await assert.rejects(access(join(out, 'data')), { code: 'ENOENT' });
});

test('leaves nothing behind from an older version', async () => {
  await build(out);
  await writeFile(join(out, 'lib', 'old.mjs'), '');
  await build(out);
  assert.deepEqual((await readdir(join(out, 'lib'))).sort(), (await readdir(join(root, 'lib'))).sort());
});

test('leaves out the hidden files macOS adds', async () => {
  const stray = join(root, 'public', '.DS_Store');
  const had = await access(stray).then(() => true, () => false);
  if (!had) await writeFile(stray, '');
  try {
    await build(out);
    await assert.rejects(access(join(out, 'public', '.DS_Store')), { code: 'ENOENT' });
  } finally { if (!had) await rm(stray); }
});

test('works on its own: the built copy serves the dashboard', async () => {
  await build(out);
  await symlink(join(root, 'node_modules'), join(out, 'node_modules')); // stands in for npm ci
  const { createApp } = await import(pathToFileURL(join(out, 'lib', 'app.mjs')));
  const app = createApp({ link: { run: async () => {} }, presetsFile: join(dir, 'presets.json'), hosts: ['127.0.0.1'] });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  try {
    const page = await fetch(`http://127.0.0.1:${app.address().port}/`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), await readFile(join(root, 'public', 'index.html'), 'utf8'));
  } finally { await app.stop(); }
});
