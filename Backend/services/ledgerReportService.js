/**
 * Financial reports built only from posted journal lines, so any figure can be opened to show the
 * transactions that make it up.
 *
 * Every report has the same shape: `columns` (each with the dates it covers) and `rows`. A row with a
 * `drill` can be opened with `getTransactions`, using the row's own range when it has one and the
 * column's otherwise. Amounts are positive in the account's normal direction.
 */
const { QueryTypes } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const { Account, Setting } = require('../models');
const { getAccountCodes } = require('../config/accountingAccountCodes');
const { sumByAccount } = require('./accountingReportService');

const DAY = 'YYYY-MM-DD';
const MAX_MONTHS = 12;
const MAX_PAGE_SIZE = 5000;
const REPORTS = ['profit-loss', 'balance-sheet', 'cash-flow', 'trial-balance', 'general-ledger'];
const COMPARISONS = ['none', 'previous', 'lastYear', 'months'];

const CASH_GROUPS = {
  customers: { section: 'operating', label: 'Money from customers' },
  suppliers: { section: 'operating', label: 'Paid to suppliers and for stock' },
  expenses: { section: 'operating', label: 'Paid for expenses' },
  taxes: { section: 'operating', label: 'Staff pay and taxes' },
  other: { section: 'operating', label: 'Other day-to-day money' },
  investing: { section: 'investing', label: 'Equipment and other long-term assets' },
  financing: { section: 'financing', label: 'Owner money and loans' },
  opening: { section: 'opening', label: 'Opening balances entered' },
};
const CASH_SECTIONS = [
  ['operating', 'Day-to-day business', 'Net cash from day-to-day business'],
  ['investing', 'Investing', 'Net cash from investing'],
  ['financing', 'Financing', 'Net cash from financing'],
];

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const round2 = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};
const add = (a, b) => a.map((value, i) => round2(value + b[i]));
const subtract = (a, b) => a.map((value, i) => round2(value - b[i]));
const hasAmount = (amounts) => amounts.some((value) => value !== 0);

const typeOf = (account) => {
  const type = String(account?.type || '').toLowerCase();
  if (type === 'revenue') return 'income';
  return ['asset', 'liability', 'equity', 'income', 'cogs', 'expense'].includes(type) ? type : 'other';
};
const isBalanceSheetType = (type) => ['asset', 'liability', 'equity'].includes(type);
/** 1 when debits increase the account, -1 when credits do. */
const directionOf = (type) => (['liability', 'equity', 'income'].includes(type) ? -1 : 1);

const parseDay = (value, name) => {
  const text = String(value || '');
  const parsed = dayjs(text);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !parsed.isValid() || parsed.format(DAY) !== text) {
    throw badRequest(`${name} must be a date like 2026-12-31`);
  }
  return parsed;
};
const dayBefore = (day) => dayjs(day).subtract(1, 'day').format(DAY);
const yearStart = (day) => `${String(day).slice(0, 4)}-01-01`;

const rangeLabel = (from, to) =>
  from.isSame(from.startOf('month'), 'day') && to.isSame(from.endOf('month'), 'day')
    ? from.format('MMM YYYY')
    : `${from.format(from.isSame(to, 'year') ? 'D MMM' : 'D MMM YYYY')} – ${to.format('D MMM YYYY')}`;

