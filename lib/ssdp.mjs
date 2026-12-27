import { createSocket } from 'node:dgram';

// Asks devices on the network to identify themselves. `match` looks at each reply and returns what it found, or null.
// Wi-Fi can lose a search or its reply, so the search repeats until something matches.
export function search(deviceType, match, { waitMs = 6000, resendMs = 400, address = '239.255.255.250', port = 1900 } = {}) {
  const message = Buffer.from([
    'M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 1', `ST: ${deviceType}`, '', '',
  ].join('\r\n'));
  return new Promise((resolve, reject) => {
    const seen = new Set();
    const socket = createSocket('udp4');
    let resend = null;
    let finished = false;
    const finish = (settle, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(giveUp);
      clearInterval(resend);
      socket.close();
      settle(value);
    };
    const giveUp = setTimeout(() => finish(resolve, null), waitMs);
    socket.on('error', (error) => finish(reject, error));
    socket.on('message', async (data) => {
      const reply = data.toString();
      const location = header(reply, 'location');
      if (!location || seen.has(location)) return;
      seen.add(location);
      const found = await match(reply);
      if (found) finish(resolve, found);
    });
    socket.bind(() => {
      const send = () => socket.send(message, port, address);
      send();
      resend = setInterval(send, resendMs);
    });
  });
}

export const header = (reply, name) => new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'im').exec(reply)?.[1] ?? null;
