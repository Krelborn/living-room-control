import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createFollower } from './follow.mjs';
import { createGuide } from './guide.mjs';
import { SOUND_KEYS, openPresets } from './presets.mjs';
import { createRadio } from './radio.mjs';
import { InvalidSetting } from './sonos.mjs';
import { allSaved } from './store.mjs';
import { createTv } from './tv.mjs';

const PAGE = new URL('../public/index.html', import.meta.url);
// For a phone's home screen.
const FILES = {
  '/icon.png': [new URL('../public/icon.png', import.meta.url), 'image/png'],
  '/manifest.webmanifest': [new URL('../public/manifest.webmanifest', import.meta.url), 'application/manifest+json'],
};
const MAX_BODY = 10_000;
const STOP_MS = 5000; // Docker allows 10 seconds before it forces a stop
const LOST_MS = 300; // how long the TV's details wait for a speaker that was missing last time
const STATUS = { InvalidSetting: 400, NoSuchPreset: 404, NoArt: 404, TvUnavailable: 409, SpeakerError: 502, SpeakerOffline: 503 };
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'",
};

const refusal = (status, message) => Object.assign(new Error(message), { status });

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) throw refusal(413, 'That request is too large');
  }
  let body;
  try { body = JSON.parse(text || '{}'); } catch { throw new InvalidSetting('The request was not valid JSON'); }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new InvalidSetting('The request must be a JSON object');
  return body;
}

// The speaker has no password, so this stops web pages elsewhere from driving it through the dashboard.
function checkSender(req, hosts) {
  const host = req.headers.host ?? '';
  if (!hosts.includes(host.replace(/:\d+$/, '').toLowerCase())) throw refusal(403, 'Unrecognised address');
  if (req.method === 'GET') return;
  const { origin } = req.headers;
  if (origin && origin !== `http://${host}`) throw refusal(403, 'Changes must come from the dashboard');
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw refusal(415, 'Changes must be sent as JSON');
}

