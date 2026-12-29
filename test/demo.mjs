// Runs the dashboard against a simulated speaker and TV, so it can be tried without changing the real ones.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, stopOnSignal } from '../lib/app.mjs';
import { NoArt } from '../lib/art.mjs';
import { createLink } from '../lib/sonos.mjs';
import { fakeFreeview } from './fake-guide.mjs';
import { startFakeSpeaker } from './fake-speaker.mjs';
import { APPS, MORE_APPS, startFakeTv, until } from './fake-tv.mjs';

const port = Number(process.env.PORT ?? 8421);
const speaker = await startFakeSpeaker();
const tv = await startFakeTv({ answer: 'wait', apps: [...APPS, ...MORE_APPS] });
const freeview = fakeFreeview();
tv.programmeOn = freeview.on;
tv.channel.programme = freeview.on('1_101');
const dir = await mkdtemp(join(tmpdir(), 'living-room-demo-'));
const app = createApp({
  link: createLink(async () => ({ host: speaker.host, room: 'Living Room', model: 'Arc Ultra (simulated)' })),
  presetsFile: join(dir, 'presets.json'),
  hosts: ['localhost', '127.0.0.1'],
  tv: {
    file: join(dir, 'tv.json'),
    tilesFile: join(dir, 'tiles.json'),
    urlFor: () => tv.url,
    wake: async () => tv.setPower('Active'),
    find: async () => {
      // Stands in for someone accepting the request with the remote.
      const before = tv.prompts;
      until(() => tv.prompts > before, 'the request', 60_000).then(() => setTimeout(() => tv.accept(), 3000));
      return { uuid: 'demo', name: 'LG TV (simulated)', host: 'demo' };
    },
  },
  follow: { file: join(dir, 'sources.json') },
  guide: { file: join(dir, 'guide.json'), fetchJson: freeview.fetchJson },
  radio: { fetchArt: async () => { throw new NoArt('The demo has no artwork'); } },
});
stopOnSignal(app);
app.listen(port, '127.0.0.1', () => console.log(`Demo dashboard: http://localhost:${app.address().port}`));