/** The periods to show side by side. The first is always the one asked for, except when split by month. */
const buildPeriods = (startDate, endDate, compare = 'none') => {
  const from = parseDay(startDate, 'startDate');
  const to = parseDay(endDate, 'endDate');
  if (to.isBefore(from)) throw badRequest('The end date is before the start date');
  if (!COMPARISONS.includes(compare)) throw badRequest('Unknown comparison');

  const period = (a, b) => ({ from: a.format(DAY), to: b.format(DAY), label: rangeLabel(a, b) });
  const startsMonth = from.isSame(from.startOf('month'), 'day');
  const endsMonth = to.isSame(to.endOf('month'), 'day');
  const periods = [period(from, to)];

  if (compare === 'previous') {
    const start = startsMonth && endsMonth
      ? from.subtract(to.startOf('month').diff(from, 'month') + 1, 'month')
      : from.subtract(to.diff(from, 'day') + 1, 'day');
    periods.push(period(start, from.subtract(1, 'day')));
  } else if (compare === 'lastYear') {
    const end = to.subtract(1, 'year');
    periods.push(period(from.subtract(1, 'year'), endsMonth ? end.endOf('month') : end));
  } else if (compare === 'months') {
    const count = to.startOf('month').diff(from.startOf('month'), 'month') + 1;
    if (count > MAX_MONTHS) throw badRequest(`Choose ${MAX_MONTHS} months or less to see figures by month`);
    return Array.from({ length: count }, (_, i) => {
      const month = from.startOf('month').add(i, 'month');
      return period(i === 0 ? from : month, i === count - 1 ? to : month.endOf('month'));
    });
  }
  return periods;
};

/** Balances for several ranges, lined up as one row per account with one signed amount per range. */
const loadAccountRows = async (tenantId, ranges) => {
  const results = await Promise.all(ranges.map((range) => sumByAccount(tenantId, range)));
  const byId = new Map();
  results.forEach((rows, i) => rows.forEach((row) => {
    if (!byId.has(row.accountId)) {
      byId.set(row.accountId, { accountId: row.accountId, account: row.account, type: typeOf(row.account), net: ranges.map(() => 0) });
    }
    byId.get(row.accountId).net[i] = round2(row.debit - row.credit);
  }));
  return [...byId.values()].sort((a, b) => String(a.account.code).localeCompare(String(b.account.code)));
};

const heading = (label) => ({ kind: 'heading', label });
const totalRow = (label, amounts, extra = {}) => ({ kind: 'total', label, amounts, ...extra });
const accountRow = (row, amounts, extra = {}) => ({
  kind: 'account',
  label: row.account.name,
  code: row.account.code,
  amounts,
  drill: { type: 'account', accountId: row.accountId },
  ...extra,
});

/** A heading, its accounts, and their total. */
const accountSection = (rows, types, count) => {
  const items = rows
    .filter((row) => types.includes(row.type))
    .map((row) => accountRow(row, row.net.map((value) => round2(value * directionOf(row.type)))))
    .filter((row) => hasAmount(row.amounts));
  const total = items.reduce((sum, row) => add(sum, row.amounts), Array(count).fill(0));
  return { items, total };
};

const getProfitLoss = async (tenantId, { startDate, endDate, compare }) => {
  const periods = buildPeriods(startDate, endDate, compare);
  const columns = periods.map(({ from, to, label }) => ({ label, range: { from, to } }));
  if (compare === 'months' && periods.length > 1) columns.push({ label: 'Total', range: { from: startDate, to: endDate } });

  const accounts = await loadAccountRows(tenantId, columns.map((column) => column.range));
  const section = (...types) => accountSection(accounts, types, columns.length);
  const income = section('income');
  const cogs = section('cogs');
  const expenses = section('expense');
  const other = section('other');
  const gross = subtract(income.total, cogs.total);
  const net = subtract(subtract(gross, expenses.total), other.total);
  const margin = (profit) => profit.map((value, i) => (income.total[i] > 0 ? round2((value / income.total[i]) * 100) : null));

  return {
    columns,
    rows: [
      heading('Income'), ...income.items, totalRow('Total income', income.total),
      ...(cogs.items.length ? [heading('Cost of sales'), ...cogs.items, totalRow('Total cost of sales', cogs.total)] : []),
      totalRow('Gross profit', gross, { strong: true }),
      { kind: 'percent', label: 'Gross profit margin', amounts: margin(gross) },
      heading('Expenses'), ...expenses.items, totalRow('Total expenses', expenses.total),
      ...(other.items.length ? [heading('Other costs'), ...other.items, totalRow('Total other costs', other.total)] : []),
      totalRow('Net profit', net, { strong: true }),
      { kind: 'percent', label: 'Net profit margin', amounts: margin(net) },
    ],
    isEmpty: ![income, cogs, expenses, other].some((part) => part.items.length),
  };
};

