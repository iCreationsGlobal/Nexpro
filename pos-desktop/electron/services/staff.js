/**
 * The business, its owner and its cashiers. Everyone signs in with their name and a 4-digit PIN,
 * as in ABS Simple Mode. There is no email, so a forgotten owner PIN is reset with the recovery
 * code shown at setup, or with a one-time code from ABS support.
 */
const crypto = require('node:crypto');
const { transaction, getMeta, setMeta, getMetaJson, setMetaJson, newId, nowIso } = require('../db');
const { UserError, text } = require('./common');

const PIN_PATTERN = /^\d{4}$/;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

function hashSecret(secret, salt) {
  return crypto.scryptSync(String(secret), salt, 32).toString('hex');
}

function checkPin(pin) {
  if (!PIN_PATTERN.test(String(pin || ''))) throw new UserError('The PIN must be 4 numbers.');
  return String(pin);
}

function sameHash(a, b) {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function newRecoveryCode() {
  const chars = Array.from({ length: 12 }, () => RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
}

const cleanRecovery = (code) => String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Saves a new recovery code (only its hash) and returns it to show once. */
function rotateRecoveryCode(db) {
  const code = newRecoveryCode();
  const salt = crypto.randomBytes(16).toString('hex');
  setMetaJson(db, 'recovery', { salt, hash: hashSecret(cleanRecovery(code), salt) });
  return code;
}

const publicStaff = (row) => ({ id: row.id, name: row.name, role: row.role, active: Boolean(row.active) });

function isSetupDone(db) {
  return Boolean(getMetaJson(db, 'business')) && Boolean(db.prepare("SELECT 1 FROM staff WHERE role = 'owner' AND active = 1").get());
}

/**
 * First run: the business and its owner. Starts the 14-day trial.
 * @returns {{ recoveryCode: string, owner: object }}
 */
function setupBusiness(db, { business, owner }) {
  if (isSetupDone(db)) throw new UserError('This computer is already set up.');
  const name = text(business?.name, 120);
  const ownerName = text(owner?.name, 80);
  if (name.length < 2) throw new UserError("Enter your shop's name.");
  if (ownerName.length < 2) throw new UserError('Enter your name.');
  const pin = checkPin(owner?.pin);
  return transaction(db, () => {
    setMetaJson(db, 'business', {
      name,
      phone: text(business?.phone, 40),
      address: text(business?.address, 200),
      receiptFooter: 'Thank you for buying from us!',
      logo: null,
    });
    if (!getMeta(db, 'trial_started_at')) setMeta(db, 'trial_started_at', nowIso());
    const ownerRow = insertStaff(db, { name: ownerName, role: 'owner', pin });
    return { recoveryCode: rotateRecoveryCode(db), owner: publicStaff(ownerRow) };
  });
}

function insertStaff(db, { name, role, pin }) {
  const salt = crypto.randomBytes(16).toString('hex');
  const now = nowIso();
  const row = { id: newId(), name, role, pin_hash: hashSecret(pin, salt), pin_salt: salt, active: 1 };
  db.prepare(`INSERT INTO staff (id, name, role, pin_hash, pin_salt, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run(row.id, name, role, row.pin_hash, salt, now, now);
  return row;
}

/** Names for the lock screen. */
function listStaff(db, { includeInactive = false } = {}) {
  const rows = db.prepare(`SELECT id, name, role, active FROM staff ${includeInactive ? '' : 'WHERE active = 1'}
    ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, name COLLATE NOCASE`).all();
  return rows.map(publicStaff);
}

/**
 * @returns {object} the signed-in staff member
 * @throws {UserError} with details { attemptsLeft } or { lockedSeconds }
 */
function signIn(db, { staffId, pin }, now = new Date()) {
  const row = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(String(staffId || ''));
  if (!row) throw new UserError('Pick your name again.');
  if (row.locked_until && new Date(row.locked_until) > now) {
    const lockedSeconds = Math.ceil((new Date(row.locked_until) - now) / 1000);
    throw new UserError(`Too many wrong PINs. Try again in ${Math.ceil(lockedSeconds / 60)} min.`, { lockedSeconds });
  }
  if (PIN_PATTERN.test(String(pin || '')) && sameHash(hashSecret(pin, row.pin_salt), row.pin_hash)) {
    db.prepare('UPDATE staff SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(row.id);
    return publicStaff(row);
  }
  const failed = row.failed_attempts + 1;
  if (failed >= MAX_ATTEMPTS) {
    const until = new Date(now.getTime() + LOCK_MINUTES * 60 * 1000).toISOString();
    db.prepare('UPDATE staff SET failed_attempts = 0, locked_until = ? WHERE id = ?').run(until, row.id);
    throw new UserError(`Too many wrong PINs. Try again in ${LOCK_MINUTES} min.`, { lockedSeconds: LOCK_MINUTES * 60 });
  }
  db.prepare('UPDATE staff SET failed_attempts = ? WHERE id = ?').run(failed, row.id);
  const attemptsLeft = MAX_ATTEMPTS - failed;
  throw new UserError(`Wrong PIN. ${attemptsLeft} ${attemptsLeft === 1 ? 'try' : 'tries'} left.`, { attemptsLeft });
}

/** Checks a PIN without signing in (the owner approving something on a cashier's screen). */
function verifyOwnerPin(db, pin) {
  const owners = db.prepare("SELECT * FROM staff WHERE role = 'owner' AND active = 1").all();
  const match = owners.find((row) => PIN_PATTERN.test(String(pin || '')) && sameHash(hashSecret(pin, row.pin_salt), row.pin_hash));
  if (!match) throw new UserError('That is not an owner PIN.');
  return publicStaff(match);
}

/** Owner adds or changes a staff member. PIN is required for new staff, optional when editing. */
function saveStaff(db, input) {
  const name = text(input?.name, 80);
  const role = input?.role === 'owner' ? 'owner' : 'cashier';
  if (name.length < 2) throw new UserError('Enter their name.');
  if (!input?.id) {
    const row = insertStaff(db, { name, role, pin: checkPin(input?.pin) });
    return publicStaff(row);
  }
  const existing = db.prepare('SELECT * FROM staff WHERE id = ?').get(String(input.id));
  if (!existing) throw new UserError('That person is no longer here.');
  return transaction(db, () => {
    if (existing.role === 'owner' && role !== 'owner') ensureAnotherOwner(db, existing.id);
    db.prepare('UPDATE staff SET name = ?, role = ?, updated_at = ? WHERE id = ?').run(name, role, nowIso(), existing.id);
    if (input.pin) setPin(db, existing.id, checkPin(input.pin));
    return publicStaff({ ...existing, name, role });
  });
}

function setPin(db, staffId, pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE staff SET pin_hash = ?, pin_salt = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
    .run(hashSecret(pin, salt), salt, nowIso(), staffId);
}

function ensureAnotherOwner(db, staffId) {
  const others = db.prepare("SELECT COUNT(*) AS n FROM staff WHERE role = 'owner' AND active = 1 AND id <> ?").get(staffId).n;
  if (!others) throw new UserError('The shop needs at least one owner.');
}

/** Staff who leave are hidden, not deleted, so their past sales still show who made them. */
function removeStaff(db, staffId, byStaffId) {
  if (staffId === byStaffId) throw new UserError('You cannot remove yourself.');
  const row = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(String(staffId || ''));
  if (!row) throw new UserError('That person is no longer here.');
  if (row.role === 'owner') ensureAnotherOwner(db, row.id);
  db.prepare('UPDATE staff SET active = 0, updated_at = ? WHERE id = ?').run(nowIso(), row.id);
}

/** First active owner: the one a recovery or support code resets. */
function firstOwner(db) {
  const row = db.prepare("SELECT * FROM staff WHERE role = 'owner' AND active = 1 ORDER BY created_at LIMIT 1").get();
  if (!row) throw new UserError('No owner found.');
  return row;
}

/** Forgot PIN: the recovery code from setup sets a new owner PIN and is replaced by a new code. */
function recoverOwner(db, { recoveryCode, newPin }) {
  const saved = getMetaJson(db, 'recovery');
  const pin = checkPin(newPin);
  const given = cleanRecovery(recoveryCode);
  if (!saved || given.length !== 12 || !sameHash(hashSecret(given, saved.salt), saved.hash)) {
    throw new UserError('That recovery code is not right. Check it and try again.');
  }
  return transaction(db, () => {
    const owner = firstOwner(db);
    setPin(db, owner.id, pin);
    return { owner: publicStaff(owner), recoveryCode: rotateRecoveryCode(db) };
  });
}

/** After a support code is accepted (see services/licence.js). */
function resetOwnerPin(db, newPin) {
  const pin = checkPin(newPin);
  const owner = firstOwner(db);
  setPin(db, owner.id, pin);
  return { owner: publicStaff(owner), recoveryCode: rotateRecoveryCode(db) };
}

module.exports = {
  isSetupDone,
  setupBusiness,
  listStaff,
  signIn,
  verifyOwnerPin,
  saveStaff,
  removeStaff,
  recoverOwner,
  resetOwnerPin,
  rotateRecoveryCode,
  checkPin,
};
