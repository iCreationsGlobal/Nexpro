/**
 * Reads bank and mobile money statements (CSV or .xlsx). Every bank lays its file out differently, so
 * the columns are guessed and the person can correct the guess.
 */
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { excelCellText } = require('./importParse');

const MAX_LINES = 5000;
const HEADER_SEARCH = 40;
/** Column choices: each is a column number from 0, or null. */
const COLUMNS = ['date', 'description', 'reference', 'amount', 'moneyIn', 'moneyOut', 'direction', 'balance', 'balanceBefore'];

const inputError = (message) => Object.assign(new Error(message), { statusCode: 400 });
const round2 = (value) => Math.round(value * 100) / 100;
const same = (a, b) => Math.abs(a - b) < 0.005;

// ---------------------------------------------------------------------------------------------
// File to rows of text
// ---------------------------------------------------------------------------------------------

const csvToGrid = (text) => {
  const clean = text.replace(/^\uFEFF/, '');
  const sample = clean.split(/\r?\n/).slice(0, HEADER_SEARCH).join('\n');
  const delimiter = [',', ';', '\t'].sort((a, b) => sample.split(b).length - sample.split(a).length)[0];
  const grid = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ''; };
  const endRow = () => { endCell(); grid.push(row); row = []; };
  for (let i = 0; i < clean.length; i += 1) {
    const char = clean[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (clean[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (char === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (char === delimiter) endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  if (cell || row.length) endRow();
  return grid;
};

const excelToGrid = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw inputError('This file could not be read. Open it in Excel, save it as .xlsx or CSV, then try again.');
  }
  const grid = [];
  workbook.worksheets[0]?.eachRow({ includeEmpty: false }, (row) => {
    const cells = [];
    row.eachCell({ includeEmpty: true }, (cell, column) => { cells[column - 1] = excelCellText(cell); });
    grid.push(Array.from(cells, (value) => value ?? ''));
  });
  return grid;
};

const readGrid = async (buffer, fileName = '') => {
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOldExcel = buffer[0] === 0xd0 && buffer[1] === 0xcf;
  if (isOldExcel) throw inputError('This is an older Excel file (.xls). Open it in Excel, save it as .xlsx or CSV, then try again.');
  if (buffer.slice(0, 4).toString() === '%PDF') throw inputError('PDF statements cannot be read. Ask your bank for a CSV or Excel statement.');
  const grid = isZip || /\.xlsx$/i.test(fileName) ? await excelToGrid(buffer) : csvToGrid(buffer.toString('utf8'));
  const rows = grid.filter((row) => row.some((cell) => String(cell).trim()));
  if (rows.length < 2) throw inputError('There are no transactions in this file.');
  if (rows.length > MAX_LINES + HEADER_SEARCH) throw inputError(`This file has more than ${MAX_LINES} lines. Download a shorter period and import it in parts.`);
  return rows;
};

// ---------------------------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** @returns {string|null} YYYY-MM-DD */
const readDate = (value, order = 'dmy') => {
  const text = String(value || '').trim();
  let year; let month; let day;
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (match) [, year, month, day] = match.map(Number);
  if (!match) {
    match = text.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/);
    if (match) {
      const [, a, b, c] = match.map(Number);
      [day, month, year] = order === 'mdy' ? [b, a, c] : [a, b, c];
    }
  }
  if (!match) {
    match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})(?!\d)/i);
    if (match) [day, month, year] = [Number(match[1]), MONTHS.indexOf(match[2].toLowerCase()) + 1, Number(match[3])];
  }
  if (!match) {
    match = text.match(/^([a-z]{3})[a-z]*[-/. ]*(\d{1,2})(?:st|nd|rd|th)?[-/., ]+(\d{4})(?!\d)/i);
    if (match) [month, day, year] = [MONTHS.indexOf(match[1].toLowerCase()) + 1, Number(match[2]), Number(match[3])];
  }
  if (!match) return null;
  if (year < 100) year += 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1990 || year > 2100 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
};

/** @returns {number|null} negative for (50.00), 50.00- and 50.00 DR */
const readAmount = (value) => {
  const text = String(value ?? '').trim();
  if (!/\d/.test(text)) return null;
  const negative = /^\(.*\)$/.test(text) || /-/.test(text) || /\bdr?\.?$/i.test(text);
  const digits = text.replace(/[^\d.,]/g, '').replace(/^[.,]+/, '');
  // "1.234,50" uses a comma for the decimals.
  const plain = /,\d{2}$/.test(digits) && !/\.\d{1,2}$/.test(digits) ? digits.replace(/\./g, '').replace(',', '.') : digits.replace(/,/g, '');
  const number = Number(plain);
  return Number.isFinite(number) ? round2(negative ? -number : number) : null;
};

// ---------------------------------------------------------------------------------------------
// Which column is which
// ---------------------------------------------------------------------------------------------

