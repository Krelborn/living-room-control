// Writes a tar file. The system's own tar isn't used because on a Mac it adds hidden files, which DSM would unpack.
const BLOCK = 512;

function header(name, size, mode, type) {
  if (Buffer.byteLength(name) > 100) throw new Error(`The name is too long for the archive: ${name}`);
  const block = Buffer.alloc(BLOCK);
  const octal = (value, at, length) => block.write(value.toString(8).padStart(length - 1, '0'), at);
  block.write(name, 0);
  octal(mode, 100, 8);
  octal(0, 108, 8); // owned by root
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(Math.floor(Date.now() / 1000), 136, 12);
  block.write(type, 156);
  block.write('ustar\x0000', 257);
  block.write('root', 265);
  block.write('root', 297);
  block.fill(' ', 148, 156); // the checksum counts its own field as spaces
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

export function tar(entries) {
  const blocks = [];
  const folders = new Set();
  for (const { name, body, mode = 0o644 } of entries) {
    const parts = name.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = `${parts.slice(0, depth).join('/')}/`;
      if (!folders.has(folder)) blocks.push(header(folder, 0, 0o755, '5'));
      folders.add(folder);
    }
    blocks.push(header(name, body.length, mode, '0'), body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK));
  }
  return Buffer.concat([...blocks, Buffer.alloc(BLOCK * 2)]);
}
