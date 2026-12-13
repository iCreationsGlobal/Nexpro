/**
 * Codes that work with no internet. The shop reads its machine code from the Licence screen, pays on
 * africanbusinesssuite.com/pos (or ABS issues a code in the control panel), and types or pastes the
 * code it gets, or opens the licence file.
 *
 * A code is 112 characters: "2" (the format), 8 of data (what it is, a date, a serial) and 103 of
 * Ed25519 signature over the machine code and the data. Only the ABS API server holds the private
 * key; the app has just the public key (licence-public-key.js), so taking the app apart does not
 * let anyone make codes. A code only works on the machine it was made for.
 *
 * The ABS API makes the same codes in Backend/services/posLicenceCodes.js: keep the two in step.
 */
const crypto = require('node:crypto');

// Crockford base32: no I, L, O or U, so codes read out over the phone are hard to get wrong.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DAY_MS = 24 * 60 * 60 * 1000;
const EPOCH = Date.UTC(2025, 0, 1);
const FORMAT = '2';
const DATA_LENGTH = 8;
const SIGNATURE_LENGTH = 103; // 64 bytes = 512 bits, in 5-bit characters
const CODE_LENGTH = FORMAT.length + DATA_LENGTH + SIGNATURE_LENGTH; // 112
const GROUP = 4;

const KIND = Object.freeze({
  /** Yearly licence; the date is the last day it works. */
  LICENCE: 1,
  /** Lets the owner set a new PIN; the date is the day ABS made it. Works once. */
  OWNER_RESET: 2,
  /** Clears "the computer's date went backwards"; the date is the day ABS made it. Works once. */
  CLOCK_RESET: 3,
});

// DER headers that turn a raw 32-byte Ed25519 key into one node:crypto reads.
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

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

function signedMessage(machineCode, data) {
  return Buffer.from(`abs-pos-licence:${FORMAT}:${normalise(machineCode)}:${data}`);
}

function publicKeyFromHex(hex) {
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });
}

function privateKeyFromHex(hex) {
  return crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, Buffer.from(String(hex).trim(), 'hex')]), format: 'der', type: 'pkcs8' });
}

/** The public key, as hex, that goes with a private key (to check the two belong together). */
function publicKeyHexFor(privateKeyHex) {
  const jwk = crypto.createPublicKey(privateKeyFromHex(privateKeyHex)).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url').toString('hex');
}

/**
 * Makes a code. Only tools/make-code.js and the tests call this; the app has no private key.
 * @param {{ privateKeyHex: string, machineCode: string, kind: number, date: string, serial?: number }} input
 * @returns {string} 28 groups of 4, joined with dashes
 */
function makeCode({ privateKeyHex, machineCode, kind, date, serial = crypto.randomInt(0, 2 ** 21) }) {
  const day = dayNumber(date);
  if (!Object.values(KIND).includes(kind)) throw new Error('Unknown code kind');
  if (!(day >= 0 && day < 2 ** 16)) throw new Error('Date out of range');
  if (normalise(machineCode).length !== 8) throw new Error('Machine code must have 8 characters');
  const payload = (BigInt(kind) << 37n) | (BigInt(day) << 21n) | BigInt(serial);
  const data = encode(payload, DATA_LENGTH);
  const signature = crypto.sign(null, signedMessage(machineCode, data), privateKeyFromHex(privateKeyHex));
  const text = FORMAT + data + encode(BigInt(`0x${signature.toString('hex')}`), SIGNATURE_LENGTH);
  return group(text, GROUP);
}

/**
 * @param {{ publicKeyHex: string, machineCode: string, code: string }} input
 * @returns {{ kind: number, date: string, serial: number, code: string } | null} null when the code
 *   is mistyped, is an old (before 1.1.0) code, or was made for another machine
 */
function readCode({ publicKeyHex, machineCode, code }) {
  const text = normalise(code);
  if (text.length !== CODE_LENGTH || text[0] !== FORMAT) return null;
  const data = text.slice(1, 1 + DATA_LENGTH);
  const sigValue = decode(text.slice(1 + DATA_LENGTH));
  if (sigValue == null || sigValue >> 512n) return null;
  const signature = Buffer.from(sigValue.toString(16).padStart(128, '0'), 'hex');
  let valid = false;
  try {
    valid = crypto.verify(null, signedMessage(machineCode, data), publicKeyFromHex(publicKeyHex), signature);
  } catch {
    valid = false;
  }
  if (!valid) return null;
  const payload = decode(data);
  if (payload == null) return null;
  const kind = Number((payload >> 37n) & 7n);
  const day = Number((payload >> 21n) & 0xffffn);
  const serial = Number(payload & 0x1fffffn);
  if (!Object.values(KIND).includes(kind)) return null;
  return { kind, date: dayToDate(day), serial, code: group(text, GROUP) };
}

/**
 * Finds a code in pasted text or a licence file, which may hold other words around it.
 * @returns {string|null}
 */
function findCode(text) {
  const upper = String(text || '').toUpperCase();
  // As ABS writes it: 28 groups of 4, split by dashes, spaces or line breaks.
  const grouped = upper.match(/(?<![0-9A-Z])[0-9A-Z]{4}(?:[ \t\r\n-]+[0-9A-Z]{4}){27}(?![0-9A-Z])/);
  if (grouped) return group(normalise(grouped[0]), GROUP);
  // Or all 112 characters in one run.
  const plain = upper.match(/(?<![0-9A-Z])[0-9A-Z]{112}(?![0-9A-Z])/);
  if (plain) return group(normalise(plain[0]), GROUP);
  return null;
}

module.exports = {
  KIND,
  CODE_LENGTH,
  normalise,
  machineCodeFor,
  makeCode,
  readCode,
  findCode,
  publicKeyHexFor,
  dayNumber,
  dayToDate,
};
