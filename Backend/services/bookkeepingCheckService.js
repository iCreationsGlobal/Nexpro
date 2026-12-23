/**
 * Checks on the books: what is missing, whether the ledger agrees with the rest of the app, opening
 * balances, and a preview of what correcting older entries would change.
 */
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { Account, Setting, Expense, Invoice, Sale } = require('../models');
const bookkeepingService = require('./bookkeepingService');

const { dateKey, getSyncFrom, resolveAccounts, loadPosted, netByAccount, linesFromNet, postPlans, withTenantLock } = bookkeepingService;
const LIMIT = 200;
const round2 = (value) => Math.round((parseFloat(value) || 0) * 100) / 100;
const select = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
const inputError = (message) => Object.assign(new Error(message), { statusCode: 400 });

/** Newer documents that should be in the books and have no journal, oldest first. */
const findUnposted = async (tenantId, { settledBefore = new Date(Date.now() - 60 * 1000) } = {}) => {
  const from = await getSyncFrom(tenantId);
  const params = { tenantId, from, settledBefore, limit: LIMIT };
  const none = (sources, id) =>
    `NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j."tenantId" = :tenantId AND j.source IN (${sources.map((s) => `'${s}'`).join(',')}) AND j."sourceId" = ${id})`;
  const [sales, invoices, returns, expenses, dealerPayments, bills, stock] = await Promise.all([
    select(
      `SELECT s.id, s."saleNumber" AS label, s.total AS amount, s."createdAt" AS date FROM sales s
       WHERE s."tenantId" = :tenantId AND s."createdAt" >= :from AND s."updatedAt" < :settledBefore AND s.total > 0
         AND s."deletedAt" IS NULL AND s.status IN ('completed', 'partially_paid')
         AND ${none(['sale_revenue'], 's.id')}
         AND NOT EXISTS (SELECT 1 FROM invoices i JOIN journal_entries j ON j."sourceId" = i.id AND j.source = 'invoice_revenue' AND j."tenantId" = :tenantId
                         WHERE i."tenantId" = :tenantId AND (i."saleId" = s.id OR i.id = s."invoiceId"))
       ORDER BY s."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT i.id, i."invoiceNumber" AS label, i."totalAmount" AS amount, i."createdAt" AS date FROM invoices i
       LEFT JOIN sales s ON s.id = i."saleId" AND s."tenantId" = :tenantId
       WHERE i."tenantId" = :tenantId AND i."createdAt" >= :from AND i."updatedAt" < :settledBefore AND i."totalAmount" > 0
         AND i.status <> 'cancelled' AND i.metadata->>'preBookingId' IS NULL
         AND (s.id IS NULL OR (s."deletedAt" IS NULL AND s.status NOT IN ('cancelled', 'refunded')))
         AND ${none(['invoice_revenue'], 'i.id')} AND (s.id IS NULL OR ${none(['sale_revenue'], 's.id')})
       ORDER BY i."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT r.id, r."returnNumber" AS label, r."refundAmount" AS amount, r."createdAt" AS date, r."originalSaleId" AS "saleId" FROM sale_returns r
       JOIN sales s ON s.id = r."originalSaleId"
       WHERE r."tenantId" = :tenantId AND r."createdAt" >= :from AND r."updatedAt" < :settledBefore AND r.status = 'completed'
         AND (r."refundAmount" > 0 OR r."collectAmount" > 0) AND s."deletedAt" IS NULL AND s.status <> 'cancelled'
         AND ${none(['sale_return'], 'r.id')}
       ORDER BY r."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT e.id, e."expenseNumber" AS label, e.amount, e."createdAt" AS date FROM expenses e
       WHERE e."tenantId" = :tenantId AND e."createdAt" >= :from AND e."updatedAt" < :settledBefore AND e.amount > 0
         AND e."approvalStatus" = 'approved' AND e."isArchived" IS NOT TRUE AND ${none(['expense_approval'], 'e.id')}
         AND NOT EXISTS (SELECT 1 FROM supplier_bill_lines bl WHERE bl."expenseId" = e.id)
       ORDER BY e."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT d.id, COALESCE(d.description, 'Dealer payment') AS label, d.amount, d."createdAt" AS date FROM dealer_ledger_entries d
       WHERE d."tenantId" = :tenantId AND d."createdAt" >= :from AND d."updatedAt" < :settledBefore AND d."entryType" = 'payment'
         AND d.amount > 0 AND ${none(['dealer_payment'], 'd.id')}
       ORDER BY d."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT b.id, b."billNumber" AS label, b.total AS amount, b."createdAt" AS date FROM supplier_bills b
       WHERE b."tenantId" = :tenantId AND b."updatedAt" < :settledBefore AND b.status <> 'void'
         AND (${none(['supplier_bill'], 'b.id')}
              OR EXISTS (SELECT 1 FROM supplier_payments p WHERE p."billId" = b.id AND p.status = 'completed' AND ${none(['supplier_payment'], 'p.id')}))
       ORDER BY b."createdAt" LIMIT :limit`,
      params
    ),
    select(
      `SELECT COUNT(*)::int AS count FROM product_stock_movements m
       WHERE m."tenantId" = :tenantId AND m."createdAt" >= :from AND m."createdAt" < :settledBefore
         AND m.type IN ('receive','opening','import','adjustment','count_adjustment','damage') AND m.metadata->>'books' IS NULL`,
      params
    ),
  ]);
  const tag = (type) => (row) => ({ ...row, type, amount: round2(row.amount) });
  return {
    documents: [
      ...sales.map(tag('sale')),
      ...invoices.map(tag('invoice')),
      ...returns.map(tag('return')),
      ...expenses.map(tag('expense')),
      ...dealerPayments.map(tag('dealer_payment')),
      ...bills.map(tag('bill')),
    ],
    stockMovements: stock[0]?.count || 0,
  };
};

