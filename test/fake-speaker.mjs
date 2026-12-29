// A stand-in for the Arc Ultra that speaks the same local protocol, seeded with the values read from the real one.
import { createServer } from 'node:http';

const EQ = {
  NightMode: 0, DialogLevel: 2, SpeechEnhanceEnabled: 0,
  SubGain: 6, SubEnable: 1, HeightChannelLevel: 5,
};

const TV_URI = 'x-sonos-htastream:RINCON_FAKE:spdif';
const BROADCAST = 'object.item.audioItem.audioBroadcast';
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ENTITIES[c]);
const unescape = (text) => text.replace(/&(?:amp|lt|gt|quot|apos);/g, (e) => Object.keys(ENTITIES).find((c) => ENTITIES[c] === e));
const didl = (items) => `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">${items}</DIDL-Lite>`;

// Favourites as the real speaker keeps them: BBC Sounds stations, and a folder that can't be played.
export const favourite = (title, { name, kind = BROADCAST, type = 'instantPlay', sid = 325, art = `https://sounds.example/${name}.png` }) => ({
  title,
  type,
  uri: type === 'instantPlay' ? `x-sonosapi-stream:stations~playable~~${name}~~urn%3Abbc%3Aradio%3Anetwork%3A${name}?sid=${sid}&flags=100&sn=6` : '',
  metadata: didl(`<item id="10090064${name}" parentID="10090064${name}" restricted="true"><dc:title>${escape(`${title} `)}</dc:title><upnp:class>${kind}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON83207_X_#Svc83207-0-Token</desc></item>`),
  art,
});
export const RADIO_2 = favourite('Radio 2', { name: 'bbc_radio_two' });
export const RADIO_4_EXTRA = favourite('Radio 4 Extra', { name: 'bbc_radio_four_extra' });
const LISTEN_LIVE = favourite('Listen Live', { name: 'listen_live', kind: 'object.container', type: 'shortcut', art: null });

const listing = (favourites) => didl(favourites.map(({ title, type, uri, metadata, art }, i) => `<item id="FV:2/${i + 1}" parentID="FV:2" restricted="false"><dc:title>${escape(title)}</dc:title>`
  + `<upnp:class>object.itemobject.item.sonos-favorite</upnp:class><r:ordinal>${i}</r:ordinal>${uri ? `<res protocolInfo="x-sonosapi-stream:*:*:*">${escape(uri)}</res>` : '<res></res>'}`
  + `${art ? `<upnp:albumArtURI>${escape(art)}</upnp:albumArtURI>` : ''}<r:type>${type}</r:type><r:description>BBC Sounds</r:description><r:resMD>${escape(metadata)}</r:resMD></item>`).join(''));

// Once loaded, the real speaker gives a station a different address.
const settled = (uri) => uri.replace('x-sonosapi-stream:', 'x-sonosapi-hls:').replaceAll('~', '%7e').replaceAll('%3A', '%3a').replace('flags=100', 'flags=8488');

export async function startFakeSpeaker({ roomName = 'Living Room', modelName = 'Sonos Arc Ultra' } = {}) {
  const speaker = {
    values: { Volume: 20, Mute: 0, Bass: 2, Treble: 0, Loudness: 1, ...EQ },
    audioIn: 33554494,
    uri: TV_URI,
    transport: 'PLAYING',
    favourites: [LISTEN_LIVE, RADIO_2, RADIO_4_EXTRA],
    actions: [], // what it was told to play, stop or leave
    writes: [],
    failWrites: false,
    failPlay: false,
    starting: [], // what it reports, look by look, after being told to play
    failBrowse: false,
  };
  let next = [];
  let loaded = {}; // the last address it was given, and what came with it

  const transport = {
    SetAVTransportURI: ({ CurrentURI, CurrentURIMetaData }) => {
      if (speaker.uri.startsWith('x-rincon:')) return null; // only the head of a group can be told what to play
      const title = /<dc:title>([^<]*)</.exec(CurrentURIMetaData)?.[1].trim();
      const kind = /<upnp:class>([^<]*)</.exec(CurrentURIMetaData)?.[1];
      speaker.uri = settled(CurrentURI);
      speaker.transport = CurrentURI === TV_URI ? 'PLAYING' : 'STOPPED';
      loaded = { uri: speaker.uri, metadata: kind ? didl(`<item id="-1" parentID="-1" restricted="true"><dc:title>${title}</dc:title><upnp:class>${kind}</upnp:class></item>`) : '' };
      return {};
    },
    Play: () => {
      if (speaker.failPlay) return null;
      speaker.transport = 'PLAYING';
      next = [...speaker.starting];
      return {};
    },
    Stop: () => { speaker.transport = 'STOPPED'; return {}; },
    BecomeCoordinatorOfStandaloneGroup: () => { speaker.uri = 'x-rincon-queue:RINCON_FAKE#0'; return {}; },
  };

  const answer = (action, arg) => {
    const { values } = speaker;
    if (action in transport) {
      speaker.actions.push(action);
      return transport[action](arg);
    }
    if (action === 'GetMediaInfo') return { CurrentURI: speaker.uri, CurrentURIMetaData: loaded.uri === speaker.uri ? loaded.metadata : '' };
    if (action === 'GetTransportInfo') {
      if (next.length) speaker.transport = next.shift();
      return { CurrentTransportState: speaker.transport };
    }
    if (action === 'Browse') return speaker.failBrowse || arg.ObjectID !== 'FV:2' ? null : { Result: listing(speaker.favourites) };
    if (action === 'GetZoneInfo') return { HTAudioIn: speaker.audioIn };
    if (action === 'GetEQ') return arg.EQType in EQ ? { CurrentValue: values[arg.EQType] } : null;
    if (action === 'SetEQ') {
      if (!(arg.EQType in EQ)) return null;
      values[arg.EQType] = Number(arg.DesiredValue);
      speaker.writes.push([arg.EQType, values[arg.EQType]]);
      return {};
    }
    const [, verb, name] = /^(Get|Set)(\w+)$/.exec(action) ?? [];
    if (!(name in values)) return null;
    if (verb === 'Get') return { [`Current${name}`]: values[name] };
    values[name] = Number(arg[`Desired${name}`]);
    speaker.writes.push([name, values[name]]);
    return {};
  };

  const server = createServer(async (req, res) => {
    if (req.url === '/xml/device_description.xml') {
      return res.end(`<root><device><roomName>${roomName}</roomName><modelName>${modelName}</modelName><UDN>uuid:RINCON_FAKE</UDN></device></root>`);
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const action = /#(\w+)/.exec(req.headers.soapaction ?? '')?.[1] ?? '';
    const arg = Object.fromEntries([...body.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1], unescape(m[2])]));
    const reply = speaker.failWrites && action.startsWith('Set') ? null : answer(action, arg);
    if (!reply) {
      res.statusCode = 500;
      return res.end('<s:Fault><detail><UPnPError><errorCode>402</errorCode></UPnPError></detail></s:Fault>');
    }
    const fields = Object.entries(reply).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('');
    res.end(`<s:Envelope><s:Body><u:${action}Response>${fields}</u:${action}Response></s:Body></s:Envelope>`);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  speaker.host = `127.0.0.1:${server.address().port}`;
  speaker.location = `http://${speaker.host}/xml/device_description.xml`;
  speaker.stop = () => new Promise((done) => { server.close(done); server.closeAllConnections(); });
  return speaker;
}
