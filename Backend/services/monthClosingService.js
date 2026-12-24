/**
 * Closing months. Once a month is closed its figures stay as they are: see `utils/closedBooks`.
 */
const { QueryTypes } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const { Setting, User } = require('../models');
const bookkeepingService = require('./bookkeepingService');
const bookkeepingCheckService = require('./bookkeepingCheckService');
const ledgerReportService = require('./ledgerReportService');
const auditTrail = require('./auditTrailService');
const fixedAssetService = require('./fixedAssetService');
const { NOT_MATCHED } = require('./bankingService');
const { CLOSING_SETTING_KEY, getClosedThrough, firstOpenDay } = require('../utils/closedBooks');

const DAY = 'YYYY-MM-DD';
const MONTH = 'YYYY-MM';
const HISTORY_LIMIT = 200;
const MONTHS_SHOWN = 36;
const LATE_SHOWN = 50;
const NAMES_SHOWN = 5;

const inputError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const select = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
const monthEnd = (month) => dayjs(`${month}-01`).endOf('month').format(DAY);
const monthName = (month) => dayjs(`${month}-01`).format('MMMM YYYY');
const lastCompleteMonth = () => dayjs().subtract(1, 'month').format(MONTH);

const readMonth = (value) => {
  const month = String(value || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw inputError('Choose a month');
  return month;
};

/** Months from `from` to `to`, newest first. */
const monthsBetween = (from, to) => {
  const months = [];
  for (let month = dayjs(`${to}-01`); month.format(MONTH) >= from && months.length < MONTHS_SHOWN; month = month.subtract(1, 'month')) {
    months.push(month.format(MONTH));
  }
  return months;
};

const getFigures = async (tenantId, month) => {
  const { rows } = await ledgerReportService.getReport(tenantId, 'profit-loss', { startDate: `${month}-01`, endDate: monthEnd(month) });
  const amount = (label) => rows.find((row) => row.kind === 'total' && row.label === label)?.amounts[0] || 0;
  const income = amount('Total income');
  const profit = amount('Net profit');
  return { income, costs: round2(income - profit), profit };
};

/** What is worth settling before the month is closed. None of it stops the closing. */
const getChecks = async (tenantId, through) => {
  const params = { tenantId, through };
  const [unposted, drafts, review, unreconciled, belowZero, expenses, payroll, recurring] = await Promise.all([
    bookkeepingCheckService.findUnposted(tenantId),
    select(
      `SELECT COALESCE(NULLIF(description, ''), reference, 'Journal entry') AS name FROM journal_entries
       WHERE "tenantId" = :tenantId AND status = 'draft' AND "entryDate" <= :through ORDER BY "entryDate"`,
      params
    ),
    select(
      `SELECT a.name, COUNT(*)::int AS count FROM bank_statement_lines s JOIN accounts a ON a.id = s."accountId"
       WHERE s."tenantId" = :tenantId AND NOT s.excluded AND s.date <= :through
         AND ${NOT_MATCHED} GROUP BY a.name ORDER BY a.name`,
      params
    ),
    select(
      `SELECT a.name FROM accounts a
       WHERE a."tenantId" = :tenantId AND a."isActive" IS NOT FALSE AND a.metadata->>'moneyKind' IN ('bank', 'mobile_money')
         AND EXISTS (SELECT 1 FROM journal_entry_lines l JOIN journal_entries e ON e.id = l."journalEntryId" AND e.status = 'posted'
                     WHERE l."accountId" = a.id AND e."entryDate" <= :through)
         AND NOT EXISTS (SELECT 1 FROM bank_reconciliations r WHERE r."accountId" = a.id AND r.status = 'finished' AND r."statementDate" >= :through)
       ORDER BY a.name`,
      params
    ),
    bookkeepingService.resolveAccounts(tenantId, { create: false }).then(({ roles }) =>
      select(
        `SELECT a.name FROM accounts a JOIN journal_entry_lines l ON l."accountId" = a.id
         JOIN journal_entries e ON e.id = l."journalEntryId" AND e.status = 'posted' AND e."entryDate" <= :through
         WHERE a."tenantId" = :tenantId AND (a.id::text IN (:builtIn) OR a.metadata->>'moneyKind' IS NOT NULL)
         GROUP BY a.id, a.name HAVING SUM(l.debit - l.credit) < -0.005 ORDER BY a.name`,
        { ...params, builtIn: [roles.cash.id, roles.undeposited.id] }
      )),
    select(
      `SELECT "expenseNumber" AS name FROM expenses
       WHERE "tenantId" = :tenantId AND "approvalStatus" = 'pending_approval' AND "isArchived" IS NOT TRUE AND "expenseDate" < (:through)::date + 1 ORDER BY "expenseDate"`,
      params
    ),
    select(
      `SELECT 'Paid on ' || to_char("payDate", 'FMDD Mon YYYY') AS name FROM payroll_runs
       WHERE "tenantId" = :tenantId AND status IN ('draft', 'processing') AND "payDate" <= :through ORDER BY "payDate"`,
      params
    ),
    select(
      `SELECT name FROM recurring_journals WHERE "tenantId" = :tenantId AND status = 'active' AND "nextRunDate" <= :through
         AND ("endDate" IS NULL OR "endDate" >= "nextRunDate") ORDER BY "nextRunDate"`,
      params
    ),
  ]);
  const check = (key, rows) => ({ key, count: rows.length, names: rows.slice(0, NAMES_SHOWN).map((row) => row.name) });
  return [
    { key: 'unposted', count: unposted.documents.length + unposted.stockMovements, names: unposted.documents.slice(0, NAMES_SHOWN).map((doc) => doc.label) },
    { ...check('statementLines', review), count: review.reduce((sum, row) => sum + row.count, 0) },
    check('unreconciled', unreconciled),
    check('belowZero', belowZero),
    check('drafts', drafts),
    check('expenses', expenses),
    check('payroll', payroll),
    check('recurring', recurring),
  ];
};

/** Entries for a closed month that arrived later, so they are in the open months. */
const getLate = async (tenantId, closedThrough) => {
  if (!closedThrough) return { count: 0, rows: [] };
  const rows = await select(
    `SELECT e.id, e."entryDate"::text AS date, e.metadata->>'documentDate' AS "documentDate", e.reference, e.description,
       (SELECT SUM(l.debit) FROM journal_entry_lines l WHERE l."journalEntryId" = e.id) AS amount, COUNT(*) OVER ()::int AS total
     FROM journal_entries e
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e."entryDate" > :closedThrough AND e.metadata->>'documentDate' IS NOT NULL
     ORDER BY e."createdAt" DESC LIMIT :limit`,
    { tenantId, closedThrough, limit: LATE_SHOWN }
  );
  return { count: rows[0]?.total || 0, rows: rows.map(({ total, ...row }) => ({ ...row, amount: round2(row.amount) })) };
};

const getClosing = async (tenantId, { month: asked } = {}) => {
  const [setting, [{ first }]] = await Promise.all([
    Setting.findOne({ where: { tenantId, key: CLOSING_SETTING_KEY } }),
    select(`SELECT to_char(MIN("entryDate"), 'YYYY-MM') AS first FROM journal_entries WHERE "tenantId" = :tenantId AND status = 'posted'`, { tenantId }),
  ]);
  const closedThrough = setting?.value?.closedThrough || null;
  const closedMonth = closedThrough?.slice(0, 7) || null;
  const last = lastCompleteMonth();
  const firstOpen = closedThrough ? firstOpenDay(closedThrough).slice(0, 7) : first || last;
  const canClose = monthsBetween(firstOpen, last);
  let month = null;
  if (asked) {
    month = readMonth(asked);
    if (!canClose.includes(month)) throw inputError(`${monthName(month)} is already closed, or has not ended yet`);
  } else if (canClose.length) {
    // Carry on from the last closed month; the first time, start with the latest.
    month = closedThrough ? firstOpen : canClose[0];
  }

  const [checks, figures, late] = await Promise.all([
    month ? getChecks(tenantId, monthEnd(month)) : [],
    month ? getFigures(tenantId, month) : null,
    getLate(tenantId, closedThrough),
  ]);
  return {
    closedThrough,
    canClose,
    canReopen: closedMonth ? monthsBetween(first && first < closedMonth ? first : closedMonth, closedMonth) : [],
    month,
    checks,
    figures,
    late,
    history: [...(setting?.value?.history || [])].reverse(),
  };
};

/** Change the closed date, with nothing being posted meanwhile. `next` is given the current date. */
const setClosedThrough = async (tenantId, next, { userId }) => {
  const user = userId ? await User.findByPk(userId, { attributes: ['name'] }) : null;
  await Setting.findOrCreate({
    where: { tenantId, key: CLOSING_SETTING_KEY },
    defaults: { tenantId, key: CLOSING_SETTING_KEY, value: {}, description: 'The date the books are closed up to, and who closed or reopened them.' },
  });
  await bookkeepingService.withTenantLock(tenantId, async (transaction) => {
    const setting = await Setting.findOne({ where: { tenantId, key: CLOSING_SETTING_KEY }, transaction, lock: transaction.LOCK.UPDATE });
    const { closedThrough, ...event } = next(setting.value?.closedThrough || null);
    const history = [...(setting.value?.history || []), { ...event, at: new Date().toISOString(), userId, name: user?.name || null }];
    await setting.update({ value: { closedThrough, history: history.slice(-HISTORY_LIMIT) } }, { transaction });
    auditTrail.record({
      tenantId,
      action: event.action,
      entityType: 'month',
      label: event.month ? monthName(event.month) : 'All months',
      note: event.reason || null,
      transaction,
    });
  });
};

/** Close a month and everything before it. */
const closeMonth = async (tenantId, input, { userId = null } = {}) => {
  const month = readMonth(input.month);
  if (month > lastCompleteMonth()) throw inputError(`${monthName(month)} has not ended yet`);
  const through = monthEnd(month);
  const isOpen = (closedThrough) => {
    if (closedThrough && through <= closedThrough) throw inputError(`${monthName(month)} is already closed`);
  };
  isOpen(await getClosedThrough(tenantId));

  // Anything still missing belongs in this month, so it goes in first.
  await fixedAssetService.postDepreciation(tenantId, { userId });
  const { failed } = await bookkeepingCheckService.postMissing(tenantId, { userId });
  await setClosedThrough(tenantId, (closedThrough) => {
    isOpen(closedThrough);
    return { closedThrough: through, action: 'closed', month };
  }, { userId });
  return { closedThrough: through, notPosted: failed.length };
};

/** Reopen a month and everything after it, or every month when `month` is null. */
const reopenMonth = async (tenantId, input, { userId = null } = {}) => {
  const month = input.month === null ? null : readMonth(input.month);
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (!reason) throw inputError('Say why you are reopening it');
  const through = month ? dayjs(`${month}-01`).subtract(1, 'day').format(DAY) : null;
  await setClosedThrough(tenantId, (closedThrough) => {
    if (!closedThrough || (through && through >= closedThrough)) throw inputError(month ? `${monthName(month)} is not closed` : 'No month is closed');
    return { closedThrough: through, action: 'reopened', month, reason };
  }, { userId });
  return { closedThrough: through };
};

module.exports = { getClosing, closeMonth, reopenMonth };
