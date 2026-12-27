// A stand-in for the LG TV that speaks the same local protocol, including the on-screen pairing request.
import { WebSocketServer } from 'ws';

const SSAP = 'ssap://';
export const APPS = [
  { id: 'netflix', title: 'Netflix' },
  { id: 'com.disney.disneyplus-prod', title: 'Disney+' },
  { id: 'com.webos.app.livetv', title: 'Live TV' },
  { id: 'youtube.leanback.v4', title: 'YouTube' },
];
export const MORE_APPS = ['Prime Video', 'BBC iPlayer', 'ITVX', 'Apple TV', 'Channel 4', 'Spotify'].map((title) => ({ id: title.toLowerCase().replace(/\W+/g, '.'), title }));
const INPUTS = [
  // As a real LG G1 reports them: a console that is on, the soundbar, a console in standby, and an empty socket.
  { id: 'HDMI_1', label: 'PlayStation 5', appId: 'com.webos.app.hdmi1', connected: true, hdmiPlugIn: true, subList: [{ osdName: 'PlayStation 5', cecpDevType: 4 }] },
  { id: 'HDMI_2', label: 'Arc Ultra', appId: 'com.webos.app.hdmi2', connected: true, hdmiPlugIn: true, subList: [{ osdName: 'Arc Ultra', cecpDevType: 5 }] },
  { id: 'HDMI_3', label: 'Switch2 Game Console', appId: 'com.webos.app.hdmi3', connected: false, hdmiPlugIn: true, subList: [{ brandName: 'Switch2' }] },
  { id: 'HDMI_4', label: 'HDMI 4', appId: 'com.webos.app.hdmi4', connected: false, hdmiPlugIn: false, subList: [] },
];

export async function startFakeTv({ port = 0, answer = 'accept', deny = [], apps = APPS } = {}) {
  const server = new WebSocketServer({ port, host: '127.0.0.1' });
  await new Promise((done) => server.on('listening', done));
  const tv = {
    answer, deny, app: 'netflix', power: { state: 'Active' },
    requests: [], registrations: [], keys: new Set(), prompts: 0,
    port: server.address().port,
    url: `ws://127.0.0.1:${server.address().port}`,
  };
  const watchers = new Set();
  const tell = (path) => { for (const w of watchers) if (w.path === path) w.send(); };

  const read = {
    'com.webos.applicationManager/getForegroundAppInfo': () => ({ appId: tv.app }),
    'com.webos.service.tvpower/power/getPowerState': () => tv.power,
    'com.webos.applicationManager/listLaunchPoints': () => ({ launchPoints: apps }),
    'tv/getExternalInputList': () => ({ devices: INPUTS }),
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
      const path = uri.slice(SSAP.length);
      if (!paired || tv.deny.includes(path)) return send({ type: 'error', id, error: '401 insufficient permissions' });
      tv.requests.push([path, payload]);
      if (act[path]) { send({ type: 'response', id, payload: { returnValue: true } }); return act[path](payload); }
      if (!read[path]) return send({ type: 'error', id, error: '404 no such service or method' });
      const reply = () => send({ type: 'response', id, payload: { returnValue: true, ...read[path]() } });
      reply();
      if (type === 'subscribe') {
        const watcher = { path, send: reply };
        watchers.add(watcher);
        ws.on('close', () => watchers.delete(watcher));
      }
    });
  });

  tv.setApp = (id) => { tv.app = id; tell('com.webos.applicationManager/getForegroundAppInfo'); };
  tv.setPower = (state, processing) => { tv.power = processing ? { state, processing } : { state }; tell('com.webos.service.tvpower/power/getPowerState'); };
  tv.sendRaw = (text) => { for (const ws of server.clients) ws.send(text); };
  tv.drop = () => { for (const ws of server.clients) ws.terminate(); };
  tv.connections = () => server.clients.size;
  tv.stop = () => new Promise((done) => { tv.drop(); server.close(done); });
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
