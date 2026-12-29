import { get as getHttp } from 'node:http';
import { get as getHttps } from 'node:https';

export class NoArt extends Error { name = 'NoArt'; }

const MAX_BYTES = 1_000_000;

function imageType(data) {
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  return null;
}

// The TV doesn't say what kind of file it is sending, so the contents decide, and anything but an image is refused.
// It also signs its own certificate, so `verify` is for everywhere else.
export function fetchImage(url, { verify = false } = {}) {
  return new Promise((resolve, reject) => {
    const fail = (why) => reject(new NoArt(why));
    const get = url.startsWith('https:') ? getHttps : getHttp;
    const req = get(url, { rejectUnauthorized: verify, timeout: 5000 }, async (res) => {
      try {
        const parts = [];
        let size = 0;
        for await (const part of res) {
          size += part.length;
          if (size > MAX_BYTES) { req.destroy(); return fail('That artwork is too large'); }
          parts.push(part);
        }
        const data = Buffer.concat(parts);
        const type = res.statusCode === 200 && imageType(data);
        if (type) resolve({ type, data }); else fail('That is not an image');
      } catch { fail('The artwork was cut short'); }
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => fail('The artwork did not arrive'));
  });
}
