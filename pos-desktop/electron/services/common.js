/** A problem to show the person as it is ("That barcode is already used by Milo 400g"). */
class UserError extends Error {
  constructor(message, details = undefined) {
    super(message);
    this.name = 'UserError';
    this.userFacing = true;
    this.details = details;
  }
}

const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const optionalText = (value, max = 200) => text(value, max) || null;

/** 'YYYY-MM-DD' of a Date in this computer's time zone. */
function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The instants a local day range covers: from the start of fromDate to the start of the day after toDate. */
function dayRange(fromDate, toDate) {
  const valid = /^\d{4}-\d{2}-\d{2}$/;
  if (!valid.test(fromDate || '') || !valid.test(toDate || '')) throw new UserError('Pick the dates again.');
  const start = new Date(`${fromDate}T00:00:00`);
  const end = new Date(`${toDate}T00:00:00`);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** Phone digits for comparing numbers typed differently (024…, +233 24…, 23324…). */
function phoneKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('233')) return digits.slice(3);
  if (digits.startsWith('0')) return digits.slice(1);
  return digits;
}

module.exports = { UserError, text, optionalText, localDate, dayRange, phoneKey };
