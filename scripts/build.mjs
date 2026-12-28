// Gathers what the NAS needs into dist/living-room-control. Saved presets are never part of it, so an update can't replace them.
import { cp, mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILES = ['Dockerfile', '.dockerignore', 'docker-compose.yml', 'package.json', 'package-lock.json', 'server.mjs', 'lib', 'public'];

export async function build(out) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const file of FILES) {
    await cp(join(ROOT, file), join(out, file), { recursive: true, filter: (path) => basename(path) !== '.DS_Store' });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build(join(ROOT, 'dist', 'living-room-control'));
  console.log('Built dist/living-room-control\n');
  console.log('To update the NAS, copy everything inside that folder over the files in docker/living-room-control,');
  console.log('then stop, build and start the project in Container Manager. Your presets are not touched.');
  console.log('Setting it up for the first time? See docs/nas.md.');
}
