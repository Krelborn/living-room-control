import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSpk, versionAt } from '../scripts/spk.mjs';
import { tar } from '../scripts/tar.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'living-room-control';
const now = new Date('2026-12-28T15:30:00Z');

let dir;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'spk-')); });
afterEach(() => rm(dir, { recursive: true }));

const list = async (from) => (await readdir(from, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile()).map((entry) => relative(from, join(entry.parentPath, entry.name))).sort();

async function unpack(file, to) {
  await mkdir(to, { recursive: true });
  execFileSync('tar', ['-xf', file, '-C', to]);
  return to;
}

// Lays the package out as DSM does, with /var/packages in a temporary folder.
async function install() {
  const outer = await unpack(await buildSpk(dir, { now }), join(dir, 'outer'));
  const packages = join(dir, 'packages');
  const target = await unpack(join(outer, 'package.tgz'), join(packages, NAME, 'target'));
  const share = join(packages, NAME, 'shares', NAME);
  await mkdir(share, { recursive: true });
  for (const script of [join(outer, 'scripts', 'start-stop-status'), join(target, 'app', 'start.sh')]) {
    await writeFile(script, (await readFile(script, 'utf8')).replaceAll('/var/packages', packages));
  }
  const node = join(packages, 'Node.js_v22', 'target', 'usr', 'local', 'bin', 'node');
  const setNode = async (script) => { await mkdir(join(node, '..'), { recursive: true }); await writeFile(node, `#!/bin/sh\n${script}\n`); await chmod(node, 0o755); };
  return { outer, target, share, setNode, log: join(share, 'dashboard.log'), start: () => spawnSync(join(target, 'app', 'start.sh'), { encoding: 'utf8' }) };
}

test('tar keeps names, modes and contents', async () => {
  const body = Buffer.from('x'.repeat(700));
  await writeFile(join(dir, 'a.tar'), tar([{ name: 'one/two/run.sh', body, mode: 0o755 }, { name: 'plain', body: Buffer.from('hi') }, { name: 'exact', body: Buffer.alloc(512, 'e') }]));
  const lines = execFileSync('tar', ['-tvf', join(dir, 'a.tar')], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(lines.map((line) => [line.slice(0, 10), line.split(' ').at(-1)]), [
    ['drwxr-xr-x', 'one/'], ['drwxr-xr-x', 'one/two/'], ['-rwxr-xr-x', 'one/two/run.sh'], ['-rw-r--r--', 'plain'], ['-rw-r--r--', 'exact'],
  ]);
  await unpack(join(dir, 'a.tar'), join(dir, 'a'));
  assert.deepEqual(await readFile(join(dir, 'a', 'one', 'two', 'run.sh')), body);
  assert.equal(await readFile(join(dir, 'a', 'plain'), 'utf8'), 'hi');
  assert.equal((await readFile(join(dir, 'a', 'exact'))).length, 512);
});

test('tar refuses a name it would have to cut short', () => {
  assert.throws(() => tar([{ name: 'n'.repeat(101), body: Buffer.alloc(0) }]), /too long/);
});

test('the version is when it was built, in UTC', () => {
  assert.equal(versionAt(now), '2026.12.28-1530');
  assert.equal(versionAt(new Date('2027-01-02T03:04:59Z')), '2027.01.02-0304');
});

test('the package holds what DSM needs and the app needs, and nothing else', async () => {
  const stray = join(root, 'spk', 'ui', '.DS_Store');
  const had = await access(stray).then(() => true, () => false);
  if (!had) await writeFile(stray, '');
  let file;
  try { file = await buildSpk(dir, { now }); } finally { if (!had) await rm(stray); }
  assert.equal(file, join(dir, `${NAME}-2026.12.28-1530.spk`));

  const outer = await unpack(file, join(dir, 'outer'));
  const scripts = ['postinst', 'postuninst', 'postupgrade', 'preinst', 'preuninst', 'preupgrade', 'start-stop-status'];
  assert.deepEqual(await list(outer), [
    'INFO', 'PACKAGE_ICON.PNG', 'PACKAGE_ICON_256.PNG', 'conf/privilege', 'conf/resource', `conf/systemd/pkguser-${NAME}.service`,
    'package.tgz', ...scripts.map((name) => `scripts/${name}`),
  ].sort());

  const inner = await unpack(join(outer, 'package.tgz'), join(dir, 'inner'));
  const from = async (folder) => (await list(join(root, folder))).filter((name) => basename(name) !== '.DS_Store').map((name) => `app/${folder}/${name}`);
  assert.deepEqual(await list(inner), [
    'app/living-room-control.sc', 'app/package.json', 'app/server.mjs', 'app/start.sh', 'ui/config', 'ui/images/icon_256.png',
    ...await from('lib'), ...await from('public'), ...await from('node_modules/ws'),
  ].sort());

  const modes = (archive) => execFileSync('tar', ['-tvf', archive], { encoding: 'utf8' }).trim().split('\n').filter((line) => line.startsWith('-rwxr-xr-x')).map((line) => line.split(' ').at(-1));
  assert.deepEqual(modes(file).sort(), scripts.map((name) => `scripts/${name}`));
  assert.deepEqual(modes(join(outer, 'package.tgz')), ['app/start.sh']);
  for (const script of [...scripts.map((name) => join(outer, 'scripts', name)), join(inner, 'app', 'start.sh')]) execFileSync('sh', ['-n', script]);
});

test('the icons are the sizes DSM asks for', async () => {
  const outer = await unpack(await buildSpk(dir, { now }), join(dir, 'outer'));
  for (const [name, size] of [['PACKAGE_ICON.PNG', 64], ['PACKAGE_ICON_256.PNG', 256]]) {
    const png = await readFile(join(outer, name));
    assert.deepEqual([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)], ['PNG', size, size]);
  }
});

test('DSM is told the same name and port everywhere', async () => {
  const { outer, target } = await install();
  const info = Object.fromEntries((await readFile(join(outer, 'INFO'), 'utf8')).trim().split('\n').map((line) => /^(\w+)="(.*)"$/.exec(line).slice(1)));
  const { description, ...rest } = info;
  assert.ok(description);
  assert.deepEqual(rest, {
    package: NAME, version: '2026.12.28-1530', os_min_ver: '7.2-60085', arch: 'noarch', maintainer: 'Matt Styles', displayname: 'Living Room Control',
    install_dep_packages: 'Node.js_v22', adminprotocol: 'http', adminport: '8420', dsmuidir: 'ui', dsmappname: NAME,
  });
  const json = async (...path) => JSON.parse(await readFile(join(...path), 'utf8'));
  assert.deepEqual(await json(outer, 'conf', 'privilege'), { defaults: { 'run-as': 'package' }, username: NAME });
  assert.deepEqual(await json(outer, 'conf', 'resource'), {
    'systemd-user-unit': {},
    'data-share': { shares: [{ name: NAME, permission: { rw: [NAME] } }] },
    'port-config': { 'protocol-file': `app/${NAME}.sc` },
  });
  assert.match(await readFile(join(outer, 'conf', 'systemd', `pkguser-${NAME}.service`), 'utf8'), new RegExp(`^ExecStart=/var/packages/${NAME}/target/app/start.sh$`, 'm'));
  assert.match(await readFile(join(target, 'app', `${NAME}.sc`), 'utf8'), /^port_forward="no"\ndst\.ports="8420\/tcp"$/m);
  const link = (await json(target, 'ui', 'config'))['.url'][info.dsmappname]; // what the Open button opens
  assert.deepEqual([link.title, link.type, link.protocol, link.port, link.url], ['Living Room Control', 'url', 'http', '8420', '/']);
  await access(join(target, 'ui', link.icon));
  assert.match(await readFile(join(target, 'app', 'server.mjs'), 'utf8'), /PORT \?\? 8420/);
});

test('replaces an older package, and leaves the Docker folder beside it alone', async () => {
  await mkdir(join(dir, NAME));
  await writeFile(join(dir, NAME, 'Dockerfile'), 'kept');
  await writeFile(join(dir, `${NAME}-2026.01.01-0000.spk`), 'old');
  await buildSpk(dir, { now });
  assert.deepEqual((await readdir(dir)).sort(), [NAME, `${NAME}-2026.12.28-1530.spk`]);
  assert.equal(await readFile(join(dir, NAME, 'Dockerfile'), 'utf8'), 'kept');
});

test('says to run npm install, rather than making a package that cannot start', async () => {
  const modules = join(dir, 'node_modules');
  await mkdir(modules);
  await assert.rejects(buildSpk(dir, { now, modules }), /npm install/);
  assert.deepEqual(await readdir(dir), ['node_modules']);
});

test('works on its own: the packaged app serves the dashboard', async () => {
  const { target } = await install();
  const { createApp } = await import(pathToFileURL(join(target, 'app', 'lib', 'app.mjs')));
  const app = createApp({ link: { run: async () => {} }, presetsFile: join(dir, 'presets.json'), hosts: ['127.0.0.1'] });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  try {
    const page = await fetch(`http://127.0.0.1:${app.address().port}/`);
    assert.equal(await page.text(), await readFile(join(root, 'public', 'index.html'), 'utf8'));
  } finally { await app.stop(); }
});

test('the service runs the server for the network, with its data in the shared folder', async () => {
  const { target, share, setNode, log, start } = await install();
  await setNode('echo "$@ | $NODE_ENV | $TZ | $DATA_DIR"');
  assert.equal(start().status, 0);
  assert.equal(await readFile(log, 'utf8'), `${join(target, 'app', 'server.mjs')} --lan | production | Europe/London | ${share}\n`);
});

test('the reason for a crash is still in the log after it restarts', async () => {
  const { setNode, log, start } = await install();
  await setNode('echo "Port 8420 is busy" >&2; exit 1');
  assert.equal(start().status, 1);
  await setNode('echo running');
  start();
  assert.equal(await readFile(log, 'utf8'), 'Port 8420 is busy\nrunning\n');
});

test('the service says what is missing', async () => {
  const { share, log, start } = await install();
  assert.equal(start().status, 1);
  assert.match(await readFile(log, 'utf8'), /Node\.js/);
  await rm(share, { recursive: true });
  const { status, stderr } = start();
  assert.equal(status, 1);
  assert.match(stderr, /shared folder/);
});

test('Run, Stop and the status go to the service, and Run starts the log afresh', async () => {
  const { outer, share, log } = await install();
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'synosystemctl'), '#!/bin/sh\necho "$@"\n[ "$1" != get-active-status ] || exit 3\n', { mode: 0o755 });
  const run = (action) => { const { status, stdout } = spawnSync(join(outer, 'scripts', 'start-stop-status'), [action], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` } }); return [status, stdout.trim()]; };
  await writeFile(log, 'old');
  assert.deepEqual(run('stop'), [0, `stop pkguser-${NAME}`]);
  assert.deepEqual(run('status'), [3, `get-active-status pkguser-${NAME}`]);
  assert.equal(await readFile(log, 'utf8'), 'old');
  assert.deepEqual(run('start'), [0, `start pkguser-${NAME}`]);
  assert.equal(await readFile(log, 'utf8'), '');
  assert.deepEqual(run('prestart'), [0, '']);
  await rm(share, { recursive: true });
  assert.deepEqual(run('start'), [0, `start pkguser-${NAME}`]); // the service then says what is wrong
});
