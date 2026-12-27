import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import { NoArt, fetchImage } from './art.mjs';
import { InvalidSetting } from './sonos.mjs';
import { header, search } from './ssdp.mjs';
import { loadJson, saveJson } from './store.mjs';
import { arrange, tidyName } from './tiles.mjs';

export class TvUnavailable extends Error { name = 'TvUnavailable'; }

const REPLY_MS = 5000;
const FIND_EVERY = 6; // failed connections before checking whether the TV has a new address

const FOREGROUND = 'com.webos.applicationManager/getForegroundAppInfo';
const POWER = 'com.webos.service.tvpower/power/getPowerState';
const APPS = 'com.webos.applicationManager/listLaunchPoints';
const INPUTS = 'tv/getExternalInputList';
const NETWORK = 'com.webos.service.connectionmanager/getinfo';

const LIVE_TV = 'com.webos.app.livetv';
const INPUT_ID = /^com\.webos\.app\.(livetv|hdmi\d|externalinput\.\w+)$/;
const HOME = new Set(['', 'com.webos.app.home', 'com.webos.app.screensaver', 'com.palm.app.settings']);
const AUDIO_SYSTEM = 5; // how HDMI devices label a soundbar or receiver
export const isHome = (id) => HOME.has(id);

const MANIFEST = {
  manifestVersion: 1,
  appVersion: '1.0',
  permissions: [
    'LAUNCH', 'CONTROL_POWER', 'CONTROL_INPUT_TV', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'READ_APP_STATUS',
    'READ_RUNNING_APPS', 'READ_INSTALLED_APPS', 'READ_INPUT_DEVICE_LIST', 'READ_NETWORK_STATE', 'READ_POWER_STATE',
  ],
};

// The TV announces that it is shutting down in `processing`, while `state` still says Active.
const isOn = ({ state, processing = '' }) => !!state
  && !['Power Off', 'Suspend', 'Active Standby'].includes(state)
  && !/power off|active standby|suspend/i.test(processing);

export function parseTv(reply) {
  const location = header(reply, 'location');
  const uuid = /uuid:([\w-]+)/.exec(header(reply, 'usn') ?? '')?.[1];
  if (!location || !uuid || !/webos/i.test(header(reply, 'server') ?? '')) return null;
  return { host: new URL(location).hostname, uuid };
}

export function findTv(uuid) {
  return search('urn:lge-com:service:webos-second-screen:1', async (reply) => {
    const tv = parseTv(reply);
    if (!tv || (uuid && tv.uuid !== uuid)) return null;
    const about = await fetch(header(reply, 'location'), { signal: AbortSignal.timeout(2000) }).then((r) => r.text()).catch(() => '');
    const name = /<friendlyName>([^<]*)</.exec(about)?.[1] ?? '';
    return { ...tv, name: name.replace(/^\[LG\] webOS TV\s*/, 'LG ').trim() || 'LG TV' };
  }, { waitMs: 4000, resendMs: 800 });
}

export function wakePacket(mac) {
  const address = Buffer.from(mac.replace(/[^0-9a-f]/gi, ''), 'hex');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(address)]);
}

function parseMessage(data) {
  try { return JSON.parse(data) ?? {}; } catch { return {}; }
}

const broadcastOf = ({ address, netmask }) => {
  const mask = netmask.split('.').map(Number);
  return address.split('.').map((part, i) => Number(part) | (~mask[i] & 255)).join('.');
};

async function sendWake(macs) {
  const networks = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal);
  const socket = createSocket('udp4');
  await new Promise((done, fail) => socket.once('error', fail).bind(done));
  socket.setBroadcast(true);
  const send = (packet, address) => new Promise((done) => socket.send(packet, 9, address, done));
  for (const mac of macs) for (const network of networks) await send(wakePacket(mac), broadcastOf(network));
  socket.close();
}

