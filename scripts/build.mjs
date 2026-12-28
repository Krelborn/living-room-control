// Gathers what the NAS needs into dist/living-room-control. Saved presets are never part of it, so an update can't replace them.
import { cp, mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSpk } from './spk.mjs';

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
  const dist = join(ROOT, 'dist');
  await build(join(dist, 'living-room-control'));
  console.log('Built dist/living-room-control, for Docker');
  try {
    const spk = await buildSpk(dist);
    console.log(`Built dist/${basename(spk)}, for Package Center\n`);
  } catch (error) {
    console.error(`The package for Package Center was not built: ${error.message}`);
    process.exit(1);
  }
  console.log('Package Center: choose Manual Install, then the .spk file. The same goes for an update.');
  console.log('Docker: copy everything inside the folder over the files in docker/living-room-control,');
  console.log('then stop, build and start the project in Container Manager.');
  console.log('Neither touches your presets. The steps are in docs/nas.md.');
}
