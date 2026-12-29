import { header, search } from './ssdp.mjs';

const TIMEOUT_MS = 4000;
const START_MS = 4000; // how long a station gets to start; half a second is usual
const START_LOOK_MS = 100;

const named = (name) => class extends Error { name = name; };
export const InvalidSetting = named('InvalidSetting');
export const SpeakerOffline = named('SpeakerOffline');
export const SpeakerError = named('SpeakerError');

// Every control on the dashboard: numbers have a range, switches are true/false.
export const CONTROLS = {
  volume: { min: 0, max: 100 },
  mute: { switch: true },
  bass: { min: -10, max: 10 },
  treble: { min: -10, max: 10 },
  loudness: { switch: true },
  subOn: { switch: true },
  sub: { min: -15, max: 15 },
  height: { min: -10, max: 10 },
  speech: { min: 0, max: 4 },
  night: { switch: true },
};

export function checkSettings(settings) {
  for (const [key, value] of Object.entries(settings)) {
    const control = Object.hasOwn(CONTROLS, key) ? CONTROLS[key] : null;
    if (!control) throw new InvalidSetting(`Unknown control: ${key}`);
    const ok = control.switch
      ? typeof value === 'boolean'
      : Number.isInteger(value) && value >= control.min && value <= control.max;
    if (!ok) {
      const want = control.switch ? 'true or false' : `a whole number from ${control.min} to ${control.max}`;
      throw new InvalidSetting(`${key} must be ${want}`);
    }
  }
}

const RENDERING = ['/MediaRenderer/RenderingControl/Control', 'RenderingControl'];
const TRANSPORT = ['/MediaRenderer/AVTransport/Control', 'AVTransport'];
const DEVICE = ['/DeviceProperties/Control', 'DeviceProperties'];
const CONTENT = ['/MediaServer/ContentDirectory/Control', 'ContentDirectory'];
const ONE = { InstanceID: 0 };
const FAVOURITES = { ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 100, SortCriteria: '' };
const FROM_TV = 'x-sonos-htastream:';
const sourceOf = (uri) => (uri.startsWith(FROM_TV) ? 'tv' : 'music');
const FROM_GROUP = 'x-rincon:'; // playing whatever another room is
export const LIVE_STATION = 'object.item.audioItem.audioBroadcast';
const MASTER = { Channel: 'Master' };