const syncDocument = (tenantId, doc, options) => {
  if (doc.type === 'sale') return bookkeepingService.syncSale(tenantId, { saleId: doc.id }, options);
  if (doc.type === 'invoice') return bookkeepingService.syncSale(tenantId, { invoiceId: doc.id }, options);
  if (doc.type === 'return') return bookkeepingService.syncSale(tenantId, { saleId: doc.saleId }, options);
  if (doc.type === 'expense') return bookkeepingService.syncExpense(tenantId, doc.id, options);
  if (doc.type === 'bill') return bookkeepingService.syncBill(tenantId, doc.id, options);
  return bookkeepingService.syncDealerEntry(tenantId, doc.id, options);
};

/** Post everything missing. A document that fails is reported and doesn't stop the rest. */
const postMissing = async (tenantId, { userId = null } = {}) => {
  const { documents, stockMovements } = await findUnposted(tenantId, { settledBefore: new Date() });
  const failed = [];
  let posted = 0;
  for (const doc of documents) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await syncDocument(tenantId, doc, { userId });
      if (result.posted.length) posted += 1;
    } catch (error) {
      failed.push({ type: doc.type, id: doc.id, label: doc.label, reason: error.message });
    }
  }
  if (stockMovements) {
    try {
      const stock = await bookkeepingService.syncStock(tenantId, { userId });
      posted += stock.posted.length;
    } catch (error) {
      failed.push({ type: 'stock', id: null, label: 'Stock changes', reason: error.message });
    }
  }
  return { posted, failed };
};

