// Turns what the TV says about a broadcast channel into something worth reading.

const BBC = /^BBC (ONE|TWO)\b.*$|^BBC ([A-Z]+(?: [A-Z]+)*)$/;
const capitalised = (words) => words.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());

// Broadcast names carry the region and "HD": "BBC ONE WMidHD" is just BBC One.
export function tidyChannel(name = '') {
  const plain = name.trim().replace(/\s+HD$/, '');
  const [, regional, national] = BBC.exec(plain) ?? [];
  return regional || national ? `BBC ${capitalised(regional ?? national)}` : plain;
}

// The TV writes 8pm on 27 December as "2026,12,27,20,00,00".
function readTime(text) {
  const parts = String(text ?? '').split(',').map(Number);
  if (parts.length !== 6 || !parts.every(Number.isInteger)) return null;
  const [year, month, ...rest] = parts;
  return new Date(year, month - 1, ...rest).toISOString();
}

// "[S,AD] [HD]" means subtitles, audio description, HD.
export const tidyAbout = (text) => String(text ?? '').replace(/(\s*\[[A-Z]+(,[A-Z]+)*\])+\s*$/, '').trim();

export function parseProgramme({ programName, description, localStartTime, localEndTime }) {
  const title = programName?.trim();
  if (!title) return null;
  return {
    title,
    about: tidyAbout(description),
    start: readTime(localStartTime),
    end: readTime(localEndTime),
  };
}
