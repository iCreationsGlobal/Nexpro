#!/usr/bin/env node
/**
 * Stops an installer build that would ship without the public key, or with anything that can make
 * codes. The app only needs electron/licence-public-key.js; the private key stays on the ABS server
 * and in tools/ (which is not packed into the installer).
 */
const fs = require('node:fs');
const path = require('node:path');

const electronDir = path.join(__dirname, '..', 'electron');
let key = null;
try {
  key = require(path.join(electronDir, 'licence-public-key.js'));
} catch {
  key = null;
}
if (typeof key !== 'string' || !/^[0-9a-f]{64}$/i.test(key)) {
  console.error('\nelectron/licence-public-key.js is missing or broken, so the app could not check codes.');
  console.error('Restore it from git. Do not make a new key pair: codes already sold would stop working.\n');
  process.exit(1);
}
const risky = fs.readdirSync(electronDir).filter((name) => /private|secret/i.test(name) && name !== 'licence-secret.js');
if (risky.length) {
  console.error(`\nThese files in electron/ look like keys and would ship in the installer: ${risky.join(', ')}`);
  console.error('Move them out of electron/ (the private key belongs in tools/licence-private-key.txt).\n');
  process.exit(1);
}