/** Profit (credit minus debit) of every income and cost account, for each range. */
const profitOf = (accounts, index) =>
  round2(accounts.filter((row) => !isBalanceSheetType(row.type)).reduce((sum, row) => sum - row.net[index], 0));

const getFirstEntryDate = async (tenantId) => {
  const [row] = await sequelize.query(
    'SELECT MIN("entryDate")::text AS first FROM journal_entries WHERE "tenantId" = :tenantId AND status = \'posted\'',
    { replacements: { tenantId }, type: QueryTypes.SELECT },
  );
  return row?.first || null;
};

const getBalanceSheet = async (tenantId, { startDate, endDate, compare }) => {
  const dates = buildPeriods(startDate, endDate, compare).map((period) => period.to);
  const columns = dates.map((to) => ({ label: `As at ${dayjs(to).format('D MMM YYYY')}`, range: { to } }));
  const n = columns.length;
  const [accounts, firstEntry] = await Promise.all([
    loadAccountRows(tenantId, [...dates.map((to) => ({ to })), ...dates.map((to) => ({ before: yearStart(to) }))]),
    getFirstEntryDate(tenantId),
  ]);

  const atDates = accounts.map((row) => ({ ...row, net: row.net.slice(0, n) }));
  const assets = accountSection(atDates, ['asset'], n);
  const liabilities = accountSection(atDates, ['liability'], n);
  const equity = accountSection(atDates, ['equity'], n);
  const earlier = dates.map((_, i) => profitOf(accounts, n + i));
  const thisYear = dates.map((_, i) => round2(profitOf(accounts, i) - earlier[i]));
  const totalEquity = add(add(equity.total, earlier), thisYear);
  const totalFunding = add(liabilities.total, totalEquity);

  return {
    columns,
    rows: [
      heading('What the business has (assets)'), ...assets.items, totalRow('Total assets', assets.total, { strong: true }),
      heading('What it owes (liabilities)'), ...liabilities.items, totalRow('Total liabilities', liabilities.total),
      heading("Owner's share (equity)"), ...equity.items,
      ...(hasAmount(earlier) ? [{
        kind: 'account', label: 'Profit from earlier years', amounts: earlier, drill: { type: 'profit' },
        ranges: dates.map((to) => ({ from: firstEntry, to: dayBefore(yearStart(to)) })),
      }] : []),
      {
        kind: 'account', label: 'Profit this year', amounts: thisYear, drill: { type: 'profit' },
        ranges: dates.map((to) => ({ from: yearStart(to), to })),
      },
      totalRow('Total equity', totalEquity),
      totalRow('Total liabilities and equity', totalFunding, { strong: true }),
    ],
    difference: subtract(assets.total, totalFunding),
    isEmpty: !assets.items.length && !liabilities.items.length && !equity.items.length && !hasAmount(earlier) && !hasAmount(thisYear),
  };
};

