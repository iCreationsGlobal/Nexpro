#!/usr/bin/env node
/**
 * Stops an installer build that would ship without the licence key. The key is kept out of git
 * (see README), so a fresh copy of the repo does not have it until someone puts it back.
 */
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'electron', 'licence-secret.js');
let key = null;
try {
  if (fs.existsSync(file)) key = require(file);
} catch {
  key = null;
}
if (typeof key !== 'string' || !/^[0-9a-f]{64}$/i.test(key)) {
  console.error(`\nNo licence key at ${path.relative(process.cwd(), file)}.`);
  console.error('Copy it back from the safe place it is kept (see README, "The licence key") and build again.');
  console.error('Do not make a new one: codes already given to shops would stop working.\n');
  process.exit(1);
}
