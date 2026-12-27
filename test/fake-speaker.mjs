// A stand-in for the Arc Ultra that speaks the same local protocol, seeded with the values read from the real one.
import { createServer } from 'node:http';

const EQ = {
  NightMode: 0, DialogLevel: 2, SpeechEnhanceEnabled: 0,
  SubGain: 6, SubEnable: 1, HeightChannelLevel: 5,
};

export async function startFakeSpeaker({ roomName = 'Living Room', modelName = 'Sonos Arc Ultra' } = {}) {
  const speaker = {
    values: { Volume: 20, Mute: 0, Bass: 2, Treble: 0, Loudness: 1, ...EQ },
    audioIn: 33554494,
    uri: 'x-sonos-htastream:RINCON_FAKE:spdif',
    writes: [],
    failWrites: false,
  };

  const answer = (action, arg) => {
    const { values } = speaker;
    if (action === 'GetMediaInfo') return { CurrentURI: speaker.uri };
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
      return res.end(`<root><device><roomName>${roomName}</roomName><modelName>${modelName}</modelName></device></root>`);
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const action = /#(\w+)/.exec(req.headers.soapaction ?? '')?.[1] ?? '';
    const arg = Object.fromEntries([...body.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1], m[2]]));
    const reply = speaker.failWrites && action.startsWith('Set') ? null : answer(action, arg);
    if (!reply) {
      res.statusCode = 500;
      return res.end('<s:Fault><detail><UPnPError><errorCode>402</errorCode></UPnPError></detail></s:Fault>');
    }
    const fields = Object.entries(reply).map(([k, v]) => `<${k}>${v}</${k}>`).join('');
    res.end(`<s:Envelope><s:Body><u:${action}Response>${fields}</u:${action}Response></s:Body></s:Envelope>`);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  speaker.host = `127.0.0.1:${server.address().port}`;
  speaker.location = `http://${speaker.host}/xml/device_description.xml`;
  speaker.stop = () => new Promise((done) => { server.close(done); server.closeAllConnections(); });
  return speaker;
}
