// A stand-in for the LG TV that speaks the same local protocol, including the on-screen pairing request.
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

const SSAP = 'ssap://';
// In the order a real LG G1 lists them.
export const APPS = [
  { id: 'com.fvp.fve', title: 'Explore Freeview Play', iconColor: '#0c101c' },
  { id: 'amazon', title: 'Prime Video', iconColor: '#0578ff' },
  { id: 'com.disney.disneyplus-prod', title: 'Disney+', iconColor: '#054553' },
  { id: 'netflix', title: 'Netflix', iconColor: '#ffffff' },
  { id: 'com.apple.appletv', title: 'Apple TV', iconColor: '#000000' },
  { id: 'com.wbd.stream', title: 'HBO Max', iconColor: '#00030c' },
  { id: 'youtube.leanback.v4', title: 'YouTube', iconColor: '#ffffff' },
  { id: 'lgchannels.uk', title: 'LG Channels', iconColor: '#ffffff' },
];
// The smallest thing that is recognisably a PNG.
export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
export const MORE_APPS = ['Prime Video', 'BBC iPlayer', 'ITVX', 'Apple TV', 'Channel 4', 'Spotify'].map((title) => ({ id: title.toLowerCase().replace(/\W+/g, '.'), title }));
export const INPUTS = [
  // As a real LG G1 reports them: a console that is on, the soundbar, a console in standby, and an empty socket.
  { id: 'HDMI_1', label: 'PlayStation 5', appId: 'com.webos.app.hdmi1', connected: true, hdmiPlugIn: true, subList: [{ osdName: 'PlayStation 5', cecpDevType: 4 }] },
  { id: 'HDMI_2', label: 'Arc Ultra', appId: 'com.webos.app.hdmi2', connected: true, hdmiPlugIn: true, subList: [{ osdName: 'Arc Ultra', cecpDevType: 5 }] },
  { id: 'HDMI_3', label: 'Switch2 Game Console', appId: 'com.webos.app.hdmi3', connected: false, hdmiPlugIn: true, subList: [{ brandName: 'Switch2' }] },
  { id: 'HDMI_4', label: 'HDMI 4', appId: 'com.webos.app.hdmi4', connected: false, hdmiPlugIn: false, subList: [] },
  { id: 'MVPD_IP-lgchannels.uk', label: 'LG Channels', appId: 'lgchannels.uk', connected: true, subList: [] },
];