const getTrialBalance = async (tenantId, { startDate, endDate }) => {
  buildPeriods(startDate, endDate);
  const year = yearStart(endDate);
  const [accounts, firstEntry] = await Promise.all([
    loadAccountRows(tenantId, [{ to: endDate }, { before: year }]),
    getFirstEntryDate(tenantId),
  ]);
  // Income and costs restart each year; what came before is kept as one line of earlier profit.
  const sides = (net) => [net > 0 ? net : 0, net < 0 ? round2(-net) : 0];
  const rows = accounts
    .map((row) => {
      const isBalance = isBalanceSheetType(row.type);
      const net = isBalance ? row.net[0] : round2(row.net[0] - row.net[1]);
      return accountRow(row, sides(net), isBalance ? {} : { ranges: Array(2).fill({ from: year, to: endDate }) });
    })
    .filter((row) => hasAmount(row.amounts));
  const earlier = profitOf(accounts, 1);
  if (earlier !== 0) {
    rows.push({
      kind: 'account', label: 'Profit from earlier years', amounts: sides(-earlier), drill: { type: 'profit' },
      ranges: Array(2).fill({ from: firstEntry, to: dayBefore(year) }),
    });
  }
  const total = rows.reduce((sum, row) => add(sum, row.amounts), [0, 0]);
  return {
    columns: ['Debit', 'Credit'].map((label) => ({ label, range: { to: endDate } })),
    rows: [...rows, totalRow('Total', total, { strong: true })],
    difference: [round2(total[0] - total[1])],
    blankZeros: true,
    isEmpty: !rows.length,
  };
};

const getGeneralLedger = async (tenantId, { startDate, endDate }) => {
  buildPeriods(startDate, endDate);
  const [before, during] = await Promise.all([
    sumByAccount(tenantId, { before: startDate }),
    sumByAccount(tenantId, { from: startDate, to: endDate }),
  ]);
  const byId = new Map();
  [...before, ...during].forEach((row) => byId.set(row.accountId, row));
  const find = (rows, id) => rows.find((row) => row.accountId === id) || { debit: 0, credit: 0 };

  const rows = [...byId.values()]
    .sort((a, b) => String(a.account.code).localeCompare(String(b.account.code)))
    .map((row) => {
      const type = typeOf(row.account);
      const direction = directionOf(type);
      const start = find(before, row.accountId);
      const move = find(during, row.accountId);
      // Income and costs are for a period, so they have no balance brought forward.
      const opening = isBalanceSheetType(type) ? round2((start.debit - start.credit) * direction) : 0;
      const closing = round2(opening + (move.debit - move.credit) * direction);
      return accountRow(row, [opening, round2(move.debit), round2(move.credit), closing], {
        ranges: Array(4).fill({ from: startDate, to: endDate }),
      });
    })
    .filter((row) => hasAmount(row.amounts));
  return {
    columns: ['Opening balance', 'Debit', 'Credit', 'Closing balance'].map((label) => ({ label, range: { from: startDate, to: endDate } })),
    rows,
    isEmpty: !rows.length,
  };
};

// ---------------------------------------------------------------------------------------------
// Cash flow
// ---------------------------------------------------------------------------------------------

const CASH_NAME = /\b(cash|bank|momo|mobile money|undeposited)\b/i;

/** Which accounts hold money, and which kind of cash movement each other account explains. */
const classifyForCash = async (tenantId) => {
  const [codes, accounts] = await Promise.all([
    getAccountCodes(tenantId),
    Account.findAll({ where: { tenantId }, attributes: ['id', 'code', 'name', 'type', 'category', 'metadata'], raw: true }),
  ]);
  const ids = { cash: [], vat: [], customers: [], suppliers: [], expenses: [], taxes: [], other: [], investing: [], financing: [] };
  const cashNames = [];
  accounts.forEach((account) => {
    const type = typeOf(account);
    const category = String(account.category || '');
    const is = (role) => account.metadata?.systemRole === role || account.code === codes[role];
    let group = 'other';
    if (is('cash') || is('undeposited') || account.metadata?.isMoney || (type === 'asset' && CASH_NAME.test(account.name))) {
      group = 'cash';
      cashNames.push(account.name);
    } else if (is('vatPayable')) group = 'vat';
    else if (is('accountsReceivable') || (type === 'income' && !/other/i.test(category))) group = 'customers';
    else if (is('accountsPayable') || is('stockClearing') || is('inventory') || type === 'cogs') group = 'suppliers';
    else if (['2130', '2140'].includes(account.code) && type === 'liability') group = 'taxes';
    else if (type === 'expense') group = 'expenses';
    else if (account.metadata?.systemRole === 'assetDisposal' || (type === 'asset' && /fixed|non.?current|long.?term|property|equipment/i.test(category))) group = 'investing';
    else if (type === 'equity' || (type === 'liability' && (/long.?term|non.?current/i.test(category) || /\b(loan|loans|borrowing|borrowings)\b/i.test(account.name)))) group = 'financing';
    ids[group].push(account.id);
  });
  // An empty list is not valid SQL, and NULL matches nothing.
  const lists = Object.fromEntries(Object.entries(ids).map(([key, list]) => [`${key}Ids`, list.length ? list : [null]]));
  return { ids, lists, cashNames };
};

