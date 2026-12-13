#!/usr/bin/env node
/**
 * Makes ABS POS codes by hand, as a backup to the control panel (/admin/pos-licences), which is
 * where codes are normally made. Run from pos-desktop/:
 *
 *   npm run licence -- licence XXXX-XXXX            yearly licence, ends one year from today
 *   npm run licence -- licence XXXX-XXXX 2027-12-31  licence ending on a given day
 *   npm run licence -- owner XXXX-XXXX              lets the owner set a new PIN (works once, today)
 *   npm run licence -- clock XXXX-XXXX              clears a computer-date lock (works once, today)
 *
 * XXXX-XXXX is the machine code the shop reads from its Licence screen. Needs the private key in
 * tools/licence-private-key.txt (or ABS_POS_LICENCE_PRIVATE_KEY); see README.
 */
const fs = require('node:fs');
const path = require('node:path');
const { KIND, makeCode, normalise, publicKeyHexFor } = require('../electron/licence');
const publicKeyHex = require('../electron/licence-public-key');

const keyFile = path.join(__dirname, 'licence-private-key.txt');
const privateKeyHex = (process.env.ABS_POS_LICENCE_PRIVATE_KEY
  || (fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : '')).trim();
if (!/^[0-9a-f]{64}$/i.test(privateKeyHex)) {
  console.error('No private key at tools/licence-private-key.txt. Copy it back from where it is kept (see README).');
  process.exit(1);
}
if (publicKeyHexFor(privateKeyHex) !== publicKeyHex) {
  console.error('That private key does not match electron/licence-public-key.js, so its codes would not work.');
  process.exit(1);
}

const [type, machine, until] = process.argv.slice(2);
const kinds = { licence: KIND.LICENCE, owner: KIND.OWNER_RESET, clock: KIND.CLOCK_RESET };

const fail = (message) => {
  console.error(message);
  console.error('Usage: npm run licence -- <licence|owner|clock> <machine code> [YYYY-MM-DD]');
  process.exit(1);
};

if (!kinds[type]) fail(`Unknown code type "${type || ''}".`);
if (normalise(machine).length !== 8) fail('The machine code has 8 letters and numbers, like 7K3D-9QWX.');
if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) fail('Write the end date as YYYY-MM-DD.');

const today = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let date = iso(today);
if (kinds[type] === KIND.LICENCE) {
  if (until) {
    date = until;
  } else {
    const end = new Date(today);
    end.setFullYear(end.getFullYear() + 1);
    date = iso(end);
  }
}

const code = makeCode({ privateKeyHex, machineCode: machine, kind: kinds[type], date });
const what = {
  licence: `Licence, works until ${date}`,
  owner: 'Owner PIN reset, works once, today only',
  clock: 'Computer date reset, works once, today only',
}[type];
const rows = code.split('-').reduce((lines, part, i) => {
  if (i % 7 === 0) lines.push([]);
  lines[lines.length - 1].push(part);
  return lines;
}, []).map((line) => `  ${line.join('-')}`).join('\n');
console.log(`\n${rows}\n\n  ${what}\n  Machine ${machine.toUpperCase()}\n`);