/** Re-check documents changed since a time: catches bulk updates, which don't trigger model hooks. */
const resyncChanged = async (tenantId, since) => {
  const from = await getSyncFrom(tenantId);
  const params = { tenantId, from, since };
  const rows = await select(
    `SELECT 'sale' AS type, id FROM sales WHERE "tenantId" = :tenantId AND "createdAt" >= :from AND "updatedAt" >= :since
     UNION ALL SELECT 'invoice', id FROM invoices WHERE "tenantId" = :tenantId AND "createdAt" >= :from AND "updatedAt" >= :since AND "saleId" IS NULL
     UNION ALL SELECT 'expense', id FROM expenses WHERE "tenantId" = :tenantId AND "createdAt" >= :from AND "updatedAt" >= :since
     UNION ALL SELECT 'bill', id FROM supplier_bills WHERE "tenantId" = :tenantId AND "updatedAt" >= :since`,
    params
  );
  for (const row of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await syncDocument(tenantId, row, {});
    } catch (error) {
      console.error(`[Bookkeeping] ${row.type} ${row.id} was not posted:`, error?.message || error);
    }
  }
  return rows.length;
};

const getActuals = async (tenantId, syncFrom) => {
  const [stock, owed, owing] = await Promise.all([
    select(
      `SELECT COALESCE(SUM(value), 0) AS value FROM (
         SELECT p."quantityOnHand" * COALESCE(p."costPrice", 0) AS value FROM products p
          WHERE p."tenantId" = :tenantId AND p."trackStock" IS NOT FALSE AND p."hasVariants" IS NOT TRUE
         UNION ALL
         SELECT v."quantityOnHand" * COALESCE(NULLIF(v."costPrice", 0), p."costPrice", 0) FROM product_variants v JOIN products p ON p.id = v."productId"
          WHERE p."tenantId" = :tenantId AND p."trackStock" IS NOT FALSE AND v."trackStock" IS NOT FALSE AND p."hasVariants" IS TRUE
       ) stock`,
      { tenantId }
    ),
    select(
      `SELECT (SELECT COALESCE(SUM(balance), 0) FROM invoices WHERE "tenantId" = :tenantId AND status <> 'cancelled' AND metadata->>'preBookingId' IS NULL)
            + (SELECT COALESCE(SUM(balance), 0) FROM dealers WHERE "tenantId" = :tenantId) AS value`,
      { tenantId }
    ),
    // Older unpaid expenses were not posted as money owed.
    select(
      `SELECT (SELECT COALESCE(SUM(total - "amountPaid"), 0) FROM supplier_bills WHERE "tenantId" = :tenantId AND status <> 'void')
            + (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e WHERE e."tenantId" = :tenantId AND e."createdAt" >= :syncFrom
                AND e."approvalStatus" = 'approved' AND e.status <> 'paid' AND e."isArchived" IS NOT TRUE
                AND NOT EXISTS (SELECT 1 FROM supplier_bill_lines bl WHERE bl."expenseId" = e.id)) AS value`,
      { tenantId, syncFrom }
    ),
  ]);
  return { inventory: round2(stock[0]?.value), receivable: round2(owed[0]?.value), payable: round2(owing[0]?.value) };
};

const getLedgerTotals = async (tenantId) => {
  const rows = await select(
    `SELECT l."accountId", SUM(l.debit) AS debit, SUM(l.credit) AS credit FROM journal_entry_lines l
     JOIN journal_entries j ON j.id = l."journalEntryId"
     WHERE j."tenantId" = :tenantId AND j.status = 'posted' GROUP BY l."accountId"`,
    { tenantId }
  );
  return {
    byAccount: new Map(rows.map((r) => [r.accountId, round2(r.debit - r.credit)])),
    debit: round2(rows.reduce((sum, r) => sum + Number(r.debit), 0)),
    credit: round2(rows.reduce((sum, r) => sum + Number(r.credit), 0)),
  };
};

