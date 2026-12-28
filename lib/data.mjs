import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USUAL = fileURLToPath(new URL('../data', import.meta.url));

// The NAS package sets DATA_DIR, because an update replaces the folder the program is in.
export const dataFile = (name, env = process.env) => join(env.DATA_DIR || USUAL, name);
