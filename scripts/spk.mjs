// Makes the package that DSM's Package Center installs. What goes in it besides the app is in spk/.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tar } from './tar.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'living-room-control';

// DSM needs each version to be higher than the last.
export function versionAt(date) {
  const [day, time] = date.toISOString().split('T');
  return `${day.replaceAll('-', '.')}-${time.slice(0, 5).replace(':', '')}`;
}

const info = (version) => Object.entries({
  package: NAME,
  version,
  os_min_ver: '7.2-60085',
  arch: 'noarch',
  maintainer: 'Matt Styles',
  displayname: 'Living Room Control',
  description: 'A dashboard for the living room speaker and TV.',
  install_dep_packages: 'Node.js_v22',
  adminprotocol: 'http',
  adminport: '8420',
  dsmuidir: 'ui',
  dsmappname: NAME, // the app in spk/ui/config that the Open button opens
}).map(([key, value]) => `${key}="${value}"\n`).join('');

const file = async (path, name, mode) => ({ name, body: await readFile(path), mode });

async function folder(path, name, mode) {
  const found = (await readdir(path, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && entry.name !== '.DS_Store');
  const paths = found.map((entry) => join(entry.parentPath, entry.name)).sort();
  return Promise.all(paths.map((each) => file(each, `${name}/${relative(path, each)}`, mode)));
}

// Only what the app needs to run, so nothing used just for development goes in.
async function dependencies(modules) {
  const { packages } = JSON.parse(await readFile(join(ROOT, 'package-lock.json'), 'utf8'));
  const needed = Object.entries(packages).filter(([path, { dev, optional }]) => path && !dev && !optional).map(([path]) => path);
  try {
    return (await Promise.all(needed.map((path) => folder(join(modules, relative('node_modules', path)), `app/${path}`)))).flat();
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause;
    throw new Error('The package needs the app\'s dependencies. Run npm install, then build again.', { cause });
  }
}

export async function buildSpk(dist, { now = new Date(), modules = join(ROOT, 'node_modules') } = {}) {
  const spk = join(ROOT, 'spk');
  const app = [
    await file(join(ROOT, 'server.mjs'), 'app/server.mjs'),
    await file(join(ROOT, 'package.json'), 'app/package.json'),
    await file(join(spk, 'app', 'start.sh'), 'app/start.sh', 0o755),
    await file(join(spk, 'app', `${NAME}.sc`), `app/${NAME}.sc`),
    ...await folder(join(ROOT, 'lib'), 'app/lib'),
    ...await folder(join(ROOT, 'public'), 'app/public'),
    ...await dependencies(modules),
    await file(join(spk, 'ui', 'config'), 'ui/config'),
    await file(join(spk, 'PACKAGE_ICON_256.PNG'), 'ui/images/icon_256.png'),
  ];
  const version = versionAt(now);
  const body = tar([
    { name: 'INFO', body: Buffer.from(info(version)) },
    { name: 'package.tgz', body: gzipSync(tar(app)) },
    ...await folder(join(spk, 'conf'), 'conf'),
    ...await folder(join(spk, 'scripts'), 'scripts', 0o755),
    await file(join(spk, 'PACKAGE_ICON.PNG'), 'PACKAGE_ICON.PNG'),
    await file(join(spk, 'PACKAGE_ICON_256.PNG'), 'PACKAGE_ICON_256.PNG'),
  ]);

  await mkdir(dist, { recursive: true });
  for (const old of await readdir(dist)) {
    if (old.startsWith(`${NAME}-`) && old.endsWith('.spk')) await rm(join(dist, old));
  }
  const out = join(dist, `${NAME}-${version}.spk`);
  await writeFile(out, body);
  return out;
}