const getBooksCheck = async (tenantId) => {
  const syncFrom = await getSyncFrom(tenantId);
  const [unposted, ledger, actuals, { roles }, noCost] = await Promise.all([
    findUnposted(tenantId),
    getLedgerTotals(tenantId),
    getActuals(tenantId, syncFrom),
    resolveAccounts(tenantId, { create: false }),
    select(
      `SELECT COUNT(DISTINCT m."productId")::int AS count FROM product_stock_movements m
       WHERE m."tenantId" = :tenantId AND m.metadata->>'books' = 'no_cost'`,
      { tenantId }
    ),
  ]);
  const inLedger = (role) => ledger.byAccount.get(roles[role].id) || 0;
  const compare = (role, actual) => ({
    ledger: round2(inLedger(role)),
    actual,
    difference: round2(actual - inLedger(role)),
  });
  return {
    syncFrom,
    unposted: unposted.documents,
    unpostedStockMovements: unposted.stockMovements,
    productsWithoutCost: noCost[0]?.count || 0,
    ledger: { debit: ledger.debit, credit: ledger.credit, balanced: Math.abs(ledger.debit - ledger.credit) < 0.01 },
    inventory: compare('inventory', actuals.inventory),
    receivable: compare('accountsReceivable', actuals.receivable),
    payable: {
      ledger: round2(-inLedger('accountsPayable')),
      actual: actuals.payable,
      difference: round2(actuals.payable + inLedger('accountsPayable')),
    },
    stockNotBilled: round2(-inLedger('stockClearing')),
  };
};

// ---------------------------------------------------------------------------------------------
// Opening balances
// ---------------------------------------------------------------------------------------------

const OPENING_SOURCE = 'opening_balance';
const BALANCE_TYPES = ['asset', 'liability', 'equity'];

const getOpeningBalances = async (tenantId) => {
  await resolveAccounts(tenantId);
  const [accounts, journals, setting] = await Promise.all([
    Account.findAll({ where: { tenantId, type: BALANCE_TYPES, isActive: true }, order: [['code', 'ASC']] }),
    loadPosted(tenantId, [{ source: OPENING_SOURCE, sourceId: tenantId }]),
    Setting.findOne({ where: { tenantId, key: bookkeepingService.SETTING_KEY } }),
  ]);
  const { roles } = await resolveAccounts(tenantId);
  const net = netByAccount(journals);
  return {
    date: setting?.value?.openingDate || null,
    accounts: accounts
      // A bank account added in Banking has its opening balance there.
      .filter((a) => a.id !== roles.openingEquity.id && !a.metadata?.hasOwnOpening)
      .map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        amount: round2((net.get(a.id) || 0) * (a.type === 'asset' ? 1 : -1)),
      })),
  };
};

/**
 * Save opening balances. Amounts are in each account's normal direction: what you have for assets, what
 * you owe for liabilities. The other side goes to Opening Balance Equity. Saving again replaces them.
 */
const saveOpeningBalances = async (tenantId, { date, balances }, { userId = null } = {}) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || Number.isNaN(new Date(date).getTime())) throw inputError('Choose the date of these balances');
  if (!Array.isArray(balances)) throw inputError('Enter at least one balance');
  const { roles, accounts } = await resolveAccounts(tenantId);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const wanted = new Map();
  balances.forEach(({ accountId, amount }) => {
    const account = byId.get(accountId);
    const value = Number(amount);
    if (!account || !BALANCE_TYPES.includes(account.type) || account.id === roles.openingEquity.id) {
      throw inputError('Opening balances can only be set on asset, liability and equity accounts');
    }
    if (wanted.has(account.id)) throw inputError(`${account.name} is listed twice`);
    if (!Number.isFinite(value)) throw inputError(`Enter a number for ${account.name}`);
    wanted.set(account.id, round2(value) * (account.type === 'asset' ? 1 : -1));
  });
  wanted.set(roles.openingEquity.id, -[...wanted.values()].reduce((sum, v) => sum + v, 0));

  await withTenantLock(tenantId, async (transaction) => {
    const existing = await loadPosted(tenantId, [{ source: OPENING_SOURCE, sourceId: tenantId }], transaction);
    const setting = await Setting.findOne({ where: { tenantId, key: bookkeepingService.SETTING_KEY }, transaction });
    const target = { source: OPENING_SOURCE, sourceId: tenantId, reference: 'OPENING' };
    const undo = linesFromNet([...netByAccount(existing)].map(([id, v]) => [id, -v]), 'Replaced opening balances');
    const lines = linesFromNet([...wanted], 'Opening balances');
    await postPlans(tenantId, [
      ...(undo.length ? [{ ...target, description: 'Replaced opening balances', entryDate: setting?.value?.openingDate || date, lines: undo, metadata: { kind: 'reversal' } }] : []),
      ...(lines.length ? [{ ...target, description: 'Opening balances', entryDate: date, lines }] : []),
    ], { userId, transaction });
    if (setting) await setting.update({ value: { ...setting.value, openingDate: date } }, { transaction });
  });
  return getOpeningBalances(tenantId);
};