export async function startFakeTv({ port = 0, answer = 'accept', deny = [], apps = APPS, inputs = INPUTS, art = () => PNG } = {}) {
  const http = createServer((req, res) => {
    tv.artRequests.push(req.url);
    const image = tv.art(decodeURIComponent(req.url.split('/')[2]));
    res.writeHead(image ? 200 : 404).end(image); // like the real TV, it doesn't say what type it is
  });
  await new Promise((done) => http.listen(port, '127.0.0.1', done));
  const server = new WebSocketServer({ server: http });
  const { port: opened } = http.address();
  const withArt = (app) => ({ largeIcon: `http://127.0.0.1:${opened}/resources/${encodeURIComponent(app.id)}/large.png`, ...app });
  const tv = {
    answer, deny, art, artRequests: [], app: 'netflix', power: { state: 'Active' },
    channel: { name: 'BBC ONE WMidHD', number: '101', programme: { name: 'Call the Midwife', about: '3/3. Poplar comes together. [S,AD] [HD]', from: -1800, to: 1800 } },
    requests: [], registrations: [], keys: new Set(), prompts: 0,
    port: opened,
    url: `ws://127.0.0.1:${opened}`,
  };
  const watchers = new Set();
  const tell = (path) => { for (const w of watchers) if (w.path === path) w.send(); };

  // Channel details are only available while Live TV is on screen, and not for its first moments there.
  let tunedAt = 0;
  const stamp = (seconds) => {
    const d = new Date(Date.now() + seconds * 1000);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(',');
  };
  const onLiveTv = (details) => (tv.app === 'com.webos.app.livetv' && Date.now() >= tunedAt ? { channelId: `1_${tv.channel.number}`, channelName: tv.channel.name, channelNumber: tv.channel.number, ...details } : null);
  const read = {
    'tv/getCurrentChannel': () => onLiveTv({}),
    'tv/getChannelCurrentProgramInfo': () => {
      const { programme } = tv.channel;
      if (!programme) return null;
      return onLiveTv({ programName: programme.name, description: programme.about, localStartTime: programme.start ?? stamp(programme.from), localEndTime: programme.end ?? stamp(programme.to) });
    },
    'com.webos.applicationManager/getForegroundAppInfo': () => ({ appId: tv.app }),
    'com.webos.service.tvpower/power/getPowerState': () => tv.power,
    'com.webos.applicationManager/listLaunchPoints': () => ({ launchPoints: apps.map(withArt) }),
    'tv/getExternalInputList': () => ({ devices: inputs }),
    'com.webos.service.connectionmanager/getinfo': () => ({ wiredInfo: { macAddress: '10:20:30:40:50:60' }, wifiInfo: { macAddress: 'a0:b0:c0:d0:e0:f0' } }),
  };
  const act = {
    'system.launcher/launch': ({ id }) => tv.setApp(id),
    'system/turnOff': () => tv.setPower('Active Standby'),
    'media.controls/play': () => {},
    'media.controls/pause': () => {},
  };

  server.on('connection', (ws) => {
    let paired = false;
    const send = (message) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(message));
    const register = (id, given) => {
      const key = given ?? `key-${tv.keys.size + 1}`;
      tv.keys.add(key);
      paired = true;
      send({ type: 'registered', id, payload: { 'client-key': key } });
    };
    ws.on('message', (data) => {
      const { type, id, uri = '', payload = {} } = JSON.parse(data);
      if (type === 'register') {
        tv.registrations.push(payload);
        if (tv.keys.has(payload['client-key'])) return register(id, payload['client-key']);
        tv.prompts++;
        send({ type: 'response', id, payload: { pairingType: 'PROMPT', returnValue: true } });
        tv.accept = () => register(id);
        if (tv.answer === 'accept') tv.accept();
        if (tv.answer === 'decline') send({ type: 'error', id, error: '403 User denied access' });
        return;
      }
      if (type === 'unsubscribe') { for (const w of watchers) if (w.ws === ws && w.id === id) watchers.delete(w); return; }
      const path = uri.slice(SSAP.length);
      if (!paired || tv.deny.includes(path)) return send({ type: 'error', id, error: '401 insufficient permissions' });
      tv.requests.push([path, payload]);
      if (act[path]) { send({ type: 'response', id, payload: { returnValue: true } }); return act[path](payload); }
      if (!read[path]) return send({ type: 'error', id, error: '404 no such service or method' });
      const reply = () => {
        const details = read[path]();
        if (details) send({ type: 'response', id, payload: { returnValue: true, ...details } });
        return !!details;
      };
      if (!reply()) return send({ type: 'error', id, error: '500 not available' });
      if (type === 'subscribe') {
        const watcher = { ws, path, id, send: reply };
        watchers.add(watcher);
        ws.on('close', () => watchers.delete(watcher));
      }
    });
  });

  tv.setApp = (id) => {
    if (id !== tv.app) {
      tunedAt = Date.now() + 40;
      // Like the real TV, leaving Live TV ends its channel announcements without saying so.
      for (const w of watchers) if (/hannel/.test(w.path)) watchers.delete(w);
    }
    tv.app = id;
    tell('com.webos.applicationManager/getForegroundAppInfo');
  };
  tv.setChannel = (channel) => {
    tv.channel = channel;
    if (channel.unannounced) return;
    tell('tv/getCurrentChannel');
    if (!channel.slow) tell('tv/getChannelCurrentProgramInfo');
  };
  tv.setPower = (state, processing) => { tv.power = processing ? { state, processing } : { state }; tell('com.webos.service.tvpower/power/getPowerState'); };
  tv.sendRaw = (text) => { for (const ws of server.clients) ws.send(text); };
  tv.drop = () => { for (const ws of server.clients) ws.terminate(); };
  tv.connections = () => server.clients.size;
  tv.stop = () => new Promise((done) => { tv.drop(); server.close(); http.close(done); http.closeAllConnections(); });
  return tv;
}

export async function until(check, what = 'the expected state', ms = 2000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
}
