const { Op, fn, col } = require('sequelize');
const { AccountBalance, Account, JournalEntry, JournalEntryLine } = require('../models');
const { applyTenantFilter } = require('../utils/tenantUtils');
const { getAccountCodes } = require('../config/accountingAccountCodes');
const { parseReportDateRange } = require('../utils/reportDateFilter');

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;
const roundPercent = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** YYYY-MM-DD in local time; date-only strings are kept as they are. */
const dayKey = (value) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const typeOf = (account) => String(account?.type || '').toLowerCase();
const isIncome = (type) => type === 'income' || type === 'revenue';

/**
 * Posted debits and credits per account for exact dates (not whole months).
 * @param {string} tenantId
 * @param {{ from?: string|Date, to?: string|Date, before?: string|Date }} range both ends included; `before` is not
 * @returns {Promise<Array<{ accountId: string, debit: number, credit: number, account: object }>>}
 */
async function sumByAccount(tenantId, { from, to, before, accountId } = {}) {
  const entryDate = {};
  if (from) entryDate[Op.gte] = dayKey(from);
  if (to) entryDate[Op.lte] = dayKey(to);
  if (before) entryDate[Op.lt] = dayKey(before);
  const rows = await JournalEntryLine.findAll({
    attributes: [
      'accountId',
      [fn('SUM', col('JournalEntryLine.debit')), 'debit'],
      [fn('SUM', col('JournalEntryLine.credit')), 'credit']
    ],
    where: applyTenantFilter(tenantId, accountId ? { accountId } : {}),
    include: [
      {
        model: JournalEntry,
        as: 'journalEntry',
        attributes: [],
        required: true,
        where: {
          ...applyTenantFilter(tenantId, {}),
          status: 'posted',
          ...(from || to || before ? { entryDate } : {})
        }
      },
      {
        model: Account,
        as: 'account',
        attributes: ['id', 'code', 'name', 'type', 'category'],
        required: true
      }
    ],
    group: ['JournalEntryLine.accountId', 'account.id'],
    raw: true,
    nest: true
  });
  return rows.map((row) => ({ ...row, debit: parseFloat(row.debit || 0), credit: parseFloat(row.credit || 0) }));
}

/**
 * Check if tenant has any posted accounting data (account balances).
 */
async function hasAccountingData(tenantId) {
  const count = await AccountBalance.count({
    where: applyTenantFilter(tenantId, {})
  });
  return count > 0;
}

/**
 * Get income & expenditure report from accounting (AccountBalance by account type).
 * Same response shape as reportController.getIncomeExpenditureReport.
 */
async function getIncomeExpenditureFromAccounting(tenantId, startDate, endDate) {
  const data = await getProfitLossComplianceFromAccounting(tenantId, startDate, endDate);
  return {
    income: { total: data.revenue, label: 'Income (from accounting)' },
    expenditure: { total: data.expenses, byCategory: data.expensesByCategory },
    surplusDeficit: data.netProfit
  };
}

/**
 * Get profit & loss compliance report from accounting.
 * Same response shape as reportController.getProfitLossComplianceReport.
 */
async function getProfitLossComplianceFromAccounting(tenantId, startDate, endDate) {
  const balances = await sumByAccount(tenantId, { from: startDate, to: endDate });

  let revenue = 0;
  let cogs = 0;
  let operatingExpenses = 0;
  const expensesByCategory = {};

  for (const row of balances) {
    const type = typeOf(row.account);
    // Each expense category has its own account, so costs are listed by account name.
    const category = row.account?.name || row.account?.category || 'Uncategorized';
    const { debit, credit } = row;

    if (isIncome(type)) {
      revenue += credit - debit;
    } else if (type === 'cogs') {
      const amount = debit - credit;
      cogs += amount;
      expensesByCategory[category] = (expensesByCategory[category] || 0) + amount;
    } else if (type === 'expense') {
      const amount = debit - credit;
      operatingExpenses += amount;
      expensesByCategory[category] = (expensesByCategory[category] || 0) + amount;
    }
  }

  const expenses = cogs + operatingExpenses;
  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - operatingExpenses;
  const grossProfitMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
  const netProfitMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0;
  const byCategory = Object.entries(expensesByCategory).map(([category, amount]) => ({
    category,
    amount: roundMoney(amount),
    count: 0
  })).sort((a, b) => b.amount - a.amount);

  return {
    revenue: roundMoney(revenue),
    expenses: roundMoney(expenses),
    cogs: roundMoney(cogs),
    operatingExpenses: roundMoney(operatingExpenses),
    grossProfit: roundMoney(grossProfit),
    netProfit: roundMoney(netProfit),
    grossProfitMargin: roundPercent(grossProfitMargin),
    netProfitMargin: roundPercent(netProfitMargin),
    profitMargin: roundPercent(netProfitMargin),
    expensesByCategory: byCategory
  };
}