const touches = (list) =>
  `EXISTS (SELECT 1 FROM journal_entry_lines x WHERE x."journalEntryId" = e.id AND x."tenantId" = :tenantId AND x."accountId" IN (:${list}))`;
/**
 * In an entry that moves cash, the other lines say why, and together they equal the movement.
 * VAT belongs with customers when it was charged on a sale, and with taxes when it was paid over.
 */
const CASH_GROUP_SQL = `CASE
  WHEN e.source = 'opening_balance' THEN 'opening'
  WHEN l."accountId" IN (:vatIds) AND ${touches('customersIds')} THEN 'customers'
  WHEN l."accountId" IN (:vatIds) THEN 'taxes'
  ${['customers', 'suppliers', 'expenses', 'taxes', 'investing', 'financing'].map((g) => `WHEN l."accountId" IN (:${g}Ids) THEN '${g}'`).join('\n  ')}
  ELSE 'other' END`;
const CASH_WHERE = `l."accountId" NOT IN (:cashIds) AND ${touches('cashIds')}`;
const LINES_SQL = `FROM journal_entry_lines l
  JOIN journal_entries e ON e.id = l."journalEntryId" AND e."tenantId" = :tenantId AND e.status = 'posted'
  WHERE l."tenantId" = :tenantId`;

const getCashFlow = async (tenantId, { startDate, endDate, compare }) => {
  const periods = buildPeriods(startDate, endDate, compare);
  const columns = periods.map(({ from, to, label }) => ({ label, range: { from, to } }));
  if (compare === 'months' && periods.length > 1) columns.push({ label: 'Total', range: { from: startDate, to: endDate } });
  const { ids, lists, cashNames } = await classifyForCash(tenantId);

  const cashAt = async (range) => {
    const rows = await sumByAccount(tenantId, range);
    return round2(rows.filter((row) => ids.cash.includes(row.accountId)).reduce((sum, row) => sum + row.debit - row.credit, 0));
  };
  const [flows, opening, closing] = await Promise.all([
    ids.cash.length
      ? Promise.all(columns.map(({ range }) => sequelize.query(
        `SELECT ${CASH_GROUP_SQL} AS "group", SUM(l.credit - l.debit) AS amount ${LINES_SQL}
           AND ${CASH_WHERE} AND e."entryDate" BETWEEN :from AND :to GROUP BY 1`,
        { replacements: { tenantId, ...lists, ...range }, type: QueryTypes.SELECT },
      )))
      : columns.map(() => []),
    Promise.all(columns.map(({ range }) => cashAt({ before: range.from }))),
    Promise.all(columns.map(({ range }) => cashAt({ to: range.to }))),
  ]);
  const amountsOf = (group) => flows.map((rows) => round2(rows.find((row) => row.group === group)?.amount));

  const rows = [];
  let change = columns.map(() => 0);
  const addGroups = (section) => {
    const items = Object.entries(CASH_GROUPS)
      .filter(([, spec]) => spec.section === section)
      .map(([group, spec]) => ({ kind: 'account', label: spec.label, amounts: amountsOf(group), drill: { type: 'cash', group } }))
      .filter((row) => hasAmount(row.amounts));
    const total = items.reduce((sum, row) => add(sum, row.amounts), columns.map(() => 0));
    change = add(change, total);
    return { items, total };
  };
  CASH_SECTIONS.forEach(([section, title, totalTitle]) => {
    const { items, total } = addGroups(section);
    if (items.length) rows.push(heading(title), ...items, totalRow(totalTitle, total));
  });
  const { items: openingItems } = addGroups('opening');
  rows.push(
    ...openingItems,
    totalRow('Change in cash', change, { strong: true }),
    totalRow('Cash at the start', opening),
    totalRow('Cash at the end', closing, { strong: true }),
  );
  return {
    columns,
    rows,
    difference: subtract(closing, add(opening, change)),
    note: cashNames.length ? `Cash means the money in: ${cashNames.join(', ')}.` : null,
    isEmpty: !flows.some((list) => list.length) && !hasAmount(opening),
  };
};

