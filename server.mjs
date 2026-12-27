import { hostname, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.mjs';
import { createLink, discover } from './lib/sonos.mjs';

const room = process.env.SONOS_ROOM ?? 'Living Room';
const port = Number(process.env.PORT ?? 8420);
const lan = process.argv.includes('--lan');

const dataFile = (name) => fileURLToPath(new URL(`./data/${name}`, import.meta.url));

const addresses = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);
const name = hostname().toLowerCase();
const hosts = ['localhost', '127.0.0.1', ...(lan ? [...addresses, name, `${name.replace(/\.local$/, '')}.local`] : [])];

const app = createApp({
  link: createLink(() => discover(room)),
  presetsFile: dataFile('presets.json'),
  hosts,
  tv: { file: dataFile('tv.json') },
  follow: { file: dataFile('sources.json') },
});

app.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Is the dashboard already running? Try PORT=${port + 1}.` : error.message);
  process.exit(1);
});

app.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`${room} dashboard: http://localhost:${port}`);
  if (lan) for (const address of addresses) console.log(`On your phone:         http://${address}:${port}`);
});