const GUESSES = [
  ['date', [/^(trans(action)?\.?|tran|trxn|txn|posting|posted|entry)[\s_]*(date|time)/, /^date/, /\bdate\b/]],
  ['balanceBefore', [/bal.*\b(before|b\/f)\b/, /^(opening|previous) bal/]],
  ['balance', [/bal.*\bafter\b/, /\bbal(ance)?\b/]],
  ['moneyIn', [/^(money|paid|amount|total)[\s_]*in\b/, /\bcredits?\b/, /\bdeposits?\b/, /\blodge?ments?\b/, /^cr\.?( amount)?$/]],
  ['moneyOut', [/^(money|paid|amount|total)[\s_]*out\b/, /\bdebits?\b/, /\bwithdrawals?\b/, /\bpayments?\b/, /^dr\.?( amount)?$/]],
  ['amount', [/^(trans(action)?\.?[\s_]*)?amount/, /\bamount\b/, /^value$/]],
  ['direction', [/^(dr\s*\/\s*cr|cr\s*\/\s*dr|d\s*\/\s*c|c\s*\/\s*d|type|dr cr|indicator|sign)$/]],
  ['reference', [/\bref/, /\b(cheque|check|chq)\b/, /\b(trans(action)?\.?|f)[\s_]*id\b/]],
  ['description', [/\b(narration|description|particulars?|details?|remarks?|narrative|memo)\b/, /\b(to|from)[\s_]*name\b/, /\btype\b/]],
];

const guessMapping = (rows) => {
  const words = (cell) => String(cell || '').toLowerCase().replace(/[_\s]+/g, ' ').trim();
  let best = { score: 0, headerRow: 0, columns: {} };
  rows.slice(0, HEADER_SEARCH).forEach((row, headerRow) => {
    const columns = {};
    GUESSES.forEach(([key, patterns]) => {
      const free = (index) => !Object.values(columns).includes(index);
      for (const pattern of patterns) {
        const index = row.findIndex((cell, i) => free(i) && words(cell).length < 40 && !readDate(cell) && pattern.test(words(cell)));
        if (index >= 0) { columns[key] = index; return; }
      }
    });
    const score = Object.keys(columns).length;
    if (columns.date !== undefined && score > best.score) best = { score, headerRow, columns };
  });
  const { headerRow } = best;
  const columns = Object.fromEntries(COLUMNS.map((key) => [key, best.columns[key] ?? null]));
  const body = rows.slice(headerRow + 1);

  // One "in" or "out" column on its own, like "Credit limit", is not a pair.
  if (columns.amount !== null && (columns.moneyIn === null || columns.moneyOut === null)) { columns.moneyIn = null; columns.moneyOut = null; }
  if (columns.moneyIn !== null && columns.moneyOut !== null) columns.amount = null;
  if (columns.direction !== null) {
    const values = body.map((row) => words(row[columns.direction])).filter(Boolean);
    if (columns.amount === null || !values.length || !values.every((value) => /^(c|d|cr|dr|credit|debit)\.?$/.test(value))) {
      if (columns.description === null) columns.description = columns.direction;
      columns.direction = null;
    }
  }
  if (columns.date === null) {
    const index = (body[0] || []).findIndex((cell) => readDate(cell));
    columns.date = index >= 0 ? index : null;
  }

  // 23/12 can only be day first, and 12/23 only month first.
  const parts = body.map((row) => String(row[columns.date] || '').match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ]\d{2}/)).filter(Boolean);
  const dateOrder = parts.some((p) => Number(p[2]) > 12) && !parts.some((p) => Number(p[1]) > 12) ? 'mdy' : 'dmy';
  return { headerRow, columns, dateOrder };
};

/** Only keep choices that make sense for this file. */
const cleanMapping = (input, rows) => {
  const width = Math.max(...rows.map((row) => row.length));
  const column = (value) => (value !== null && value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < width ? Number(value) : null);
  const headerRow = Number(input?.headerRow);
  return {
    headerRow: Number.isInteger(headerRow) && headerRow >= 0 && headerRow < rows.length ? headerRow : 0,
    columns: Object.fromEntries(COLUMNS.map((key) => [key, column(input?.columns?.[key] ?? null)])),
    dateOrder: input?.dateOrder === 'mdy' ? 'mdy' : 'dmy',
  };
};

// ---------------------------------------------------------------------------------------------
// Rows to statement lines
// ---------------------------------------------------------------------------------------------

/**
 * @returns {{ lines: object[], problems: { row: number, message: string }[], skipped: number, warning: string|null }}
 *   Lines are oldest first. `skipped` counts rows with no date or no money, such as totals.
 */