/**
 * Get financial position (balance sheet) from accounting as at a given date.
 * Profit earned to date is part of equity, so assets equal liabilities plus equity.
 * Same response shape as reportController.getFinancialPositionReport, plus each account's balance.
 */
async function getFinancialPositionFromAccounting(tenantId, asAtDate) {
  const [balances, codes] = await Promise.all([
    sumByAccount(tenantId, { to: asAtDate }),
    getAccountCodes(tenantId)
  ]);

  const sections = { asset: [], liability: [], equity: [] };
  const totals = { asset: 0, liability: 0, equity: 0 };
  let earnings = 0;
  let receivables = 0;
  let inventory = 0;

  for (const row of balances) {
    const type = typeOf(row.account);
    const net = row.debit - row.credit;
    if (!sections[type]) {
      // Income, costs and anything unclassified make up profit to date.
      earnings -= net;
      continue;
    }
    const amount = type === 'asset' ? net : -net;
    totals[type] += amount;
    if (row.account.code === codes.accountsReceivable) receivables += net;
    if (row.account.code === codes.inventory) inventory += net;
    if (roundMoney(amount) !== 0) {
      sections[type].push({ code: row.account.code, name: row.account.name, amount: roundMoney(amount) });
    }
  }
  Object.values(sections).forEach((list) => list.sort((a, b) => String(a.code).localeCompare(String(b.code))));

  return {
    asAtDate: dayKey(asAtDate),
    assets: {
      debtors: roundMoney(receivables),
      receivables: roundMoney(receivables),
      inventory: roundMoney(inventory),
      accounts: sections.asset,
      total: roundMoney(totals.asset)
    },
    liabilities: {
      accounts: sections.liability,
      total: roundMoney(totals.liability)
    },
    equity: {
      accounts: sections.equity,
      retainedEarnings: roundMoney(earnings),
      total: roundMoney(totals.equity + earnings)
    },
    totalAssets: roundMoney(totals.asset),
    totalLiabilitiesAndEquity: roundMoney(totals.liability + totals.equity + earnings)
  };
}

const emptyCashFlowShape = () => ({
  operating: {
    cashReceivedFromCustomers: 0,
    cashPaidToSuppliersAndExpenses: 0,
    netCashFromOperatingActivities: 0
  },
  investing: { netCashUsedInInvestingActivities: 0 },
  financing: { netCashFromFinancingActivities: 0 },
  netChangeInCash: 0
});

/**
 * Get cash flow (operating) from accounting for a date range.
 * Uses posted journal activity on cash/bank accounts (actual cash movement),
 * not income/expense P&L balances (which include non-cash items like COGS/inventory).
 * Same response shape as reportController.getCashFlowReport (operating section).
 */
