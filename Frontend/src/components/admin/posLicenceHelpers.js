import dayjs from 'dayjs';

/** Crockford base32: the letters ABS POS uses in machine codes and licence codes (no I, L, O or U). */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const MACHINE_CODE_LENGTH = 8;
export const DEFAULT_POS_PRICE_GHS = 1000;

/**
 * What people type, cleaned the same way the app does (pos-desktop/electron/licence.js):
 * capitals, no dashes or spaces, look-alike letters fixed (I and L to 1, O to 0, U to V).
 */
export function normaliseMachineCode(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

/** XXXX-XXXX, the way the app shows it. */
export function formatMachineCode(text) {
  const clean = normaliseMachineCode(text);
  return clean.match(/.{1,4}/g)?.join('-') ?? '';
}

/** Why a machine code can't be used yet, or null when it is fine. */
export function machineCodeProblem(text) {
  const clean = normaliseMachineCode(text);
  if (!clean) return 'Enter the machine code.';
  if (clean.length < MACHINE_CODE_LENGTH) {
    return `A machine code has 8 letters or numbers (${clean.length} so far).`;
  }
  if (clean.length > MACHINE_CODE_LENGTH) return 'Too long: a machine code has 8 letters or numbers.';
  if ([...clean].some((char) => !CODE_ALPHABET.includes(char))) return 'That is not a machine code.';
  return null;
}

export const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());

export const formatGhs = (amount) => {
  const value = Number(amount) || 0;
  const decimals = Number.isInteger(value) ? 0 : 2;
  return `GH₵ ${value.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: 2 })}`;
};

/** 'YYYY-MM-DD' (or an ISO time) to "8 Dec 2027". */
export const formatDay = (value) => (value ? dayjs(value).format('D MMM YYYY') : '—');

export const formatDateTime = (value) => (value ? dayjs(value).format('D MMM YYYY, h:mm A') : '—');

export const formatYears = (years) => {
  const count = Number(years);
  if (!count) return '—';
  return count === 1 ? '1 year' : `${count} years`;
};

export const PAYMENT_METHOD_LABELS = {
  paystack: 'Online',
  cash: 'Cash',
  momo: 'MoMo',
  bank: 'Bank',
  free: 'Free',
};

export const paymentMethodLabel = (method) => PAYMENT_METHOD_LABELS[method] || method || '—';

export const CODE_KIND_LABELS = {
  licence: 'Licence',
  owner_reset: 'Owner PIN reset',
  clock_reset: 'Date reset',
};

export const codeKindLabel = (kind) => CODE_KIND_LABELS[kind] || kind || 'Code';

/** One plain line saying what a code is and what it does. */
export function describeCode(code, machineCode) {
  const machine = machineCode ? formatMachineCode(machineCode) : null;
  const forMachine = machine ? ` for machine ${machine}` : '';
  if (code?.kind === 'licence') return `Licence until ${formatDay(code.date)}${forMachine}`;
  if (code?.kind === 'owner_reset') return `Owner PIN reset${forMachine}: works once, within 2 days`;
  if (code?.kind === 'clock_reset') {
    return `Date reset${forMachine}: clears the wrong-date lock, works once`;
  }
  return `Code${forMachine}`;
}

/** The 4 display rows of 7 groups. Uses `codeRows` from the API, else splits `code` itself. */
export function codeRowsFor(code) {
  if (Array.isArray(code?.codeRows) && code.codeRows.length > 0) return code.codeRows;
  const groups = String(code?.code || '').split('-').filter(Boolean);
  const rows = [];
  for (let i = 0; i < groups.length; i += 7) rows.push(groups.slice(i, i + 7).join('-'));
  return rows;
}

/**
 * The end date a licence will have after adding `years`: from its current end date, or from today
 * when it has none or it has ended (the same rule the API uses).
 */
export function licensedUntilAfter(currentUntil, years) {
  const today = dayjs().startOf('day');
  const current = currentUntil ? dayjs(currentUntil) : null;
  const base = current && current.isValid() && !current.isBefore(today) ? current : today;
  return base.add(Number(years) || 1, 'year').format('YYYY-MM-DD');
}
