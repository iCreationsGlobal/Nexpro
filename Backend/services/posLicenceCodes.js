/**
 * Makes ABS POS licence and support codes: the offline Windows point of sale (pos-desktop/) checks
 * them with the public key it ships with, so only this server, which holds the private key
 * (POS_LICENCE_PRIVATE_KEY, 64 hex characters), can make codes that work.
 *
 * The format must match pos-desktop/electron/licence.js exactly: "2", 8 characters of data (kind,
 * day, serial) and 103 of Ed25519 signature over the machine code and the data, in Crockford base32,
 * written as 28 groups of 4. __tests__/unit/services/posLicenceCodes.test.js checks both sides agree.
 */
const crypto = require('crypto');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const DAY_MS = 24 * 60 * 60 * 1000;
const EPOCH = Date.UTC(2025, 0, 1);
const FORMAT = '2';
const DATA_LENGTH = 8;
const SIGNATURE_LENGTH = 103;
const GROUP = 4;
const GROUPS_PER_ROW = 7;

/** The public key inside ABS POS 1.1.0 and later (pos-desktop/electron/licence-public-key.js). */
const APP_PUBLIC_KEY_HEX = 'a82ef76ff80c0de2ce9519d0180ae71e3b2bebfdb3db00d7b0eecdd3b22b9b00';

const KIND = Object.freeze({ LICENCE: 1, OWNER_RESET: 2, CLOCK_RESET: 3 });
const KIND_NAMES = Object.freeze({ licence: KIND.LICENCE, owner_reset: KIND.OWNER_RESET, clock_reset: KIND.CLOCK_RESET });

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

/** 'XXXX-XXXX' for a valid machine code, else null. */
function formatMachineCode(text) {
  const clean = normalise(text);
  if (clean.length !== 8) return null;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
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

function dayNumber(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY_MS);
}

function dayToDate(day) {
  return new Date(EPOCH + day * DAY_MS).toISOString().slice(0, 10);
}

function signedMessage(machineCode, data) {
  return Buffer.from(`abs-pos-licence:${FORMAT}:${normalise(machineCode)}:${data}`);
}

function privateKeyFromHex(hex) {
  return crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(String(hex).trim(), 'hex')]),
    format: 'der',
    type: 'pkcs8',
  });
}

function publicKeyHexFor(privateKeyHex) {
  const jwk = crypto.createPublicKey(privateKeyFromHex(privateKeyHex)).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url').toString('hex');
}

let checkedKey = null;
/**
 * The private key from the environment, once it is known to match the app's public key.
 * @returns {string|null} null when it is missing or does not match (codes would not work)
 */
function privateKeyFromEnv() {
  const hex = String(process.env.POS_LICENCE_PRIVATE_KEY || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  if (checkedKey === hex) return hex;
  try {
    if (publicKeyHexFor(hex) !== APP_PUBLIC_KEY_HEX) {
      console.error('[ABS POS] POS_LICENCE_PRIVATE_KEY does not match the key in the app; no codes will be made.');
      return null;
    }
  } catch (error) {
    console.error('[ABS POS] POS_LICENCE_PRIVATE_KEY could not be read:', error.message);
    return null;
  }
  checkedKey = hex;
  return hex;
}

/**
 * @param {{ privateKeyHex: string, machineCode: string, kind: number, date: string, serial?: number }} input
 * @returns {string} 28 groups of 4 joined with dashes
 */
function makeCode({ privateKeyHex, machineCode, kind, date, serial = crypto.randomInt(0, 2 ** 21) }) {
  const day = dayNumber(date);
  if (!Object.values(KIND).includes(kind)) throw new Error('Unknown code kind');
  if (!(day >= 0 && day < 2 ** 16)) throw new Error('Date out of range');
  if (normalise(machineCode).length !== 8) throw new Error('Machine code must have 8 characters');
  const payload = (BigInt(kind) << 37n) | (BigInt(day) << 21n) | BigInt(serial);
  const data = encode(payload, DATA_LENGTH);
  const signature = crypto.sign(null, signedMessage(machineCode, data), privateKeyFromHex(privateKeyHex));
  return group(FORMAT + data + encode(BigInt(`0x${signature.toString('hex')}`), SIGNATURE_LENGTH), GROUP);
}

/**
 * Checks a code with a public key, as the app does. Used by tests and support tools.
 * @returns {{ kind: number, date: string, serial: number } | null}
 */
function readCode({ publicKeyHex = APP_PUBLIC_KEY_HEX, machineCode, code }) {
  const text = normalise(code);
  if (text.length !== FORMAT.length + DATA_LENGTH + SIGNATURE_LENGTH || text[0] !== FORMAT) return null;
  const data = text.slice(1, 1 + DATA_LENGTH);
  const sigValue = decode(text.slice(1 + DATA_LENGTH));
  if (sigValue == null || sigValue >> 512n) return null;
  const signature = Buffer.from(sigValue.toString(16).padStart(128, '0'), 'hex');
  const key = crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]), format: 'der', type: 'spki' });
  if (!crypto.verify(null, signedMessage(machineCode, data), key, signature)) return null;
  const payload = decode(data);
  return {
    kind: Number((payload >> 37n) & 7n),
    date: dayToDate(Number((payload >> 21n) & 0xffffn)),
    serial: Number(payload & 0x1fffffn),
  };
}

/** The 4 lines a code is shown in: 7 groups of 4 each. */
function codeRows(code) {
  const groups = String(code || '').split('-');
  const rows = [];
  for (let i = 0; i < groups.length; i += GROUPS_PER_ROW) rows.push(groups.slice(i, i + GROUPS_PER_ROW).join('-'));
  return rows;
}

module.exports = {
  KIND,
  KIND_NAMES,
  APP_PUBLIC_KEY_HEX,
  normalise,
  formatMachineCode,
  privateKeyFromEnv,
  publicKeyHexFor,
  makeCode,
  readCode,
  codeRows,
  dayNumber,
  dayToDate,
};
