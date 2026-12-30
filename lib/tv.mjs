import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import { NoArt, fetchImage } from './art.mjs';
import { parseProgramme, tidyChannel } from './live.mjs';
import { InvalidSetting } from './sonos.mjs';
import { header, search } from './ssdp.mjs';
import { loadJson, saveJson } from './store.mjs';
import { arrange, openTiles, tidyName } from './tiles.mjs';

export class TvUnavailable extends Error { name = 'TvUnavailable'; }

const REPLY_MS = 5000;
const OVERRUN_MS = 60_000; // how long a finished programme stays up while waiting for the next
const LIST_MS = 10 * 60_000; // how long to go on using the channel list before asking again
const TUNE_MS = 10_000; // how long Live TV gets to appear before a channel is chosen
const MESSAGE_LENGTH = 80; // about two lines, and readable before the TV takes it away. The page has the same limit
const AERIAL = 1; // how the TV labels channels that don't come from a satellite dish
const FIND_EVERY = 6; // failed connections before checking whether the TV has a new address

const FOREGROUND = 'com.webos.applicationManager/getForegroundAppInfo';
const POWER = 'com.webos.service.tvpower/power/getPowerState';
const APPS = 'com.webos.applicationManager/listLaunchPoints';
const INPUTS = 'tv/getExternalInputList';
const CHANNEL = 'tv/getCurrentChannel';
const PROGRAMME = 'tv/getChannelCurrentProgramInfo';
const CHANNELS = 'tv/getChannelList';
const OPEN_CHANNEL = 'tv/openChannel';
const NETWORK = 'com.webos.service.connectionmanager/getinfo';
const POINTER = 'com.webos.service.networkinput/getPointerInputSocket';
const TOAST = 'system.notifications/createToast';

export const LIVE_TV = 'com.webos.app.livetv';
const INPUT_ID = /^com\.webos\.app\.(livetv|hdmi\d|externalinput\.\w+)$/;
const HOME = new Set(['', 'com.webos.app.home', 'com.webos.app.screensaver', 'com.palm.app.settings']);
const AUDIO_SYSTEM = 5; // how HDMI devices label a soundbar or receiver
export const isHome = (id) => HOME.has(id);