const readLines = (rows, { headerRow, columns, dateOrder }) => {
  const cell = (row, key) => (columns[key] === null ? '' : String(row[columns[key]] ?? '').trim());
  const problems = [];
  let skipped = 0;
  const lines = [];

  rows.slice(headerRow + 1).forEach((row, index) => {
    const number = headerRow + index + 2;
    const balance = readAmount(cell(row, 'balance'));
    const before = readAmount(cell(row, 'balanceBefore'));
    const amount = readAmount(cell(row, 'amount'));
    const moneyIn = readAmount(cell(row, 'moneyIn'));
    const moneyOut = readAmount(cell(row, 'moneyOut'));
    if (amount === null && moneyIn === null && moneyOut === null) { skipped += 1; return; }
    const date = readDate(cell(row, 'date'), dateOrder);
    if (!date) {
      if (!cell(row, 'date')) skipped += 1;
      else problems.push({ row: number, message: `“${cell(row, 'date').slice(0, 40)}” is not a date` });
      return;
    }

    let value;
    let signed = true;
    if (before !== null && balance !== null) value = round2(balance - before);
    else if (columns.moneyIn !== null || columns.moneyOut !== null) value = round2(Math.abs(moneyIn || 0) - Math.abs(moneyOut || 0));
    else if (columns.direction !== null) value = /^d/i.test(cell(row, 'direction')) ? -Math.abs(amount) : Math.abs(amount);
    else { value = amount; signed = false; }
    if (!value) { skipped += 1; return; }
    lines.push({
      row: number, date, amount: value, signed, balance,
      description: cell(row, 'description').replace(/\s+/g, ' ').slice(0, 500) || null,
      reference: cell(row, 'reference').slice(0, 150) || null,
    });
  });

  const newestFirst = lines.length > 1 && (lines[0].date > lines[lines.length - 1].date || (lines[0].date === lines[lines.length - 1].date && !followsBalances(lines) && followsBalances([...lines].reverse())));
  if (newestFirst) lines.reverse();

  // A single column with no minus signs: the balance going up or down says which way the money went.
  let firstUnsure = null;
  const needsBalance = lines.length > 0 && lines.every((line) => !line.signed && line.amount > 0);
  if (needsBalance && columns.balance !== null) {
    lines.forEach((line, i) => {
      const previous = lines[i - 1]?.balance;
      if (i > 0 && previous !== null && line.balance !== null && same(Math.abs(line.balance - previous), line.amount) && line.balance < previous) line.amount = -line.amount;
    });
    // Nothing comes before the first line to compare it with.
    const [first] = lines;
    if (first.balance !== null && first.balance < 0) first.amount = -first.amount;
    else if (first.balance !== null && !same(first.balance, first.amount)) firstUnsure = first;
  }

  const warning = lines.filter((line) => line.balance !== null).length > 2 && !followsBalances(lines)
    ? 'The amounts do not add up to the balances in this file. Check which columns are money in and money out.'
    : null;
  const allIn = needsBalance && columns.balance === null && lines.length > 2
    ? 'Every line counts as money in. If some were payments out, choose the money in and money out columns.'
    : null;
  const unsure = firstUnsure
    ? `Check the first line (${firstUnsure.date}, ${firstUnsure.amount.toFixed(2)}). The file does not say whether it was money in or out, so it counts as money in.`
    : null;
  lines.sort((a, b) => a.date.localeCompare(b.date));
  return { lines: lines.map(({ signed, ...line }) => line), problems, skipped, warning: warning || allIn || unsure };
};

/** Whether most lines move the balance by their own amount. */
function followsBalances(lines) {
  let checked = 0;
  let right = 0;
  lines.forEach((line, i) => {
    const previous = lines[i - 1];
    if (!previous || previous.balance === null || line.balance === null) return;
    checked += 1;
    if (same(Math.abs(line.balance - previous.balance), Math.abs(line.amount)) && (!line.signed || same(line.balance - previous.balance, line.amount))) right += 1;
  });
  return !checked || right / checked >= 0.8;
}

/** Identical lines on one day are told apart by how many came before, so a repeat import still matches. */
const withFingerprints = (lines) => {
  const seen = new Map();
  return lines.map((line) => {
    const key = [line.date, line.amount.toFixed(2), (line.description || '').toLowerCase(), (line.reference || '').toLowerCase()].join('|');
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    return { ...line, fingerprint: crypto.createHash('sha256').update(`${key}|${count}`).digest('hex') };
  });
};

/**
 * @param {Buffer} buffer
 * @param {{ fileName?: string, mapping?: object }} [options] Leave the mapping out to have it guessed.
 */
const parseStatement = async (buffer, { fileName = '', mapping = null } = {}) => {
  const rows = await readGrid(buffer, fileName);
  const used = mapping ? cleanMapping(mapping, rows) : guessMapping(rows);
  const headers = Array.from({ length: Math.max(...rows.map((row) => row.length)) }, (_, i) => String(rows[used.headerRow][i] || '').trim() || `Column ${i + 1}`);
  const { columns } = used;
  const missing = columns.date === null || (columns.amount === null && columns.moneyIn === null && columns.moneyOut === null);
  const result = missing ? { lines: [], problems: [], skipped: 0, warning: 'Choose the date column, and the amount or the money in and money out columns.' } : readLines(rows, used);
  return { headers, mapping: used, ...result, lines: withFingerprints(result.lines) };
};

module.exports = { parseStatement, readDate, readAmount, COLUMNS, MAX_LINES };
