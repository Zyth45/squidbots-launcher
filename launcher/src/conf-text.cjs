'use strict';
// The text of a .conf, whatever editor saved it: UTF-8, or the Windows encoding (« ANSI ») of older editors. Read as UTF-8,
// an ANSI file lost its accents, and writing one setting wrote the loss for good. A file keeps the encoding it has.
const fsp = require('node:fs/promises');

// Windows-1252 from 0x80 to 0x9F; the five unused bytes keep their number, so any file comes back byte for byte.
const HIGH = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
const BYTE = new Map(HIGH.map((code, i) => [code, 0x80 + i]));

const isUtf8 = bytes => { try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; } };
// The byte order mark is kept in the text, as readFile(..., 'utf8') does.
function decode(bytes) {
  if (isUtf8(bytes)) return bytes.toString('utf8');
  return bytes.toString('latin1').replace(/[\x80-\x9f]/g, char => String.fromCharCode(HIGH[char.charCodeAt(0) - 0x80]));
}
// null when the text has a character this encoding does not hold.
function toAnsi(text) {
  const bytes = Buffer.alloc(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const byte = BYTE.get(code) ?? (code < 0x80 || (code >= 0xa0 && code <= 0xff) ? code : null);
    if (byte === null) return null;
    bytes[i] = byte;
  }
  return bytes;
}
// The bytes of text for a file that holds `before` now (null: a new file).
const encode = (text, before) => (before && !isUtf8(before) && toAnsi(text)) || Buffer.from(text, 'utf8');

const readConf = async file => decode(await fsp.readFile(file));
// `like`: the file whose encoding is kept, when the text goes to a temporary one first.
const writeConf = async (file, text, like = file) => fsp.writeFile(file, encode(text, await fsp.readFile(like).catch(() => null)));

module.exports = { decode, encode, readConf, writeConf };
