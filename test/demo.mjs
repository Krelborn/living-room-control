// Runs the dashboard against the simulated speaker, so it can be tried without changing the real sound.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../lib/app.mjs';
import { createLink } from '../lib/sonos.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';

const port = Number(process.env.PORT ?? 8421);
const fake = await startFakeSpeaker();
const link = createLink(async () => ({ host: fake.host, room: 'Living Room', model: 'Arc Ultra (simulated)' }));
const presetsFile = join(await mkdtemp(join(tmpdir(), 'living-room-demo-')), 'presets.json');
createApp({ link, presetsFile, hosts: ['localhost', '127.0.0.1'] })
  .listen(port, '127.0.0.1', () => console.log(`Demo dashboard: http://localhost:${port}`));