// ---------------------------------------------------------------------------------------------
// One entry point, and the transactions behind a figure
// ---------------------------------------------------------------------------------------------

/**
 * When automatic bookkeeping took over, if this report includes entries posted before that. Those can
 * count a sale twice. Reads the setting without creating it.
 */
const getOlderEntriesNotice = async (tenantId, { from, to }) => {
  const setting = await Setting.findOne({ where: { tenantId, key: 'bookkeeping' }, attributes: ['value'], raw: true });
  const syncFrom = setting?.value?.syncFrom;
  if (!syncFrom) return null;
  const [row] = await sequelize.query(
    `SELECT EXISTS (SELECT 1 FROM journal_entries WHERE "tenantId" = :tenantId AND status = 'posted' AND "createdAt" < :syncFrom
       AND source IN ('sale_revenue', 'invoice_revenue') AND "entryDate" <= :to ${from ? 'AND "entryDate" >= :from' : ''}) AS found`,
    { replacements: { tenantId, syncFrom: new Date(syncFrom), from: from || null, to }, type: QueryTypes.SELECT },
  );
  return row.found ? { before: dayjs(syncFrom).format(DAY) } : null;
};

const BUILDERS = {
  'profit-loss': getProfitLoss,
  'balance-sheet': getBalanceSheet,
  'cash-flow': getCashFlow,
  'trial-balance': getTrialBalance,
  'general-ledger': getGeneralLedger,
};

const getReport = async (tenantId, report, { startDate, endDate, compare = 'none' } = {}) => {
  if (!REPORTS.includes(report)) throw badRequest('Unknown report');
  const data = await BUILDERS[report](tenantId, { startDate, endDate, compare });
  const periods = buildPeriods(startDate, endDate, compare);
  const coversAllTime = ['balance-sheet', 'trial-balance'].includes(report);
  const olderEntries = await getOlderEntriesNotice(tenantId, {
    from: coversAllTime ? null : periods.reduce((min, p) => (p.from < min ? p.from : min), startDate),
    to: endDate,
  });
  return { report, startDate, endDate, ...data, olderEntries };
};

/**
 * The transactions behind a figure, oldest first with a running balance.
 * @param {string} tenantId
 * @param {{ accountId?: string, cashGroup?: string, startDate?: string, endDate: string, page?: number, limit?: number }} options
 */
