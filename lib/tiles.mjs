// The main TV tiles, in order. Apps go by the TV's id for them; consoles by name, so they can move to another socket.
const STRIP = [
  { id: 'com.webos.app.livetv' },
  { id: 'netflix' },
  { id: 'com.disney.disneyplus-prod' },
  { id: 'amazon' },
  { id: 'com.apple.appletv' },
  { id: 'com.wbd.stream' },
  { title: 'Switch 2' },
  { title: 'PlayStation 5' },
];

export function tidyName(name) {
  if (/switch\s*2/i.test(name)) return 'Switch 2';
  if (/ps5|playstation\s*5/i.test(name)) return 'PlayStation 5';
  return name.replace(/ Game Console$/, '');
}

export function arrange(items) {
  const left = new Map();
  for (const item of items) if (!left.has(item.id)) left.set(item.id, item);
  const strip = [];
  for (const want of STRIP) {
    const item = want.id ? left.get(want.id) : [...left.values()].find((i) => i.title === want.title);
    if (item && left.delete(item.id)) strip.push(item);
  }
  return { strip, more: [...left.values()] };
}
