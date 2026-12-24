/**
 * Budgets: what the business plans to earn and spend each month, next to what the books say happened.
 * Amounts are positive in the account's normal direction: money earned for income, money spent for costs.
 */
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { Account, BudgetLine } = require('../models');
const { resolveAccounts } = require('./bookkeepingService');
const auditTrail = require('./auditTrailService');

const MONTHS = 12;
const MAX_LINES = 500;
const MAX_AMOUNT = 99999999.99;
const NAMES_KEPT = 30;

const inputError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const round2 = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};
const total = (amounts) => round2((amounts || []).reduce((sum, amount) => sum + Number(amount || 0), 0));
const noAmounts = () => Array(MONTHS).fill(0);
/** 'income', 'cogs' or 'expense', or null for an account that is not part of profit. */
const groupOf = (account) => {
  const type = String(account.type || '').toLowerCase();
  if (['income', 'revenue'].includes(type)) return 'income';
  if (type === 'cogs') return 'cogs';
  return ['expense', 'other'].includes(type) ? 'expense' : null;
};

/** Returns and gains or losses on assets are not planned, and can go below zero. They still show as actual figures. */
const NOT_PLANNED = ['salesReturns', 'assetDisposal'];
const canPlan = (account) => !!groupOf(account) && !NOT_PLANNED.includes(account.metadata?.systemRole);

const readYear = (value) => {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > new Date().getFullYear() + 5) throw inputError('Choose a year');
  return year;
};

/** Every income and cost account with its budget, what happened, and what happened the year before. */
const getBudget = async (tenantId, { year: asked } = {}) => {
  const year = readYear(asked ?? new Date().getFullYear());
  await resolveAccounts(tenantId);
  const [accounts, lines, sums] = await Promise.all([
    Account.findAll({ where: { tenantId }, order: [['code', 'ASC']], raw: true }),
    BudgetLine.findAll({ where: { tenantId, year }, raw: true }),
    sequelize.query(
      `SELECT l."accountId", EXTRACT(YEAR FROM e."entryDate")::int AS year, EXTRACT(MONTH FROM e."entryDate")::int AS month, SUM(l.debit - l.credit) AS net
       FROM journal_entry_lines l JOIN journal_entries e ON e.id = l."journalEntryId" AND e."tenantId" = :tenantId AND e.status = 'posted'
       WHERE l."tenantId" = :tenantId AND e."entryDate" BETWEEN :from AND :to GROUP BY 1, 2, 3`,
      { replacements: { tenantId, from: `${year - 1}-01-01`, to: `${year}-12-31` }, type: QueryTypes.SELECT }
    ),
  ]);
  const budgets = new Map(lines.map((line) => [line.accountId, line.amounts.map(round2)]));
  const rows = accounts.flatMap((account) => {
    const group = groupOf(account);
    if (!group) return [];
    const happened = (which) => {
      const amounts = noAmounts();
      sums.forEach((row) => {
        if (row.accountId === account.id && row.year === which) amounts[row.month - 1] = round2(row.net * (group === 'income' ? -1 : 1));
      });
      return amounts;
    };
    const row = { id: account.id, code: account.code, name: account.name, group, canPlan: canPlan(account), budget: budgets.get(account.id) || noAmounts(), actual: happened(year), lastYear: happened(year - 1) };
    const isUsed = [row.budget, row.actual, row.lastYear].some((amounts) => amounts.some((amount) => amount !== 0));
    return account.isActive === false && !isUsed ? [] : [row];
  });
  return { year, hasBudget: lines.length > 0, accounts: rows };
};

/**
 * Save the accounts sent, and leave the others as they are. An account with nothing in any month is removed.
 * @param {{ year: number, lines: Array<{ accountId: string, amounts: number[] }> }} input
 */
const saveBudget = async (tenantId, input) => {
  const year = readYear(input.year);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > MAX_LINES) throw inputError('Enter at least one amount');
  const accounts = new Map((await Account.findAll({ where: { tenantId }, raw: true })).map((account) => [account.id, account]));
  const wanted = new Map();
  input.lines.forEach((line) => {
    const account = accounts.get(line?.accountId);
    if (!account || !canPlan(account)) throw inputError(account && groupOf(account) ? `${account.name} cannot have a budget` : 'Budgets can only be set on income and cost accounts');
    if (wanted.has(account.id)) throw inputError(`${account.name} is listed twice`);
    const isValid = Array.isArray(line.amounts) && line.amounts.length === MONTHS
      && line.amounts.every((amount) => amount !== null && Number.isFinite(Number(amount)) && Number(amount) >= 0 && Number(amount) <= MAX_AMOUNT);
    if (!isValid) throw inputError(`Enter ${account.name} as numbers, zero or more, for each month`);
    wanted.set(account.id, line.amounts.map(round2));
  });

  await sequelize.transaction(async (transaction) => {
    // Two people saving the same year take turns.
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('budget'), hashtext(:tenantId))", { replacements: { tenantId }, type: QueryTypes.SELECT, transaction });
    const existing = new Map((await BudgetLine.findAll({ where: { tenantId, year, accountId: [...wanted.keys()] }, transaction })).map((line) => [line.accountId, line]));
    const changes = {};
    for (const [accountId, amounts] of wanted) {
      const line = existing.get(accountId);
      if (JSON.stringify((line?.amounts || noAmounts()).map(round2)) === JSON.stringify(amounts)) continue;
      const { name } = accounts.get(accountId);
      changes[name] = { from: total(line?.amounts), to: total(amounts) };
      const isEmpty = amounts.every((amount) => amount === 0);
      /* eslint-disable no-await-in-loop */
      if (line && isEmpty) await line.destroy({ transaction });
      else if (line) await line.update({ amounts }, { transaction });
      else await BudgetLine.create({ tenantId, year, accountId, amounts }, { transaction });
      /* eslint-enable no-await-in-loop */
    }
    const names = Object.keys(changes);
    if (!names.length) return;
    auditTrail.record({
      tenantId,
      action: 'changed',
      entityType: 'budget',
      label: `Budget for ${year}`,
      changes: Object.fromEntries(names.slice(0, NAMES_KEPT).map((name) => [name, changes[name]])),
      transaction,
    });
  });
  return getBudget(tenantId, { year });
};

module.exports = { getBudget, saveBudget };