const getTransactions = async (tenantId, { accountId, cashGroup, startDate, endDate, page = 1, limit = 50 } = {}) => {
  const to = parseDay(endDate, 'endDate').format(DAY);
  const from = startDate ? parseDay(startDate, 'startDate').format(DAY) : null;
  const pageSize = Math.min(Math.max(parseInt(limit, 10) || 50, 1), MAX_PAGE_SIZE);
  const pageNumber = Math.max(parseInt(page, 10) || 1, 1);

  let title;
  let direction;
  let condition;
  let opening = 0;
  let replacements = { tenantId, from, to, limit: pageSize, offset: (pageNumber - 1) * pageSize };

  if (cashGroup) {
    if (!CASH_GROUPS[cashGroup]) throw badRequest('Unknown cash group');
    const { lists } = await classifyForCash(tenantId);
    title = CASH_GROUPS[cashGroup].label;
    direction = -1;
    condition = `${CASH_WHERE} AND ${CASH_GROUP_SQL} = :cashGroup`;
    replacements = { ...replacements, ...lists, cashGroup };
  } else {
    if (!/^[0-9a-f-]{36}$/i.test(String(accountId || ''))) throw badRequest('Choose an account');
    const account = await Account.findOne({ where: { tenantId, id: accountId }, attributes: ['id', 'code', 'name', 'type'], raw: true });
    if (!account) throw Object.assign(new Error('Account not found'), { statusCode: 404 });
    const type = typeOf(account);
    title = account.name;
    direction = directionOf(type);
    condition = 'l."accountId" = :accountId';
    replacements.accountId = accountId;
    if (from && isBalanceSheetType(type)) {
      const before = await sumByAccount(tenantId, { before: from, accountId });
      opening = round2(before.reduce((sum, row) => sum + row.debit - row.credit, 0) * direction);
    }
  }

  const base = `${LINES_SQL} AND ${condition} AND e."entryDate" <= :to ${from ? 'AND e."entryDate" >= :from' : ''}`;
  const amount = `(l.debit - l.credit) * ${direction}`;
  const [rows, [totals]] = await Promise.all([
    sequelize.query(
      `SELECT l.id, e.id AS "entryId", l."accountId", e."entryDate"::text AS date, e.reference,
         COALESCE(NULLIF(e.description, ''), l.description) AS description, e.source, e."sourceId", l.debit, l.credit,
         ${amount} AS amount,
         SUM(${amount}) OVER (ORDER BY e."entryDate", e."createdAt", e.id, l.id ROWS UNBOUNDED PRECEDING) AS running
       ${base}
       ORDER BY e."entryDate", e."createdAt", e.id, l.id LIMIT :limit OFFSET :offset`,
      { replacements, type: QueryTypes.SELECT },
    ),
    sequelize.query(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit, COALESCE(SUM(${amount}), 0) AS amount ${base}`,
      { replacements, type: QueryTypes.SELECT },
    ),
  ]);

  // Looked up for all the rows at once: one lookup per row is very slow on a long export.
  const siblings = rows.length
    ? await sequelize.query(
      `SELECT DISTINCT o."journalEntryId" AS "entryId", o."accountId", a.name
       FROM journal_entry_lines o JOIN accounts a ON a.id = o."accountId"
       WHERE o."tenantId" = :tenantId AND o."journalEntryId" IN (:entryIds) ORDER BY a.name`,
      { replacements: { tenantId, entryIds: [...new Set(rows.map((row) => row.entryId))] }, type: QueryTypes.SELECT },
    )
    : [];
  const byEntry = new Map();
  siblings.forEach((row) => byEntry.set(row.entryId, [...(byEntry.get(row.entryId) || []), row]));

  return {
    title,
    startDate: from,
    endDate: to,
    opening,
    total: round2(totals.amount),
    closing: round2(opening + Number(totals.amount)),
    debit: round2(totals.debit),
    credit: round2(totals.credit),
    count: totals.count,
    page: pageNumber,
    limit: pageSize,
    rows: rows.map(({ running, accountId: ownAccountId, ...row }) => ({
      ...row,
      otherAccounts: (byEntry.get(row.entryId) || []).filter((o) => o.accountId !== ownAccountId).map((o) => o.name).join(', '),
      debit: round2(row.debit),
      credit: round2(row.credit),
      amount: round2(row.amount),
      balance: round2(opening + Number(running)),
    })),
  };
};

module.exports = { REPORTS, COMPARISONS, buildPeriods, getReport, getTransactions };
