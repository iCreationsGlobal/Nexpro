/**
 * Trial, yearly licence and the computer's clock.
 *
 * - A new install sells free for 14 days.
 * - A licence code works until its end date, then 14 more days with a warning.
 * - After that, selling stops; everything else (reports, export, backup) keeps working, so a shop
 *   is never locked out of its own records.
 * - The app remembers the latest time it has seen. If the clock goes back more than 6 hours,
 *   selling stops until the date is fixed, because receipt dates and the licence depend on it.
 */
const { transaction, getMeta, setMeta, nowIso } = require('../db');
const { KIND, CODE_LENGTH, readCode, findCode, dayNumber, normalise } = require('../licence');
const { UserError, localDate } = require('./common');
const staff = require('./staff');

const TRIAL_DAYS = 14;
const GRACE_DAYS = 14;
const CLOCK_SLACK_MS = 6 * 60 * 60 * 1000;
const SUPPORT_CODE_DAYS = 2;
const SUPPORT_PHONE = '055 515 5972';
const SUPPORT_WHATSAPP = '233555155972';

const addDays = (date, days) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

/** Says what is wrong with a code that did not work, so the shop knows what to check. */
function wrongCodeMessage(code) {
  const length = normalise(code).length;
  if (length === 0) return 'Type or paste the code from ABS.';
  if (length === 20) return 'That is an old code. ABS POS now uses longer codes: ask ABS for a new one.';
  if (length < CODE_LENGTH) return `That code is too short: it has ${length} of ${CODE_LENGTH} letters and numbers. Check for a missing line.`;
  if (length > CODE_LENGTH) return `That code is too long: it has ${length} of ${CODE_LENGTH} letters and numbers. Check for a line typed twice.`;
  return 'That code is not right for this computer. Check each letter and number, or open the licence file instead.';
}

/** Notes the time, or reports that the clock went backwards. */
function checkClock(db, now = new Date()) {
  const lastSeen = getMeta(db, 'last_seen_at');
  if (lastSeen && now.getTime() < new Date(lastSeen).getTime() - CLOCK_SLACK_MS) {
    return { ok: false, lastSeen };
  }
  if (!lastSeen || now.getTime() > new Date(lastSeen).getTime()) setMeta(db, 'last_seen_at', now.toISOString());
  return { ok: true, lastSeen: lastSeen || now.toISOString() };
}

/**
 * @param {{ machineCode: string, publicKeyHex: string, now?: Date }} context
 */
function status(db, { machineCode, publicKeyHex, now = new Date() }) {
  const clock = checkClock(db, now);
  const today = localDate(now);
  const base = { machineCode, supportPhone: SUPPORT_PHONE, supportWhatsApp: SUPPORT_WHATSAPP, today };

  const savedCode = getMeta(db, 'licence_code');
  const licence = savedCode ? readCode({ publicKeyHex, machineCode, code: savedCode }) : null;
  // A saved code that does not match this computer: the database was restored from another one.
  // (A short code from before 1.1.0 no longer counts, but it is not a move.)
  const movedMachine = Boolean(savedCode && !licence && normalise(savedCode).length === CODE_LENGTH);

  let result;
  if (licence && licence.kind === KIND.LICENCE) {
    const until = licence.date;
    const graceUntil = addDays(until, GRACE_DAYS);
    if (today <= until) {
      result = { state: 'active', until, daysLeft: daysBetween(today, until) + 1 };
    } else if (today <= graceUntil) {
      result = { state: 'grace', until, graceUntil, daysLeft: daysBetween(today, graceUntil) + 1 };
    } else {
      result = { state: 'expired', until };
    }
  } else {
    const started = getMeta(db, 'trial_started_at');
    const trialStart = started ? localDate(new Date(started)) : today;
    const trialUntil = addDays(trialStart, TRIAL_DAYS - 1);
    result = today <= trialUntil
      ? { state: 'trial', until: trialUntil, daysLeft: daysBetween(today, trialUntil) + 1 }
      : { state: 'expired', until: trialUntil, trialEnded: true };
  }

  const clockProblem = !clock.ok;
  return {
    ...base,
    ...result,
    movedMachine,
    clockProblem,
    lastSeen: clock.lastSeen,
    canSell: !clockProblem && result.state !== 'expired',
  };
}

/** The yearly code ABS sends after payment. */
function activate(db, { machineCode, publicKeyHex, code, now = new Date() }) {
  // Pasted text may carry words around the code (an SMS, say).
  const read = readCode({ publicKeyHex, machineCode, code: findCode(code) || code });
  if (!read) throw new UserError(wrongCodeMessage(code));
  if (read.kind !== KIND.LICENCE) throw new UserError('That is a support code, not a licence code.');
  const today = localDate(now);
  if (read.date < today) throw new UserError(`That code ended on ${read.date}. Ask ABS for a new one.`);
  const current = getMeta(db, 'licence_code');
  const currentRead = current ? readCode({ publicKeyHex, machineCode, code: current }) : null;
  if (currentRead?.kind === KIND.LICENCE && currentRead.date > read.date) {
    throw new UserError(`You already have a licence until ${currentRead.date}.`);
  }
  transaction(db, () => {
    setMeta(db, 'licence_code', read.code);
    setMeta(db, 'licence_activated_at', nowIso());
  });
  return status(db, { machineCode, publicKeyHex, now });
}

/**
 * A one-time code from ABS support: sets a new owner PIN, or clears the clock lock.
 * @returns {{ kind: 'owner'|'clock', recoveryCode?: string }}
 */
function useSupportCode(db, { machineCode, publicKeyHex, code, newPin, now = new Date() }) {
  const read = readCode({ publicKeyHex, machineCode, code: findCode(code) || code });
  if (!read) throw new UserError(wrongCodeMessage(code));
  if (read.kind === KIND.LICENCE) throw new UserError('That is a licence code. Enter it on the Licence screen.');
  if (db.prepare('SELECT 1 FROM used_codes WHERE code = ?').get(read.code)) {
    throw new UserError('That code was already used. Ask ABS for a new one.');
  }
  if (read.kind === KIND.OWNER_RESET) {
    staff.checkPin(newPin);
    // An owner code only works around the day ABS made it.
    if (Math.abs(daysBetween(read.date, localDate(now))) > SUPPORT_CODE_DAYS) {
      throw new UserError('That code has run out. Ask ABS for a new one.');
    }
  }
  return transaction(db, () => {
    db.prepare('INSERT INTO used_codes (code, used_at) VALUES (?, ?)').run(read.code, nowIso());
    if (read.kind === KIND.OWNER_RESET) {
      const { recoveryCode, owner } = staff.resetOwnerPin(db, newPin);
      return { kind: 'owner', recoveryCode, owner };
    }
    // The clock code is for when the computer once had a date far ahead: start counting from now.
    setMeta(db, 'last_seen_at', now.toISOString());
    return { kind: 'clock' };
  });
}

module.exports = { status, activate, useSupportCode, checkClock, wrongCodeMessage, TRIAL_DAYS, GRACE_DAYS, SUPPORT_PHONE };