async function request(url, options) {
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch (cause) {
    throw new SpeakerOffline('The speaker is not answering', { cause });
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const escapeXml = (text) => String(text).replace(/[&<>"']/g, (c) => `&${Object.keys(ENTITIES).find((name) => ENTITIES[name] === c)};`);
export const unescapeXml = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name]);

export const field = (xml, name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '';

export class Speaker {
  constructor(host) { this.host = host; }

  async call([path, service], action, args = {}) {
    const type = `urn:schemas-upnp-org:service:${service}:1`;
    const fields = Object.entries(args).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('');
    const { ok, status, text } = await request(`http://${this.host}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${type}#${action}"` },
      body: '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
        + 's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
        + `<u:${action} xmlns:u="${type}">${fields}</u:${action}></s:Body></s:Envelope>`,
    });
    if (!ok) throw new SpeakerError(`The speaker refused ${action} (error ${field(text, 'errorCode') || status})`);
    return text;
  }

  async get(name, args) {
    return Number(field(await this.call(RENDERING, `Get${name}`, { InstanceID: 0, ...args }), `Current${name}`));
  }

  set(name, value, args) {
    return this.call(RENDERING, `Set${name}`, { InstanceID: 0, ...args, [`Desired${name}`]: Number(value) });
  }

  async getEq(EQType) {
    return Number(field(await this.call(RENDERING, 'GetEQ', { InstanceID: 0, EQType }), 'CurrentValue'));
  }

  setEq(EQType, value) {
    return this.call(RENDERING, 'SetEQ', { InstanceID: 0, EQType, DesiredValue: Number(value) });
  }

  async read() {
    const [volume, mute, bass, treble, loudness, subOn, sub, height, speechOn, speechLevel, night, media, transport, zone] = await Promise.all([
      this.get('Volume', MASTER), this.get('Mute', MASTER),
      this.get('Bass'), this.get('Treble'), this.get('Loudness', MASTER),
      this.getEq('SubEnable'), this.getEq('SubGain'), this.getEq('HeightChannelLevel'),
      this.getEq('SpeechEnhanceEnabled'), this.getEq('DialogLevel'), this.getEq('NightMode'),
      this.call(TRANSPORT, 'GetMediaInfo', ONE), this.call(TRANSPORT, 'GetTransportInfo', ONE), this.call(DEVICE, 'GetZoneInfo'),
    ]);
    const uri = unescapeXml(field(media, 'CurrentURI'));
    const about = unescapeXml(field(media, 'CurrentURIMetaData'));
    const source = sourceOf(uri);
    return {
      volume, mute: !!mute, bass, treble, loudness: !!loudness,
      subOn: !!subOn, sub, height, speech: speechOn ? speechLevel : 0, night: !!night,
      source, audio: source === 'tv' ? describeAudio(Number(field(zone, 'HTAudioIn'))) : null,
      station: field(about, 'upnp:class') !== LIVE_STATION ? null : {
        uri,
        title: unescapeXml(field(about, 'dc:title')).trim(),
        playing: ['PLAYING', 'TRANSITIONING'].includes(field(transport, 'CurrentTransportState')),
      },
    };
  }

  async source() {
    return sourceOf(field(await this.call(TRANSPORT, 'GetMediaInfo', ONE), 'CurrentURI'));
  }

  async favourites() {
    return unescapeXml(field(await this.call(CONTENT, 'Browse', FAVOURITES), 'Result'));
  }

  load(uri, metadata = '') {
    return this.call(TRANSPORT, 'SetAVTransportURI', { ...ONE, CurrentURI: uri, CurrentURIMetaData: metadata });
  }

  async play({ uri, metadata }) {
    const now = field(await this.call(TRANSPORT, 'GetMediaInfo', ONE), 'CurrentURI');
    if (now.startsWith(FROM_GROUP)) await this.call(TRANSPORT, 'BecomeCoordinatorOfStandaloneGroup', ONE);
    await this.load(uri, metadata);
    try {
      await this.call(TRANSPORT, 'Play', { ...ONE, Speed: 1 });
      await this.started();
    } catch (error) {
      await this.playTv().catch(() => {}); // better the TV's sound than none
      throw error;
    }
  }

  // The speaker agrees to play anything. If it can't, it stops again a moment later without saying why.
  async started() {
    const from = performance.now();
    for (let starting = false; ;) {
      const now = field(await this.call(TRANSPORT, 'GetTransportInfo', ONE), 'CurrentTransportState');
      const waited = performance.now() - from;
      if (now === 'STOPPED' && (starting || waited > START_MS / 4)) throw new SpeakerError("The speaker won't play that station. Check that it plays in the Sonos app.");
      if (!['STOPPED', 'TRANSITIONING'].includes(now) || waited > START_MS) return;
      starting ||= now === 'TRANSITIONING';
      await new Promise((done) => setTimeout(done, START_LOOK_MS));
    }
  }

  async stop() {
    await this.call(TRANSPORT, 'Stop', ONE);
  }

  // The TV's sound starts by itself, without being told to play.
  async playTv() {
    const { text } = await request(`http://${this.host}/xml/device_description.xml`);
    const id = /<UDN>uuid:(\w+)<\/UDN>/.exec(text)?.[1];
    if (!id) throw new SpeakerError('The speaker did not say how to return to the TV');
    await this.load(`${FROM_TV}${id}:spdif`);
  }

  async write(settings) {
    checkSettings(settings);
    const send = {
      volume: (v) => this.set('Volume', v, MASTER),
      mute: (v) => this.set('Mute', v, MASTER),
      bass: (v) => this.set('Bass', v),
      treble: (v) => this.set('Treble', v),
      loudness: (v) => this.set('Loudness', v, MASTER),
      subOn: (v) => this.setEq('SubEnable', v),
      sub: (v) => this.setEq('SubGain', v),
      height: (v) => this.setEq('HeightChannelLevel', v),
      night: (v) => this.setEq('NightMode', v),
      // The Arc Ultra keeps the level and the on/off switch separately.
      speech: async (v) => {
        if (v) await this.setEq('DialogLevel', v);
        await this.setEq('SpeechEnhanceEnabled', v > 0);
      },
    };
    for (const [key, value] of Object.entries(settings)) await send[key](value);
  }
}

const NO_SIGNAL = new Set([0, 21, 22]);
const CODECS = {
  2: 'PCM', 56: 'Dolby', 57: 'Dolby', 58: 'Dolby Digital Plus', 60: 'Dolby TrueHD', 62: 'Dolby PCM',
  59: 'Dolby Atmos', 61: 'Dolby Atmos', 63: 'Dolby Atmos', 64: 'AAC', 65: 'DTS', 66: 'DTS', 67: 'DTS',
};

// The low 16 bits name the codec; the top byte counts the main channels and the next nibble the sub channels.
export function describeAudio(code) {
  const codec = code & 0xffff;
  const main = code >>> 24;
  if (NO_SIGNAL.has(codec)) return 'No signal';
  if (!main) return { 2: 'Stereo', 7: 'Dolby 2.0', 18: 'Dolby 5.1' }[code] ?? CODECS[codec] ?? null;
  const name = CODECS[codec];
  if (!name || name === 'Dolby Atmos') return name ?? null;
  return `${name} ${main}.${(code >>> 20) & 0xf}`;
}

export const parseLocation = (reply) => (/sonos/i.test(reply) ? header(reply, 'location') : null);

export async function findRoom(locations, room) {
  const found = await Promise.all(locations.map(async (location) => {
    const { text } = await request(location).catch(() => ({ text: '' }));
    return { host: new URL(location).host, room: field(text, 'roomName'), model: field(text, 'modelName').replace(/^Sonos /, '') };
  }));
  return found.find((s) => s.room.toLowerCase() === room.toLowerCase()) ?? null;
}

export async function discover(room, options) {
  const match = (reply) => {
    const location = parseLocation(reply);
    return location && findRoom([location], room);
  };
  try {
    return await search('urn:schemas-upnp-org:device:ZonePlayer:1', match, options);
  } catch (cause) {
    throw new SpeakerOffline('Could not search the network', { cause });
  }
}

// Keeps hold of the speaker, and searches again if it stops answering (its address can change).
export function createLink(find) {
  let finding = null;
  const locate = () => (finding ??= find().then((found) => {
    if (!found) throw new SpeakerOffline('The speaker was not found on this network');
    return { info: found, speaker: new Speaker(found.host) };
  }));
  return {
    async run(work) {
      const attempt = locate();
      try {
        const { speaker, info } = await attempt;
        return await work(speaker, info);
      } catch (error) {
        if (error.name === 'SpeakerOffline' && finding === attempt) finding = null;
        throw error;
      }
    },
  };
}