// `hosts` lists the names this can be reached by, or is a function that does, as a computer's addresses can change.
export function createApp({ link, presetsFile, hosts, tv: tvOptions, follow: followOptions, guide: guideOptions, radio: radioOptions }) {
  const knownHosts = typeof hosts === 'function' ? hosts : () => hosts;
  let opening = null;
  const library = (speaker) => (opening ??= openPresets(presetsFile, () => speaker.read())
    .catch((error) => { opening = null; throw error; }));

  // Changes run one at a time, so a slider and a preset can't interleave their writes.
  let tail = Promise.resolve();
  const enqueue = (work) => {
    const result = tail.then(() => link.run(async (speaker, info) => work(speaker, await library(speaker), info)));
    tail = result.catch(() => {});
    return result;
  };

  const follower = tvOptions && createFollower({
    ...followOptions,
    restore: (id, { again, wanted }) => enqueue(async (speaker, presets) => {
      if (!wanted() || !presets.has(id)) return true;
      if (again && presets.chosen() === id) return true; // still in use, perhaps with unsaved tweaks
      if ((await speaker.read()).source !== 'tv') return false;
      if (!wanted()) return true;
      await speaker.write(presets.get(id).sound);
      await presets.choose(id);
      return true;
    }),
  });
  const tv = tvOptions && createTv({ ...tvOptions, onSource: (id) => follower.source(id) });
  const guide = tv && guideOptions && createGuide({ ...guideOptions, channels: tv.channels });

  const radio = createRadio(radioOptions);

  const tvView = () => (tv ? { ...tv.snapshot(radio.tiles()), follow: follower.snapshot() } : null);
  let heard = null; // where the sound was coming from last time
  const view = (info, presets, { station, ...state }) => {
    if (heard === 'music' && state.source === 'tv') follower?.soundBack();
    heard = state.source;
    return {
      speaker: { room: info.room, model: info.model },
      state,
      presets: presets.list(),
      active: presets.active(state),
      radio: radio.now(station),
      tv: tvView(),
    };
  };

  const change = (work) => enqueue(async (speaker, presets, info) => {
    await work(speaker, presets);
    return view(info, presets, await speaker.read());
  });

  // Someone picked this preset, so it is the one to bring back for whatever the TV is showing.
  const pick = (work) => {
    follower?.cancel();
    return enqueue(async (speaker, presets, info) => {
      await work(speaker, presets);
      const state = await speaker.read();
      follower?.remember(presets.chosen(), state.source === 'tv');
      if (state.station?.playing) follower?.rememberRadio(presets.chosen());
      return view(info, presets, state);
    });
  };

  const playRadio = (id) => change(async (speaker, presets) => {
    await radio.refresh(speaker);
    const station = radio.get(id);
    const before = await speaker.read();
    await speaker.play(station);
    const preset = follower?.radioPreset();
    if (!preset || !presets.has(preset)) return;
    if (before.station?.playing && presets.chosen() === preset) return; // only the station changed, so unsaved tweaks stay
    await speaker.write(presets.get(preset).sound);
    await presets.choose(preset);
  });

  // With the TV on there is something else to hear. With it off, there is only silence.
  const stopRadio = () => change(async (speaker) => {
    if (!(await speaker.read()).station) return;
    await (tv?.snapshot().status === 'on' ? speaker.playTv() : speaker.stop());
  });

  // Picking something on the TV means wanting to hear it. The TV has already done its part, so a problem here is not one with the request.
  const giveWay = () => {
    enqueue(async (speaker) => { if ((await speaker.read()).station) await speaker.playTv(); }).catch(() => {});
  };

  // The TV can still be used without the speaker, so its details are sent even when the speaker's can't be.
  const withoutSpeaker = (problem) => ({ speaker: null, state: null, presets: [], active: null, radio: null, tv: tvView(), problem });
  let lost = null; // why the speaker couldn't be reached last time
  let reading = null;
  const read = () => (reading ??= tail
    .then(() => link.run(async (speaker, info) => {
      const [presets, state] = await Promise.all([library(speaker), speaker.read(), radio.refresh(speaker)]);
      return view(info, presets, state);
    }))
    .then((seen) => { lost = null; return seen; }, (error) => {
      if (!tv || error.name !== 'SpeakerOffline') throw error;
      lost = error.message;
      return withoutSpeaker(lost);
    })
    .finally(() => { reading = null; }));

  // Searching for a missing speaker takes seconds, so it carries on in the background.
  const current = () => {
    const found = read();
    if (!lost) return found;
    const problem = lost;
    return Promise.race([found, new Promise((done) => setTimeout(done, LOST_MS)).then(() => withoutSpeaker(problem))]);
  };

  const tvRoutes = {
    'POST /api/tv/pair': () => tv.pair(),
    'DELETE /api/tv/pair': () => tv.forget(),
    'POST /api/tv/open': ({ id }) => tv.open(id).then(giveWay),
    'POST /api/tv/channel': ({ id }) => tv.tune(id).then(giveWay),
    'POST /api/tv/media': ({ action }) => tv.media(action),
    'POST /api/tv/remote': () => tv.allowRemote(),
    'POST /api/tv/power': ({ on }) => tv.power(on),
    'PATCH /api/tv/follow': ({ on }) => follower.setOn(on),
  };

  async function route(req) {
    const { pathname, searchParams } = new URL(req.url, 'http://dashboard');
    const [, id, action] = /^\/api\/presets\/([\w-]+)(?:\/(apply|reset))?$/.exec(pathname) ?? [];
    const at = `${req.method} ${id ? `preset${action ? `/${action}` : ''}` : pathname}`;
    const body = req.method === 'GET' ? null : await readBody(req);

    switch (at) {
      case 'GET /api/state': return current();
      case 'PATCH /api/state':
        if (SOUND_KEYS.some((key) => key in body)) follower?.cancel();
        return change((speaker) => speaker.write(body));
      case 'POST /api/presets': return pick(async (speaker, presets) => presets.create(body.name, await speaker.read()));
      case 'POST preset/apply': return pick(async (speaker, presets) => {
        await speaker.write(presets.get(id).sound);
        await presets.choose(id);
      });
      case 'POST preset/reset': return change((_, presets) => presets.reset(id));
      case 'PUT preset': return body.saveCurrent === true
        ? pick(async (speaker, presets) => presets.update(id, { name: body.name, sound: await speaker.read() }))
        : change((_, presets) => presets.update(id, { name: body.name }));
      case 'DELETE preset': return change(async (_, presets) => {
        await presets.remove(id);
        follower?.forgetPreset(id);
      });
      case 'POST /api/radio/play': return playRadio(body.id);
      case 'POST /api/radio/stop': return stopRadio();
    }

    if (guide && at === 'GET /api/tv/guide') return guide.view();
    if (guide && at === 'GET /api/tv/guide/about') return guide.about(searchParams.get('channel'), Number(searchParams.get('start')));
    // Answered at once: pressing a button should never wait for the speaker.
    if (tv && at === 'POST /api/tv/button') {
      await tv.press(body.button);
      return {};
    }
    if (tv && at in tvRoutes) {
      await tvRoutes[at](body);
      return current();
    }
    throw refusal(404, 'Not found');
  }

  const server = createServer(async (req, res) => {
    try {
      checkSender(req, knownHosts());
      if (req.method === 'GET' && req.url === '/') {
        const page = await readFile(PAGE);
        return res.writeHead(200, PAGE_HEADERS).end(page);
      }
      if (req.method === 'GET' && Object.hasOwn(FILES, req.url)) {
        const [file, type] = FILES[req.url];
        const body = await readFile(file);
        return res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' }).end(body);
      }
      const [, from, artFor] = (req.method === 'GET' && /^\/api\/(tv|radio)\/art\/([\w.-]+)(?:\?|$)/.exec(req.url)) || [];
      if (from === 'radio' || (from && tv)) {
        const { type, data } = await (from === 'radio' ? radio : tv).art(artFor);
        return res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=604800' }).end(data);
      }
      const reply = await route(req);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(reply));
    } catch (error) {
      const status = error.status ?? STATUS[error.name] ?? 500;
      if (status === 500) console.error(error);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error.message }));
    }
  });

  if (tv) {
    // The follower loads first, so it is ready for the first thing the TV reports.
    server.on('listening', () => follower.start().catch((error) => console.error(error.message))
      .then(() => tv.start()).catch((error) => console.error(error.message)));
    server.on('close', () => { server.stopped = Promise.all([tv.stop(), follower.stop()]); });
  }

  // Finishes what is under way and saves it, without waiting for pages that are merely open.
  let stopping = null;
  server.stop = () => (stopping ??= (async () => {
    const closed = new Promise((done) => server.close(done));
    const release = setInterval(() => server.closeIdleConnections(), 50);
    const force = setTimeout(() => server.closeAllConnections(), STOP_MS);
    await closed;
    clearInterval(release);
    clearTimeout(force);
    await tail;
    await server.stopped;
    await allSaved();
  })());
  return server;
}

export function stopOnSignal(server) {
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.stop().finally(() => process.exit(0)));
}