// ---------------------------------------------------------------------------------------------
// Preview of correcting older entries
// ---------------------------------------------------------------------------------------------

const PREVIEW_BATCH = 500;

const eachInBatches = async (Model, where, visit) => {
  const { Op } = require('sequelize');
  let last = null;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await Model.findAll({
      attributes: ['id'],
      where: { ...where, ...(last ? { id: { [Op.gt]: last } } : {}) },
      order: [['id', 'ASC']],
      limit: PREVIEW_BATCH,
      raw: true,
    });
    for (let i = 0; i < rows.length; i += 5) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(rows.slice(i, i + 5).map((row) => visit(row.id)));
    }
    if (rows.length < PREVIEW_BATCH) return;
    last = rows[rows.length - 1].id;
  }
};

/** What a full correction of older sales, invoices and expenses would change. Posts nothing. */
const previewPastCorrections = async (tenantId) => {
  const { Op } = require('sequelize');
  const syncFrom = await getSyncFrom(tenantId);
  const { accounts, roles } = await resolveAccounts(tenantId, { create: false });
  const known = new Map([...accounts, ...Object.values(roles)].map((a) => [a.id, a]));
  const totals = new Map();
  const summary = { sales: 0, invoices: 0, expenses: 0 };
  const examples = [];

  const count = (kind, plans) => {
    if (!plans.length) return;
    summary[kind] += 1;
    if (examples.length < 20) examples.push({ type: kind, label: plans[0].reference, description: plans[0].description });
    plans.forEach((plan) => plan.lines.forEach((line) => {
      totals.set(line.accountId, (totals.get(line.accountId) || 0) + line.debit - line.credit);
    }));
  };
  const options = { dryRun: true, correctPast: true };
  const past = { tenantId, createdAt: { [Op.lt]: syncFrom } };
  await eachInBatches(Sale, past, async (id) => count('sales', (await bookkeepingService.syncSale(tenantId, { saleId: id }, options)).plans));
  await eachInBatches(Invoice, { ...past, saleId: null }, async (id) => {
    // An invoice can also be linked only from the sale's side, and was counted with it then.
    if (await Sale.count({ where: { tenantId, invoiceId: id } })) return;
    count('invoices', (await bookkeepingService.syncSale(tenantId, { invoiceId: id }, options)).plans);
  });
  await eachInBatches(Expense, past, async (id) => count('expenses', (await bookkeepingService.syncExpense(tenantId, id, options)).plans));

  const changes = [...totals]
    .map(([accountId, net]) => {
      const account = known.get(accountId);
      const type = account?.type || (accountId.startsWith('new:expense:') ? 'expense' : 'other');
      const name = account?.name || accountId.replace('new:expense:', '');
      const sign = ['asset', 'expense', 'cogs'].includes(type) ? 1 : -1;
      return { name, type, change: round2(net * sign) };
    })
    .filter((row) => Math.abs(row.change) >= 0.01)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const effect = (type) => (['income', 'revenue'].includes(type) ? 1 : ['expense', 'cogs'].includes(type) ? -1 : 0);
  return {
    before: dateKey(syncFrom),
    documents: summary,
    profitChange: round2(changes.reduce((sum, row) => sum + row.change * effect(row.type), 0)),
    changes,
    examples,
  };
};

module.exports = {
  findUnposted,
  postMissing,
  resyncChanged,
  getBooksCheck,
  getOpeningBalances,
  saveOpeningBalances,
  previewPastCorrections,
};