async function getCashFlowFromAccounting(tenantId, startDate, endDate) {
  const dateRange = parseReportDateRange(startDate, endDate);
  if (!dateRange) {
    return emptyCashFlowShape();
  }

  const codes = await getAccountCodes(tenantId);
  const cashCodes = [...new Set([codes.cash, codes.undeposited].filter(Boolean))];
  const cashAccounts = await Account.findAll({
    where: applyTenantFilter(tenantId, {
      isActive: true,
      // Bank and mobile money accounts the business set up in Banking hold cash too.
      [Op.or]: [{ code: { [Op.in]: cashCodes } }, { metadata: { [Op.contains]: { isMoney: true } } }]
    }),
    attributes: ['id'],
    raw: true
  });

  if (cashAccounts.length === 0) {
    return emptyCashFlowShape();
  }

  const accountIds = cashAccounts.map((account) => account.id);
  const lines = await JournalEntryLine.findAll({
    attributes: ['debit', 'credit'],
    where: applyTenantFilter(tenantId, { accountId: { [Op.in]: accountIds } }),
    include: [
      {
        model: JournalEntry,
        as: 'journalEntry',
        attributes: [],
        required: true,
        where: {
          ...applyTenantFilter(tenantId, {}),
          status: 'posted',
          // Opening balances are money the business already had.
          source: { [Op.or]: [{ [Op.is]: null }, { [Op.ne]: 'opening_balance' }] },
          entryDate: { [Op.gte]: dayKey(startDate), [Op.lte]: dayKey(endDate) }
        }
      }
    ]
  });

  let operatingIn = 0;
  let operatingOut = 0;
  for (const line of lines) {
    operatingIn += parseFloat(line.debit || 0);
    operatingOut += parseFloat(line.credit || 0);
  }

  const netCash = operatingIn - operatingOut;

  return {
    operating: {
      cashReceivedFromCustomers: roundMoney(operatingIn),
      cashPaidToSuppliersAndExpenses: roundMoney(operatingOut),
      netCashFromOperatingActivities: roundMoney(netCash)
    },
    investing: { netCashUsedInInvestingActivities: 0 },
    financing: { netCashFromFinancingActivities: 0 },
    netChangeInCash: roundMoney(netCash)
  };
}

/**
 * Get profit & loss (simple) from accounting for Overview / report type dropdown.
 * Same shape as getProfitLossReport.
 */
async function getProfitLossFromAccounting(tenantId, startDate, endDate) {
  const data = await getProfitLossComplianceFromAccounting(tenantId, startDate, endDate);
  return {
    revenue: data.revenue,
    expenses: data.expenses,
    cogs: data.cogs,
    operatingExpenses: data.operatingExpenses,
    grossProfit: data.grossProfit,
    netProfit: data.netProfit,
    grossProfitMargin: data.grossProfitMargin,
    netProfitMargin: data.netProfitMargin,
    profitMargin: data.profitMargin
  };
}

/**
 * Get opening and closing stock value from accounting (Inventory account balance).
 * @param {string} tenantId - Tenant UUID
 * @param {string|Date} startDate - Period start
 * @param {string|Date} endDate - Period end
 * @returns {Promise<{ openingStockValue: number, closingStockValue: number }>}
 */
async function getOpeningClosingStockFromAccounting(tenantId, startDate, endDate) {
  const codes = await getAccountCodes(tenantId);
  const inventoryAccount = await Account.findOne({
    where: applyTenantFilter(tenantId, { code: codes.inventory }),
    attributes: ['id']
  });
  if (!inventoryAccount) return { openingStockValue: 0, closingStockValue: 0 };

  const net = (rows) => roundMoney(rows.reduce((sum, row) => sum + row.debit - row.credit, 0));
  const [opening, closing] = await Promise.all([
    sumByAccount(tenantId, { before: startDate, accountId: inventoryAccount.id }),
    sumByAccount(tenantId, { to: endDate, accountId: inventoryAccount.id })
  ]);
  return { openingStockValue: net(opening), closingStockValue: net(closing) };
}

module.exports = {
  sumByAccount,
  hasAccountingData,
  getIncomeExpenditureFromAccounting,
  getProfitLossComplianceFromAccounting,
  getFinancialPositionFromAccounting,
  getCashFlowFromAccounting,
  getProfitLossFromAccounting,
  getOpeningClosingStockFromAccounting
};
