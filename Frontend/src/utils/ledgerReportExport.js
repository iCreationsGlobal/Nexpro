import { downloadCsvFile, rowsToCsv } from '../pages/reports/rental/rentalReportExports';

/** Text a spreadsheet would run as a formula is kept as plain text. */
const safeText = (value) => {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
};
const fileName = (parts) => `${parts.filter(Boolean).join('_').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}.csv`;
// The marker at the start makes Excel read names and symbols correctly.
const download = (headers, rows, meta, name) => downloadCsvFile(`\uFEFF${rowsToCsv(headers, rows, meta)}`, name);

export const reportToCsvRows = (report) =>
  report.rows.map((row) => [
    safeText(row.label),
    row.code || '',
    ...(row.kind === 'heading' ? report.columns.map(() => '') : row.amounts.map((value) => value ?? '')),
  ]);

export const downloadReportCsv = (report, { title, businessName }) =>
  download(
    ['', 'Account code', ...report.columns.map((column) => column.label)],
    reportToCsvRows(report),
    [[safeText(businessName)], [title], [`${report.startDate} to ${report.endDate}`]],
    fileName([title, report.startDate, report.endDate]),
  );

export const downloadTransactionsCsv = (data, { businessName }) =>
  download(
    ['Date', 'Reference', 'Description', 'Other accounts', 'Debit', 'Credit', 'Balance'],
    [
      ...(data.opening ? [['', '', 'Opening balance', '', '', '', data.opening]] : []),
      ...data.rows.map((row) => [row.date, safeText(row.reference), safeText(row.description), safeText(row.otherAccounts), row.debit, row.credit, row.balance]),
    ],
    [[safeText(businessName)], [safeText(data.title)], [`${data.startDate || 'Start'} to ${data.endDate}`]],
    fileName([data.title, data.startDate, data.endDate]),
  );

/** @param {Array<Array<string|number>>} rows - when, who, what was done, kind, record, amount, details */
export const downloadAuditCsv = (rows, { businessName }) =>
  download(
    ['When', 'Who', 'Action', 'Kind', 'Record', 'Amount', 'Details'],
    rows.map((row) => row.map((value) => (typeof value === 'string' ? safeText(value) : value ?? ''))),
    [[safeText(businessName)], ['Audit trail']],
    fileName(['audit-trail', new Date().toISOString().slice(0, 10)]),
  );

/** @param {Array<object>} rows - from `budgetRows` */
export const downloadBudgetCsv = (rows, { businessName, period }) =>
  download(
    ['', 'Budget', 'Actual', 'Difference'],
    rows.map((row) => (row.kind === 'heading' ? [row.label, '', '', ''] : [safeText(row.label), row.budget, row.actual, row.difference])),
    [[safeText(businessName)], ['Budget and actual'], [period]],
    fileName(['budget', period]),
  );

export const downloadStatementCsv = (data, { businessName }) =>
  download(
    ['Date', 'Transaction', 'Reference', 'Billed', 'Paid', 'Owed'],
    [
      ['', 'Owed before these dates', '', '', '', data.opening],
      ...data.rows.map((row) => [row.date, row.type === 'bill' ? row.number : `Payment for ${row.number}`, safeText(row.reference), row.billed || '', row.paid || '', row.balance]),
      ['', 'Total', '', data.billed, data.paid, data.closing],
    ],
    [[safeText(businessName)], [safeText(`Supplier statement: ${data.vendor.name}`)], [`${data.startDate} to ${data.endDate}`]],
    fileName(['statement', data.vendor.name, data.startDate, data.endDate]),
  );

/** Opens the browser's print window, where the report can also be saved as a PDF. */
export const printReport = (element, { title, businessName }) => {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.title = title;
  const style = win.document.createElement('style');
  style.textContent = `body{font-family:system-ui,sans-serif;padding:24px;color:#111}h1{font-size:18px;margin:0}
    table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left}
    th:not(:first-child),td:not(:first-child){text-align:right}tr[data-kind=heading] td,tr[data-kind=total] td{font-weight:600}
    button{all:unset}[data-no-print]{display:none}`;
  win.document.head.append(style);
  const name = win.document.createElement('h1');
  name.textContent = businessName || '';
  win.document.body.append(name, win.document.importNode(element, true));
  win.focus();
  win.print();
  win.close();
  return true;
};
