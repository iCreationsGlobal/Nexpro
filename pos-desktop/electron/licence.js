/**
 * Codes that work with no internet: the shop reads its machine code to ABS (WhatsApp or a call),
 * ABS makes a 20-character code for that machine with tools/make-code.js, and the shop types it in.
 *
 * A code is 8 characters of data (what it is, a date, a serial) and 12 characters of signature
 * (HMAC-SHA256 over the machine code and the data, with a secret ABS POS and the code maker share).
 * It only works on the machine it was made for. A determined person could dig the secret out of
 * the installed app; this keeps honest shops paying, it is not copy protection.
 */
const crypto = require('node:crypto');

// Crockford base32: no I, L, O or U, so codes read out over the phone are hard to get wrong.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DAY_MS = 24 * 60 * 60 * 1000;
const EPOCH = Date.UTC(2025, 0, 1);

const KIND = Object.freeze({
  /** Yearly licence; the date is the last day it works. */
  LICENCE: 1,
  /** Lets the owner set a new PIN; the date is the day ABS made it. Works once. */
  OWNER_RESET: 2,
  /** Clears "the computer's date went backwards"; the date is the day ABS made it. Works once. */
  CLOCK_RESET: 3,
});

/** Turns what people type into the code alphabet: capitals, no spaces or dashes, look-alikes fixed. */
function normalise(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

function encode(value, length) {
  let rest = BigInt(value);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out = ALPHABET[Number(rest & 31n)] + out;
    rest >>= 5n;
  }
  return out;
}

function decode(text) {
  let value = 0n;
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5n) | BigInt(index);
  }
  return value;
}

function group(text, size) {
  return text.match(new RegExp(`.{1,${size}}`, 'g')).join('-');
}

/** 8-character code for a machine id, shown as XXXX-XXXX. */
function machineCodeFor(machineId) {
  const digest = crypto.createHash('sha256').update(`abs-pos-machine:${machineId}`).digest();
  return group(encode(digest.readUIntBE(0, 5), 8), 4);
}

/** 'YYYY-MM-DD' to days since 2025-01-01. */
function dayNumber(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY_MS);
}

/** Days since 2025-01-01 to 'YYYY-MM-DD'. */
function dayToDate(day) {
  return new Date(EPOCH + day * DAY_MS).toISOString().slice(0, 10);
}

function signature(secret, machineCode, data) {
  const mac = crypto.createHmac('sha256', secret).update(`${normalise(machineCode)}:${data}`).digest();
  return encode(mac.readBigUInt64BE(0) >> 4n, 12);
}

/**
 * @param {{ secret: string, machineCode: string, kind: number, date: string, serial?: number }} input
 * @returns {string} XXXXX-XXXXX-XXXXX-XXXXX
 */
function makeCode({ secret, machineCode, kind, date, serial = crypto.randomInt(0, 2 ** 21) }) {
  const day = dayNumber(date);
  if (!Object.values(KIND).includes(kind)) throw new Error('Unknown code kind');
  if (!(day >= 0 && day < 2 ** 16)) throw new Error('Date out of range');
  const payload = (BigInt(kind) << 37n) | (BigInt(day) << 21n) | BigInt(serial);
  const data = encode(payload, 8);
  return group(data + signature(secret, machineCode, data), 5);
}

/**
 * @returns {{ kind: number, date: string, serial: number, code: string } | null} null when the code
 *   is mistyped or was made for another machine
 */
function readCode({ secret, machineCode, code }) {
  const text = normalise(code);
  if (text.length !== 20) return null;
  const data = text.slice(0, 8);
  const given = Buffer.from(text.slice(8));
  const expected = Buffer.from(signature(secret, machineCode, data));
  if (!crypto.timingSafeEqual(given, expected)) return null;
  const payload = decode(data);
  if (payload == null) return null;
  const kind = Number((payload >> 37n) & 7n);
  const day = Number((payload >> 21n) & 0xffffn);
  const serial = Number(payload & 0x1fffffn);
  if (!Object.values(KIND).includes(kind)) return null;
  return { kind, date: dayToDate(day), serial, code: group(text, 5) };
}

module.exports = { KIND, normalise, machineCodeFor, makeCode, readCode, dayNumber, dayToDate };
