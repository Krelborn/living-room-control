import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { openPresets } from './presets.mjs';
import { InvalidSetting } from './sonos.mjs';

const PAGE = new URL('../public/index.html', import.meta.url);
const MAX_BODY = 10_000;
const STATUS = { InvalidSetting: 400, NoSuchPreset: 404, SpeakerError: 502, SpeakerOffline: 503 };
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'",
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

export function createApp({ link, presetsFile, hosts }) {
  let opening = null;
  const library = (speaker) => (opening ??= openPresets(presetsFile, () => speaker.read())
    .catch((error) => { opening = null; throw error; }));

  const snapshot = (speaker, info, presets) => speaker.read().then((state) => ({
    speaker: { room: info.room, model: info.model },
    state,
    presets: presets.list(),
    active: presets.active(state),
  }));

  // Changes run one at a time, so a slider and a preset can't interleave their writes.
  let tail = Promise.resolve();
  const change = (work) => {
    const result = tail.then(() => link.run(async (speaker, info) => {
      const presets = await library(speaker);
      await work(speaker, presets);
      return snapshot(speaker, info, presets);
    }));
    tail = result.catch(() => {});
    return result;
  };

  let reading = null;
  const current = () => (reading ??= tail
    .then(() => link.run(async (speaker, info) => snapshot(speaker, info, await library(speaker))))
    .finally(() => { reading = null; }));

  async function route(req) {
    const { pathname } = new URL(req.url, 'http://dashboard');
    const [, id, action] = /^\/api\/presets\/([\w-]+)(?:\/(apply|reset))?$/.exec(pathname) ?? [];
    const at = `${req.method} ${id ? `preset${action ? `/${action}` : ''}` : pathname}`;
    const body = req.method === 'GET' ? null : await readBody(req);

    switch (at) {
      case 'GET /api/state': return current();
      case 'PATCH /api/state': return change((speaker) => speaker.write(body));
      case 'POST /api/presets': return change(async (speaker, presets) => presets.create(body.name, await speaker.read()));
      case 'POST preset/apply': return change(async (speaker, presets) => {
        await speaker.write(presets.get(id).sound);
        await presets.choose(id);
      });
      case 'POST preset/reset': return change((_, presets) => presets.reset(id));
      case 'PUT preset': return change(async (speaker, presets) => presets.update(id, {
        name: body.name,
        sound: body.saveCurrent === true ? await speaker.read() : undefined,
      }));
      case 'DELETE preset': return change((_, presets) => presets.remove(id));
      default: throw refusal(404, 'Not found');
    }
  }

  return createServer(async (req, res) => {
    try {
      checkSender(req, hosts);
      if (req.method === 'GET' && req.url === '/') {
        const page = await readFile(PAGE);
        return res.writeHead(200, PAGE_HEADERS).end(page);
      }
      const reply = await route(req);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(reply));
    } catch (error) {
      const status = error.status ?? STATUS[error.name] ?? 500;
      if (status === 500) console.error(error);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error.message }));
    }
  });
}
