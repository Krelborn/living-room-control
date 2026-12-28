import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Returns null when nothing has been saved yet. A damaged file is reported, never overwritten.
export async function loadJson(file, isValid = () => true) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const data = JSON.parse(text);
    if (data === null || typeof data !== 'object' || !isValid(data)) throw new Error('unexpected contents');
    return data;
  } catch (cause) {
    throw new Error(`Could not read ${file}. Fix it, or delete it to start again.`, { cause });
  }
}

// Saves to the same file run in order, and each replaces the file in one step.
const writing = new Map();
export function saveJson(file, data, mode = 0o644) {
  const text = JSON.stringify(data, null, 2);
  const save = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, text, { mode });
    await rename(`${file}.tmp`, file);
  });
  writing.set(file, save);
  return save;
}

export const allSaved = () => Promise.allSettled(writing.values());