const BUTTONS = new Map(Object.entries({ up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', ok: 'ENTER', back: 'BACK', home: 'HOME' }));

const PERMISSIONS = [
  'LAUNCH', 'CONTROL_POWER', 'CONTROL_INPUT_TV', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'READ_APP_STATUS',
  'READ_RUNNING_APPS', 'READ_INSTALLED_APPS', 'READ_INPUT_DEVICE_LIST', 'READ_NETWORK_STATE', 'READ_POWER_STATE',
  'READ_CURRENT_CHANNEL', 'READ_TV_CHANNEL_LIST',
];
// What a TV connected before these were added hasn't allowed yet.
const EXTRAS = { remote: 'CONTROL_MOUSE_AND_KEYBOARD', messages: 'WRITE_NOTIFICATION_TOAST' };
// A new key asks for everything. A saved one goes on asking only for what it was granted, so the TV has no reason to question it.
const registration = ({ key, ...allowed } = {}) => JSON.stringify({
  type: 'register',
  id: 'register',
  payload: {
    forcePairing: false,
    pairingType: 'PROMPT',
    'client-key': key,
    manifest: { manifestVersion: 1, appVersion: '1.0', permissions: [...PERMISSIONS, ...Object.keys(EXTRAS).filter((what) => !key || allowed[what]).map((what) => EXTRAS[what])] },
  },
});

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
  file, tilesFile, onSource = () => {}, onLive = () => {}, find = findTv, wake = sendWake, urlFor = (host) => `wss://${host}:3001`,
  retryMs = 3000, offAfterMs = 20_000, pingMs = 10_000, rolloverMs = 3000, recheckMs = 15_000, liveRetryMs = 400, guideRetryMs = 60_000, allowMs = 120_000,
}) {
  let saved = null; // uuid, name, host, key, macs, and whether the key allows the remote and messages
  let tiles; // the main ones, in order
  let asking = false;
  let problem = null;
  let link = null;
  let request = null; // the connection asking for the remote and messages
  let requestProblem = null;
  let failures = 0;
  let stopped = false;
  let retryTimer = null;
  let offTimer = null;

  let on = false;
  let appId = null;
  let devices = [];
  let launchable = [];
  let channel = null; // id, name, number
  let programme = null; // with the id of the channel it belongs to
  let liveTimer = null;
  let reported;
  let lineup = null; // the channels, and when to ask for them again
  let tuning = 0; // counts requests, so only the latest is followed through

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
    lineup = null;
    asking = false;
    problem = why;
    on = false;
    appId = null;
    clearTimeout(offTimer);
    clearTimeout(retryTimer);
    endRequest(null);
    const old = link;
    link = null;
    old?.ws.close();
    report();
    return store();
  };

  const endRequest = (why) => {
    const old = request;
    request = null;
    requestProblem = why;
    old?.terminate();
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

  // The TV signs its own certificate, so there is no authority to check it against.
  const openSocket = (url) => new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: REPLY_MS });

  function connect(pairing) {
    const ws = openSocket(urlFor(saved.host));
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

    // Buttons go to a second socket, at an address the TV gives out. It is kept open, as the next press is often close behind.
    let pointer = null;
    const openPointer = async () => {
      const { socketPath } = await mine.request(POINTER);
      if (!URL.canParse(socketPath) || new URL(socketPath).hostname !== new URL(ws.url).hostname) throw new TvUnavailable('The TV did not offer its remote');
      const socket = openSocket(socketPath);
      await new Promise((done, fail) => {
        socket.on('open', done);
        socket.on('error', () => {}); // always followed by close
        socket.on('close', () => fail(new TvUnavailable('The TV did not open its remote')));
      });
      return socket;
    };
    const closePointer = () => {
      const old = pointer;
      pointer = null;
      old?.then((socket) => socket.terminate(), () => {});
    };
    mine.press = async (name) => {
      if (!pointer) {
        const opening = openPointer();
        const forget = () => { if (pointer === opening) pointer = null; };
        pointer = opening;
        opening.then((socket) => socket.on('close', forget), forget);
      }
      const socket = await pointer;
      if (socket.readyState !== WebSocket.OPEN) throw new TvUnavailable('The TV closed its remote');
      socket.send(`type:button\nname:${name}\n\n`);
    };

    const watch = (path, handle, refused = () => {}) => {
      const id = send('subscribe', path, {});
      watching.set(id, { handle, refused });
      return id;
    };
    const unwatch = (id) => {
      if (watching.delete(id)) ws.send(JSON.stringify({ type: 'unsubscribe', id }));
    };

    // The TV only gives channel details while Live TV is on screen. It refuses for a moment after Live TV appears, and
    // quietly stops announcing changes once it is left, so subscribe afresh on every return and soon after a refusal.
    const watched = { channel: null, programme: null };
    let misses = 0;
    const later = (ms, work) => {
      clearTimeout(liveTimer);
      if (link === mine) liveTimer = setTimeout(work, ms);
    };
    // Announced whether or not it is news. The rechecks below bring it round at least once a minute.
    const tuneTo = (p) => {
      channel = { id: p.channelId, name: tidyChannel(p.channelName), number: p.channelNumber ?? null };
      onLive();
    };
    const setChannel = (p) => {
      if (!p.channelId) return;
      const moved = channel && channel.id !== p.channelId;
      tuneTo(p);
      if (moved && !watched.programme) { misses = 0; followLive(); } // the last channel may have had no guide
    };
    const setProgramme = (p) => {
      const parsed = parseProgramme(p);
      if (!parsed) return missed();
      programme = { ...parsed, channelId: p.channelId };
      tuneTo(p); // the TV can answer this while still refusing to name the channel
      if (!watched.channel) return missed();
      misses = 0;
      const ends = parsed.end ? Math.max(new Date(parsed.end) - Date.now(), 0) + rolloverMs : Infinity;
      later(Math.min(ends, recheckMs), recheck);
    };
    // Announcements can go missing, so look again now and then, and as soon as a programme should have finished.
    const recheck = () => {
      if (link !== mine || appId !== LIVE_TV) return;
      mine.request(CHANNEL).then((p) => (p.channelId === channel?.id ? mine.request(PROGRAMME).then(setProgramme) : followLive())).catch(missed);
    };
    const missed = () => later(Math.min(liveRetryMs * 2 ** misses++, guideRetryMs), followLive);
    const followLive = () => {
      if (link !== mine || appId !== LIVE_TV) return;
      unwatch(watched.channel);
      unwatch(watched.programme);
      watched.channel = watch(CHANNEL, setChannel, () => { watched.channel = null; missed(); });
      watched.programme = watch(PROGRAMME, setProgramme, () => { watched.programme = null; missed(); });
    };

    const paired = (key) => {
      saved.key = key ?? saved.key;
      if (pairing) allowExtras();
      asking = false;
      problem = null;
      failures = 0;
      clearTimeout(offTimer);
      offTimer = null;
      store();
      let knowsPower = true;
      watch(POWER, (p) => { on = isOn(p); if (!on) closePointer(); report(); }, () => { knowsPower = false; on = !!appId; report(); });
      let before = null; // on this connection, as a new one has to ask for the channel afresh
      watch(FOREGROUND, (p) => {
        appId = p.appId ?? '';
        if (!knowsPower) on = !!appId;
        report();
        if (appId !== before) { before = appId; misses = 0; followLive(); }
      });
      watch(INPUTS, (p) => { if (p.devices) devices = p.devices; });
      watch(APPS, (p) => { if (p.launchPoints) launchable = p.launchPoints; });
      mine.request(NETWORK).then((p) => {
        const macs = [p.wiredInfo?.macAddress, p.wifiInfo?.macAddress].filter(Boolean);
        if (saved && macs.length) { saved.macs = macs; store(); }
      }).catch(() => {});
    };

    ws.on('open', () => ws.send(registration(saved ?? {})));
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
        if (type === 'error') reject(Object.assign(new TvUnavailable(`The TV refused (${error})`), { denied: /^401/.test(error) })); else resolve(payload);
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
      closePointer();
      if (link === mine) clearTimeout(liveTimer);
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

  const allowExtras = () => { for (const what in EXTRAS) saved[what] = true; };

  // Asks on a connection of its own, so the one in use carries on whatever the answer.
  const askForExtras = () => {
    const ws = openSocket(urlFor(saved.host));
    const timer = setTimeout(() => { if (request === ws) endRequest('The request on the TV timed out.'); }, allowMs);
    request = ws;
    requestProblem = null;
    ws.on('open', () => ws.send(registration()));
    ws.on('message', (data) => {
      const { type, id, payload = {} } = parseMessage(data);
      if (request !== ws || id !== 'register') return;
      if (type === 'error') return endRequest('The request was declined on the TV, or timed out.');
      if (type !== 'registered' || !payload['client-key']) return;
      endRequest(null);
      saved.key = payload['client-key'];
      allowExtras();
      store();
      clearTimeout(retryTimer);
      clearTimeout(liveTimer);
      const old = link;
      connect(false);
      old?.ws.close();
    });
    ws.on('error', () => {}); // always followed by close
    ws.on('close', () => {
      clearTimeout(timer);
      if (request === ws) endRequest('The TV disconnected before the request was accepted.');
    });
  };

  // For when the TV takes back something it had allowed.
  const withdraw = (what, message) => (error) => {
    if (!error.denied || !saved) throw error;
    saved[what] = false;
    store();
    throw new TvUnavailable(message);
  };
  const extra = (what) => {
    const ready = !!saved?.key && !!saved[what];
    return { status: ready ? 'ready' : request ? 'asking' : 'needed', problem: ready ? null : requestProblem };
  };

  const channels = async () => {
    if (!on) return null;
    if (lineup && Date.now() < lineup.until) return lineup.list;
    const { channelList = [] } = await command(CHANNELS);
    const list = channelList
      .filter((c) => c.channelTypeId === AERIAL && c.TV && !c.Invisible && !c.skipped)
      .map((c) => ({ id: c.channelId, number: String(c.channelNumber), name: tidyChannel(c.channelName), hd: !!c.HDTV, serviceId: String(c.SVCID) }))
      .sort((a, b) => a.number - b.number);
    lineup = { list, until: Date.now() + LIST_MS };
    return list;
  };

  // Live TV can't change channel in its first moments on screen, and says so by not naming the one it is on.
  const liveTvReady = async (wanted) => {
    const end = Date.now() + TUNE_MS;
    while (wanted()) {
      const ready = await command(CHANNEL).then((p) => !!p.channelId, () => false);
      if (ready) return;
      if (Date.now() > end) throw new TvUnavailable('Live TV did not open');
      await new Promise((done) => setTimeout(done, liveRetryMs));
    }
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

  const live = () => {
    if (!on || appId !== LIVE_TV || !channel) return null;
    const { channelId, ...details } = programme ?? {};
    const over = details.end && Date.now() > Date.parse(details.end) + OVERRUN_MS;
    return { id: channel.id, channel: channel.name, number: channel.number, programme: channelId === channel.id && !over ? details : null };
  };

  // Loads the chosen tiles and the saved pairing once, however often it is asked for.
  let starting = null;
  const start = () => (starting ??= (async () => {
    if (tilesFile) tiles = await openTiles(tilesFile);
    const data = await loadJson(file);
    if (!data?.key || stopped) return;
    saved = data;
    connect(false);
  })());

  return {
    start,
    live,

    stop() {
      stopped = true;
      clearTimeout(liveTimer);
      clearTimeout(retryTimer);
      clearTimeout(offTimer);
      endRequest(null);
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
      tuning++; // a channel still being opened is no longer wanted
      await command('system.launcher/launch', { id });
    },

    channels,

    async tune(id) {
      if (!on) throw new TvUnavailable('The TV is not on');
      if (!(await channels()).some((c) => c.id === id)) throw new InvalidSetting('The TV does not have that channel');
      const mine = ++tuning;
      const wanted = () => mine === tuning;
      if (appId !== LIVE_TV) {
        await command('system.launcher/launch', { id: LIVE_TV });
        await liveTvReady(wanted);
      }
      if (wanted()) await command(OPEN_CHANNEL, { channelId: id });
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

    async press(button) {
      const name = BUTTONS.get(button);
      if (!name) throw new InvalidSetting('The remote does not have that button');
      if (!on || link?.ws.readyState !== WebSocket.OPEN) throw new TvUnavailable('The TV is not on');
      if (!saved.remote) throw new TvUnavailable('Allow the remote on the TV first');
      await link.press(name).catch(withdraw('remote', 'The TV no longer allows the remote. Allow it again.'));
    },

    async message(text) {
      const message = typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
      if (!message) throw new InvalidSetting('Write a message first');
      if (message.length > MESSAGE_LENGTH) throw new InvalidSetting(`Keep messages to ${MESSAGE_LENGTH} characters`);
      if (!on) throw new TvUnavailable('The TV is not on');
      if (!saved.messages) throw new TvUnavailable('Allow messages on the TV first');
      await command(TOAST, { message }).catch(withdraw('messages', 'The TV no longer allows messages. Allow them again.'));
    },

    // `what` is the remote or messages, though one request covers both.
    async allow(what) {
      if (request || saved?.[what]) return;
      if (!on || link?.ws.readyState !== WebSocket.OPEN) throw new TvUnavailable('The TV is not on');
      askForExtras();
    },

    async power(want) {
      if (typeof want !== 'boolean') throw new InvalidSetting('Power must be true or false');
      if (want === on) return;
      if (!want) return void command('system/turnOff').catch(() => {}); // it may switch off before answering
      if (!saved?.macs?.length) throw new TvUnavailable('This TV has not shared what is needed to wake it');
      await wake(saved.macs);
    },

    // Radio stations sit in among the TV's own tiles.
    snapshot: (stations) => ({
      status: asking ? 'asking' : !saved?.key ? 'unpaired' : on ? 'on' : 'off',
      name: saved?.name ?? null,
      problem,
      remote: extra('remote'),
      messages: extra('messages'),
      current: on && appId !== null ? { id: appId, title: titleOf(appId), kind: isHome(appId) ? 'home' : isInput(appId) ? 'input' : 'app' } : null,
      live: live(),
      ...arrange(listed().map(tile), tiles, stations),
    }),
  };
}