export function createTv({
  file, onSource = () => {}, find = findTv, wake = sendWake, urlFor = (host) => `wss://${host}:3001`,
  retryMs = 3000, offAfterMs = 20_000, pingMs = 10_000,
}) {
  let saved = null; // uuid, name, host, key, macs
  let asking = false;
  let problem = null;
  let link = null;
  let failures = 0;
  let stopped = false;
  let retryTimer = null;
  let offTimer = null;

  let on = false;
  let appId = null;
  let devices = [];
  let launchable = [];
  let reported;

  const report = () => {
    if (on && appId === null) return;
    const source = on ? appId : null;
    if (source === reported) return;
    reported = source;
    onSource(source);
  };

  let saving = Promise.resolve();
  const store = () => (saving = saveJson(file, saved?.key ? saved : {}, 0o600).catch((error) => console.error(error)));

  const unpair = (why) => {
    saved = null;
    asking = false;
    problem = why;
    on = false;
    appId = null;
    clearTimeout(offTimer);
    clearTimeout(retryTimer);
    const old = link;
    link = null;
    old?.ws.close();
    report();
    return store();
  };

  const retry = () => {
    if (stopped || !saved?.key) return;
    offTimer ??= setTimeout(() => { on = false; appId = null; report(); }, offAfterMs);
    failures++;
    retryTimer = setTimeout(async () => {
      if (failures % FIND_EVERY === 0) {
        const { uuid } = saved;
        const seen = await find(uuid).catch(() => null);
        if (stopped || saved?.uuid !== uuid) return;
        if (seen) saved.host = seen.host;
      }
      connect(false);
    }, retryMs);
  };

  function connect(pairing) {
    // The TV signs its own certificate, so there is no authority to check it against.
    const ws = new WebSocket(urlFor(saved.host), { rejectUnauthorized: false, handshakeTimeout: REPLY_MS });
    const waiting = new Map();
    const watching = new Map();
    const mine = { ws };
    let lastId = 0;
    let alive = true;
    link = mine;

    const send = (type, path, payload) => {
      const id = `${++lastId}`;
      ws.send(JSON.stringify({ type, id, uri: `ssap://${path}`, payload }));
      return id;
    };
    mine.request = (path, payload = {}) => new Promise((resolve, reject) => {
      const id = send('request', path, payload);
      const timer = setTimeout(() => { waiting.delete(id); reject(new TvUnavailable('The TV did not answer')); }, REPLY_MS);
      waiting.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
    });
    const watch = (path, handle, refused = () => {}) => watching.set(send('subscribe', path, {}), { handle, refused });

    const paired = (key) => {
      saved.key = key ?? saved.key;
      asking = false;
      problem = null;
      failures = 0;
      clearTimeout(offTimer);
      offTimer = null;
      store();
      let knowsPower = true;
      watch(POWER, (p) => { on = isOn(p); report(); }, () => { knowsPower = false; on = !!appId; report(); });
      watch(FOREGROUND, (p) => { appId = p.appId ?? ''; if (!knowsPower) on = !!appId; report(); });
      watch(INPUTS, (p) => { if (p.devices) devices = p.devices; });
      watch(APPS, (p) => { if (p.launchPoints) launchable = p.launchPoints; });
      mine.request(NETWORK).then((p) => {
        const macs = [p.wiredInfo?.macAddress, p.wifiInfo?.macAddress].filter(Boolean);
        if (saved && macs.length) { saved.macs = macs; store(); }
      }).catch(() => {});
    };

    ws.on('open', () => ws.send(JSON.stringify({
      type: 'register',
      id: 'register',
      payload: { forcePairing: false, pairingType: 'PROMPT', 'client-key': saved?.key, manifest: MANIFEST },
    })));
    ws.on('message', (data) => {
      if (link !== mine) return;
      const { type, id, payload = {}, error } = parseMessage(data);
      if (id === 'register') {
        if (type === 'registered') paired(payload['client-key']);
        else if (type === 'error' && pairing) unpair('The request was declined on the TV, or timed out. Connect again to retry.');
        else if (type === 'error') ws.close(); // a TV that is still starting up refuses, then accepts later
        else if (!pairing) unpair('The TV no longer recognises this dashboard. Connect it again.');
      } else if (watching.has(id)) {
        if (type === 'error') watching.get(id).refused(); else watching.get(id).handle(payload);
      } else if (waiting.has(id)) {
        const { resolve, reject } = waiting.get(id);
        waiting.delete(id);
        if (type === 'error') reject(new TvUnavailable(`The TV refused (${error})`)); else resolve(payload);
      }
    });

    const beat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, pingMs);
    ws.on('pong', () => { alive = true; });
    ws.on('error', () => {}); // always followed by close
    ws.on('close', () => {
      clearInterval(beat);
      for (const { reject } of waiting.values()) reject(new TvUnavailable('The TV disconnected'));
      if (link !== mine) return;
      link = null;
      if (asking) unpair('Could not connect to the TV. Check it is on, then try again.');
      else retry();
    });
  }

  const command = (path, payload) => {
    if (!on || link?.ws.readyState !== WebSocket.OPEN) throw new TvUnavailable('The TV is not on');
    return link.request(path, payload);
  };

  const device = (id) => devices.find((d) => d.appId === id);
  const app = (id) => launchable.find((a) => a.id === id);
  const isInput = (id) => INPUT_ID.test(id) || !!device(id);
  const titleOf = (id) => {
    if (isHome(id)) return 'Home screen';
    return tidyName(device(id)?.label ?? app(id)?.title
      ?? (id === LIVE_TV ? 'Live TV' : id.replace(/^com\.webos\.app\.hdmi(\d)$/, 'HDMI $1')));
  };

  // A console in standby is plugged in but not connected. The soundbar is on an HDMI socket too, but there is nothing to watch on it.
  const worthListing = (d) => d.appId === appId
    || ((d.connected !== false || d.hdmiPlugIn) && !d.subList?.some((s) => s.cecpDevType === AUDIO_SYSTEM));
  const listed = () => (saved?.key ? [
    LIVE_TV,
    ...devices.filter(worthListing).map((d) => d.appId),
    ...launchable.map((a) => a.id).filter((id) => !INPUT_ID.test(id) && !isHome(id)),
  ] : []);

  // Artwork is only ever fetched from the TV itself.
  const artUrl = (id) => {
    const address = app(id)?.largeIcon || app(id)?.icon;
    if (!URL.canParse(address)) return null;
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && url.hostname === new URL(urlFor(saved.host)).hostname ? url.href : null;
  };
  const tile = (id) => {
    const url = artUrl(id);
    const color = app(id)?.iconColor || app(id)?.bgColor;
    return {
      id,
      title: titleOf(id),
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : null,
      art: url && `/api/tv/art/${id}?v=${createHash('sha1').update(url).digest('hex').slice(0, 8)}`,
    };
  };
  const artwork = new Map();

  // Loads the saved pairing once, however often it is asked for.
  let starting = null;
  const start = () => (starting ??= loadJson(file).then((data) => {
    if (!data?.key || stopped) return;
    saved = data;
    connect(false);
  }));

  return {
    start,

    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(offTimer);
      const old = link;
      link = null;
      old?.ws.terminate();
      return saving; // so the key is never lost by stopping mid-save
    },

    async pair() {
      await start().catch(() => {}); // a damaged file has been reported; pairing again replaces it
      if (asking || saved?.key) return;
      asking = true;
      problem = null;
      const seen = await find().catch(() => null);
      if (!seen) {
        asking = false;
        problem = 'No LG TV was found. Check it is on and on the same Wi-Fi.';
        throw new TvUnavailable(problem);
      }
      if (stopped) return;
      saved = { ...seen };
      connect(true);
    },

    forget: () => unpair(null),

    async open(id) {
      if (!listed().includes(id)) throw new InvalidSetting('The TV does not have that app or input');
      await command('system.launcher/launch', { id });
    },

    async art(id) {
      const url = listed().includes(id) && artUrl(id);
      if (!url) throw new NoArt('There is no artwork for that');
      if (!artwork.has(url)) artwork.set(url, fetchImage(url).catch((error) => { artwork.delete(url); throw error; }));
      return artwork.get(url);
    },

    async media(action) {
      if (action !== 'play' && action !== 'pause') throw new InvalidSetting('Choose play or pause');
      await command(`media.controls/${action}`);
    },

    async power(want) {
      if (typeof want !== 'boolean') throw new InvalidSetting('Power must be true or false');
      if (want === on) return;
      if (!want) return void command('system/turnOff').catch(() => {}); // it may switch off before answering
      if (!saved?.macs?.length) throw new TvUnavailable('This TV has not shared what is needed to wake it');
      await wake(saved.macs);
    },

    snapshot: () => ({
      status: asking ? 'asking' : !saved?.key ? 'unpaired' : on ? 'on' : 'off',
      name: saved?.name ?? null,
      problem,
      current: on && appId !== null ? { id: appId, title: titleOf(appId), kind: isHome(appId) ? 'home' : isInput(appId) ? 'input' : 'app' } : null,
      ...arrange(listed().map(tile)),
    }),
  };
}
