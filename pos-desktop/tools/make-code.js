#!/usr/bin/env node
/**
 * Makes ABS POS codes for a shop. Run from pos-desktop/:
 *
 *   npm run licence -- licence XXXX-XXXX            yearly licence, ends one year from today
 *   npm run licence -- licence XXXX-XXXX 2027-12-31  licence ending on a given day
 *   npm run licence -- owner XXXX-XXXX              lets the owner set a new PIN (works once, today)
 *   npm run licence -- clock XXXX-XXXX              clears a computer-date lock (works once, today)
 *
 * XXXX-XXXX is the machine code the shop reads from its Licence screen.
 */
let secret;
try {
  secret = require('../electron/licence-secret');
} catch {
  console.error('No licence key at electron/licence-secret.js. Copy it back from where it is kept (see README).');
  process.exit(1);
}
const { KIND, makeCode, normalise } = require('../electron/licence');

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

const code = makeCode({ secret, machineCode: machine, kind: kinds[type], date });
const what = {
  licence: `Licence, works until ${date}`,
  owner: 'Owner PIN reset, works once, today only',
  clock: 'Computer date reset, works once, today only',
}[type];
console.log(`\n  ${code}\n\n  ${what}\n  Machine ${machine.toUpperCase()}\n`);
