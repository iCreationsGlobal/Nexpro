/**
 * Keeps the ledger in step with sales, invoices, returns, expenses, stock and dealer payments.
 *
 * Each sync works out what a document should have in the books, compares that with the journals already
 * posted for it, and posts only the difference. So it is safe to call any number of times, from any
 * path, and it also handles edits, payments and cancellations.
 *
 * A sale and its invoice are one transaction: they share one set of journals, so revenue counts once.
 *
 * Documents from before a workspace's start date (`syncFrom`) are left as they were posted, except for
 * new events on them, such as a payment or a cancellation. `previewPastCorrections` shows what a full
 * correction would change without posting anything.
 */
const { Op, QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const {
  Account,
  JournalEntry,
  JournalEntryLine,
  Sale,
  SaleItem,
  SaleReturn,
  SaleReturnItem,
  SaleReturnExchangeItem,
  Invoice,
  Payment,
  Expense,
  Product,
  ProductVariant,
  ProductStockMovement,
  DealerLedgerEntry,
  SupplierBill,
  SupplierBillLine,
  SupplierPayment,
  Vendor,
  Setting,
} = require('../models');
const accountingService = require('./accountingService');
const { getAccountCodes } = require('../config/accountingAccountCodes');
const { getClosedThrough, postingDate } = require('../utils/closedBooks');

const SETTING_KEY = 'bookkeeping';
const MONEY_SETTING_KEY = 'moneyAccounts';
const TOLERANCE = 0.005;
const START_GRACE_MS = 5 * 60 * 1000;
const STOCK_BATCH = 2000;

const SALE_SOURCES = ['sale_revenue', 'sale_cogs'];
const INVOICE_SOURCES = ['invoice_revenue', 'invoice_payment', 'invoice_revenue_reconcile', 'invoice_payment_adjustment'];
/** Expenses in these categories pay for stock, so they settle stock received instead of adding a cost. */
const STOCK_PURCHASE_CATEGORIES = new Set(['inventory', 'stock', 'stock purchase', 'stock purchases', 'inventory purchase', 'inventory purchases']);

const ROLE_ACCOUNTS = {
  cash: { name: 'Cash and Bank', type: 'asset', category: 'Current Assets' },
  undeposited: { name: 'Undeposited Funds', type: 'asset', category: 'Current Assets' },
  accountsReceivable: { name: 'Accounts Receivable', type: 'asset', category: 'Current Assets' },
  inventory: { name: 'Inventory', type: 'asset', category: 'Current Assets' },
  revenue: { name: 'Sales Revenue', type: 'income', category: 'Operating Income' },
  vatPayable: { name: 'VAT Payable', type: 'liability', category: 'Current Liabilities' },
  cogs: { name: 'Cost of Goods Sold', type: 'cogs', category: 'Cost of Sales' },
  accountsPayable: { name: 'Accounts Payable', type: 'liability', category: 'Current Liabilities' },
  stockClearing: { name: 'Stock Received, Not Yet Billed', type: 'liability', category: 'Current Liabilities' },
  openingEquity: { name: 'Opening Balance Equity', type: 'equity', category: 'Equity' },
  salesReturns: { name: 'Sales Returns', type: 'income', category: 'Operating Income' },
  stockAdjustments: { name: 'Stock Losses and Adjustments', type: 'cogs', category: 'Cost of Sales' },
};

const num = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (value) => Math.round((num(value) + Number.EPSILON * Math.sign(num(value))) * 100) / 100;
const isZero = (value) => Math.abs(num(value)) < TOLERANCE;

const dateKey = (value) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value ? new Date(value) : new Date();
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (n) => String(n).padStart(2, '0');
  return `${safe.getFullYear()}-${pad(safe.getMonth() + 1)}-${pad(safe.getDate())}`;
};

const depositRole = (paymentMethod) =>
  ['bank_transfer', 'wire', 'card', 'credit_card', 'cheque', 'check'].includes(String(paymentMethod || '').toLowerCase())
    ? 'undeposited'
    : 'cash';

/** The kinds of payment a business can send to an account of its own. */
const methodKey = (paymentMethod) => {
  const method = String(paymentMethod || '').toLowerCase();
  if (['card', 'credit_card'].includes(method)) return 'card';
  if (['cheque', 'check'].includes(method)) return 'cheque';
  if (['bank_transfer', 'wire'].includes(method)) return 'bank_transfer';
  return method === 'mobile_money' ? 'mobile_money' : 'cash';
};

/** Every account that holds money, and the account each kind of payment goes to. */
const loadMoney = async (tenantId, { roles, accounts }, { transaction } = {}) => {
  const setting = await Setting.findOne({ where: { tenantId, key: MONEY_SETTING_KEY }, transaction });
  const methods = setting?.value?.methods || {};
  const own = accounts.filter((account) => account.metadata?.isMoney);
  const usable = new Set([roles.cash.id, roles.undeposited.id, ...own.filter((account) => account.isActive !== false).map((account) => account.id)]);
  return {
    moneyIds: new Set([roles.cash.id, roles.undeposited.id, ...own.map((account) => account.id)]),
    methods,
    moneyFor: (paymentMethod) => {
      const chosen = methods[methodKey(paymentMethod)];
      return chosen && usable.has(chosen) ? chosen : roles[depositRole(paymentMethod)].id;
    },
  };
};

/** What a document has put into (or taken from) money accounts, and the account holding most of it. */
const postedMoneyOf = (posted, moneyIds) => {
  const amounts = [...posted].filter(([id, amount]) => moneyIds.has(id) && !isZero(amount));
  const largest = amounts.reduce((best, item) => (!best || Math.abs(item[1]) > Math.abs(best[1]) ? item : best), null);
  return { total: round2(amounts.reduce((sum, [, amount]) => sum + amount, 0)), accountId: largest?.[0] || null };
};

// ---------------------------------------------------------------------------------------------
// Start date
// ---------------------------------------------------------------------------------------------

const syncFromCache = new Map();

/** When full syncing began for this workspace. Set once, the first time anything is synced. */
const getSyncFrom = async (tenantId) => {
  if (syncFromCache.has(tenantId)) return syncFromCache.get(tenantId);
  const [setting] = await Setting.findOrCreate({
    where: { tenantId, key: SETTING_KEY },
    defaults: {
      tenantId,
      key: SETTING_KEY,
      value: { syncFrom: new Date(Date.now() - START_GRACE_MS).toISOString() },
      description: 'When automatic bookkeeping took over. Earlier entries are left as posted.',
    },
  });
  const syncFrom = new Date(setting.value?.syncFrom || setting.createdAt);
  syncFromCache.set(tenantId, syncFrom);
  return syncFrom;
};

// ---------------------------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------------------------

/**
 * The account to use for each role. Missing ones are created, or stand in as `new:<role>` when
 * `create` is false (previews must not change anything).
 */
const resolveAccounts = async (tenantId, { create = true } = {}) => {
  const codes = await getAccountCodes(tenantId);
  const accounts = await Account.findAll({ where: { tenantId } });
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const roles = {};

  for (const [role, spec] of Object.entries(ROLE_ACCOUNTS)) {
    const tagged = accounts.find((a) => a.metadata?.systemRole === role);
    const coded = byCode.get(codes[role]);
    const typeFits = coded && (coded.type === spec.type || (spec.type === 'income' && coded.type === 'revenue'));
    // The original accounts are used whatever their type, as before. The newer ones must not take
    // over an unrelated account that happens to have the same code.
    const isOriginal = ['cash', 'undeposited', 'accountsReceivable', 'inventory', 'revenue', 'vatPayable', 'cogs'].includes(role);
    let account = tagged || (coded && (isOriginal || typeFits) ? coded : null);

    if (!account && create) {
      let code = codes[role];
      while (byCode.has(code)) code = String(Number(code) + 1);
      // eslint-disable-next-line no-await-in-loop
      [account] = await Account.findOrCreate({
        where: { tenantId, code },
        defaults: { tenantId, code, ...spec, isActive: true, metadata: { systemRole: role } },
      });
      accounts.push(account);
      byCode.set(code, account);
    }
    roles[role] = account || { id: `new:${role}`, code: codes[role], ...spec };
  }
  return { roles, accounts };
};

const isStockPurchaseCategory = (category) => STOCK_PURCHASE_CATEGORIES.has(String(category || '').trim().toLowerCase());

/** Each expense category gets its own account, matched by name. */
const resolveExpenseAccount = async (tenantId, category, { roles, accounts }, { create = true } = {}) => {
  const name = String(category || '').trim().slice(0, 200) || 'Other';
  if (isStockPurchaseCategory(name)) return roles.stockClearing;

  const match = accounts.find((a) => a.type === 'expense' && a.name.trim().toLowerCase() === name.toLowerCase());
  if (match) return match;
  const spec = { name, type: 'expense', category: 'Operating Expense' };
  if (!create) return { id: `new:expense:${name.toLowerCase()}`, code: '', ...spec };

  const used = new Set(accounts.map((a) => a.code));
  let code = 5300;
  while (used.has(String(code))) code += 1;
  const [account] = await Account.findOrCreate({
    where: { tenantId, code: String(code) },
    defaults: { tenantId, code: String(code), ...spec, isActive: true, metadata: { expenseCategory: name } },
  });
  accounts.push(account);
  return account;
};

// ---------------------------------------------------------------------------------------------
// What is posted already
// ---------------------------------------------------------------------------------------------

const loadPosted = async (tenantId, pairs, transaction) => {
  const usable = pairs.filter((p) => p.sourceId);
  if (!usable.length) return [];
  return JournalEntry.findAll({
    where: {
      tenantId,
      status: 'posted',
      [Op.or]: usable.map(({ source, sourceId }) => ({ source, sourceId })),
    },
    include: [{ model: JournalEntryLine, as: 'lines' }],
    transaction,
  });
};

/** Net debit (credit negative) per account across journals. */
const netByAccount = (journals) => {
  const net = new Map();
  journals.forEach((journal) => {
    (journal.lines || []).forEach((line) => {
      net.set(line.accountId, round2((net.get(line.accountId) || 0) + num(line.debit) - num(line.credit)));
    });
  });
  return net;
};

/** Journal lines from net amounts per account: positive is a debit, negative a credit. */
const linesFromNet = (entries, description) =>
  entries
    .map(([accountId, amount]) => [accountId, round2(amount)])
    .filter(([, amount]) => !isZero(amount))
    .map(([accountId, amount]) => ({
      accountId,
      debit: amount > 0 ? amount : 0,
      credit: amount < 0 ? -amount : 0,
      description,
    }));

const reversalPlan = (journals, { source, sourceId, reference, description, metadata }) => {
  const lines = linesFromNet([...netByAccount(journals)].map(([id, amount]) => [id, -amount]), description);
  return lines.length ? [{ source, sourceId, reference, description, entryDate: dateKey(), lines, metadata: { ...metadata, kind: 'reversal' } }] : [];
};

// ---------------------------------------------------------------------------------------------
// One posting at a time per workspace
// ---------------------------------------------------------------------------------------------

const tenantQueues = new Map();

/** Runs in turn per workspace: queued in this process, and locked in the database across processes. */
const inTurn = (tenantId, task) => {
  const previous = tenantQueues.get(tenantId) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const settled = run.catch(() => {});
  tenantQueues.set(tenantId, settled);
  settled.then(() => {
    if (tenantQueues.get(tenantId) === settled) tenantQueues.delete(tenantId);
  });
  return run;
};

const withTenantLock = (tenantId, task) =>
  inTurn(tenantId, () =>
    sequelize.transaction(async (transaction) => {
      await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('bookkeeping'), hashtext(:tenantId))", {
        replacements: { tenantId },
        type: QueryTypes.SELECT,
        transaction,
      });
      return task(transaction);
    })
  );

/** With `moveIfClosed`, plans dated in a closed month go on the first open day; otherwise they are refused. */
const postPlans = async (tenantId, plans, { userId = null, moveIfClosed = false, transaction }) => {
  const posted = [];
  for (const plan of plans) {
    // eslint-disable-next-line no-await-in-loop
    posted.push(await accountingService.createJournalEntry({
      tenantId,
      status: 'posted',
      userId,
      moveIfClosed,
      ...plan,
      reference: plan.reference ? String(plan.reference).slice(0, 100) : null,
      transaction,
    }));
  }
  return posted;
};

/** Shared shape of every sync: accounts, lock, plan, then post unless it is a dry run. */
const runSync = async (tenantId, buildPlans, { dryRun = false, userId = null } = {}) => {
  const [syncFrom, accounts] = await Promise.all([
    getSyncFrom(tenantId),
    resolveAccounts(tenantId, { create: !dryRun }),
  ]);
  const context = { ...accounts, ...(await loadMoney(tenantId, accounts)), syncFrom, create: !dryRun };
  if (dryRun) return { plans: await buildPlans(null, context), posted: [] };
  return withTenantLock(tenantId, async (transaction) => {
    const plans = await buildPlans(transaction, context);
    return { plans, posted: await postPlans(tenantId, plans, { userId, moveIfClosed: true, transaction }) };
  });
};

// ---------------------------------------------------------------------------------------------
// Sales and invoices
// ---------------------------------------------------------------------------------------------

/** Rental pre-bookings make a proforma, which is a quote and not a sale. */
const isProforma = (invoice) => invoice?.metadata?.generatedFrom === 'prebooking' || !!invoice?.metadata?.preBookingId;
const isLiveInvoice = (invoice) => !!invoice && invoice.status !== 'cancelled' && !isProforma(invoice);

const loadSaleGroup = async (tenantId, { saleId = null, invoiceId = null }, transaction) => {
  let sale = saleId ? await Sale.findOne({ where: { tenantId, id: saleId }, transaction }) : null;
  let invoice = invoiceId ? await Invoice.findOne({ where: { tenantId, id: invoiceId }, transaction }) : null;
  if (!sale && invoice?.saleId) sale = await Sale.findOne({ where: { tenantId, id: invoice.saleId }, transaction });
  if (!sale && invoiceId) sale = await Sale.findOne({ where: { tenantId, invoiceId }, transaction });

  const invoiceMatch = [];
  if (sale) invoiceMatch.push({ saleId: sale.id });
  if (sale?.invoiceId) invoiceMatch.push({ id: sale.invoiceId });
  if (invoiceId) invoiceMatch.push({ id: invoiceId });
  const invoices = invoiceMatch.length
    ? await Invoice.findAll({ where: { tenantId, [Op.or]: invoiceMatch }, order: [['createdAt', 'ASC']], transaction })
    : [];
  invoice = invoices.find(isLiveInvoice) || null;

  return {
    sale,
    invoice,
    saleIds: [...new Set([saleId, sale?.id].filter(Boolean))],
    invoiceIds: [...new Set([invoiceId, ...invoices.map((i) => i.id)].filter(Boolean))],
    firstInvoice: invoices[0] || null,
  };
};

const hasCompletedReturns = (tenantId, saleId, transaction) =>
  SaleReturn.count({ where: { tenantId, originalSaleId: saleId, status: 'completed' }, transaction }).then((n) => n > 0);

const isVoidSale = async (tenantId, sale, transaction) => {
  if (!sale) return false;
  if (sale.deletedAt || sale.status === 'cancelled') return true;
  // A full return posts its own journal; a refund without one undoes the sale.
  return sale.status === 'refunded' && !(await hasCompletedReturns(tenantId, sale.id, transaction));
};

const findLatestPayment = (tenantId, { sale, invoice }, transaction) => {
  const match = [];
  if (sale) match.push({ description: `sale:${sale.id}` });
  if (invoice) {
    match.push(
      { description: { [Op.like]: `%invoice:${invoice.id}%` } },
      { referenceNumber: { [Op.like]: `INV-PAY-${invoice.id}-%` } },
      { referenceNumber: { [Op.like]: `INV-MARK-PAID-${invoice.id}-%` } }
    );
  }
  return Payment.findOne({
    where: { tenantId, type: 'income', status: 'completed', [Op.or]: match },
    order: [['createdAt', 'DESC']],
    transaction,
  });
};

const productCosts = async (items, transaction) => {
  const productIds = [...new Set(items.map((i) => i.productId).filter(Boolean))];
  const variantIds = [...new Set(items.map((i) => i.productVariantId).filter(Boolean))];
  const [products, variants] = await Promise.all([
    productIds.length
      ? Product.findAll({ where: { id: productIds }, attributes: ['id', 'costPrice', 'trackStock'], transaction })
      : [],
    variantIds.length
      ? ProductVariant.findAll({ where: { id: variantIds }, attributes: ['id', 'costPrice', 'trackStock'], transaction })
      : [],
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  const variantById = new Map(variants.map((v) => [v.id, v]));
  return (item) => {
    const product = productById.get(item.productId);
    const variant = variantById.get(item.productVariantId);
    if (!product || product.trackStock === false || variant?.trackStock === false) return 0;
    return num(variant?.costPrice) || num(product.costPrice);
  };
};

const planSaleCogs = async (sale, { roles }, transaction) => {
  const items = await SaleItem.findAll({ where: { saleId: sale.id }, transaction });
  const costOf = await productCosts(items, transaction);
  const unitCosts = {};
  let total = 0;
  items.forEach((item) => {
    const cost = costOf(item);
    if (cost > 0) unitCosts[item.id] = cost;
    total += num(item.quantity) * cost;
  });
  total = round2(total);
  if (total <= 0) return [];
  const label = sale.saleNumber || sale.id;
  const description = `COGS - Sale ${label}`;
  return [{
    source: 'sale_cogs',
    sourceId: sale.id,
    reference: label,
    description,
    entryDate: dateKey(sale.createdAt),
    metadata: { saleId: sale.id, unitCosts },
    lines: linesFromNet([[roles.cogs.id, total], [roles.inventory.id, -total]], description),
  }];
};

/**
 * Plans for a sale and its invoice together.
 * @param {{ paymentMethod?: string, paymentDate?: Date|string, metadata?: object, correctPast?: boolean }} hints
 */
const planSaleGroup = async (tenantId, ids, context, transaction, hints = {}) => {
  const { roles, syncFrom, moneyIds, moneyFor } = context;
  const group = await loadSaleGroup(tenantId, ids, transaction);
  const { sale, invoice } = group;
  const journals = await loadPosted(
    tenantId,
    [
      ...group.saleIds.flatMap((sourceId) => SALE_SOURCES.map((source) => ({ source, sourceId }))),
      ...group.invoiceIds.flatMap((sourceId) => INVOICE_SOURCES.map((source) => ({ source, sourceId }))),
    ],
    transaction
  );

  const voided = await isVoidSale(tenantId, sale, transaction);
  const saleLive = !voided && !!sale && ['completed', 'partially_paid', 'refunded'].includes(sale.status);
  const live = !voided && (saleLive || !!invoice);

  const label = sale?.saleNumber || invoice?.invoiceNumber || group.firstInvoice?.invoiceNumber || group.saleIds[0] || group.invoiceIds[0];
  const owner = sale
    ? { source: 'sale_revenue', sourceId: sale.id }
    : { source: 'invoice_revenue', sourceId: invoice?.id || group.invoiceIds[0] || null };
  if (!owner.sourceId) owner.source = 'sale_revenue';
  if (!owner.sourceId) [owner.sourceId] = group.saleIds;
  const metadata = {
    saleId: sale?.id || null,
    invoiceId: invoice?.id || null,
    customerId: sale?.customerId || invoice?.customerId || null,
    jobId: invoice?.jobId || null,
  };

  if (!live) {
    return journals.length
      ? reversalPlan(journals, { ...owner, reference: label, description: `Reversal of ${label}`, metadata })
      : [];
  }

  // Use the invoice's figures only when it really differs; an invoice made from a sale can be a
  // pesewa or two out from rounding its tax rate.
  const close = (a, b) => Math.abs(num(a) - num(b)) < 0.05;
  const useInvoice = invoice && num(invoice.totalAmount) > 0
    && !(sale && close(sale.total, invoice.totalAmount) && close(sale.tax, invoice.taxAmount));
  const total = round2(useInvoice ? invoice.totalAmount : sale?.total);
  const tax = round2(useInvoice ? invoice.taxAmount : sale?.tax);
  if (total <= 0) return [];
  // The sale and invoice are updated one after the other, so the higher figure is the newer one.
  const paidSoFar = Math.min(total, round2(Math.max(num(sale?.amountPaid), num(invoice?.amountPaid))));
  const paid = close(paidSoFar, total) && !close(paidSoFar, 0) ? total : paidSoFar;

  const revenueJournals = journals.filter((j) => j.source !== 'sale_cogs');
  const posted = netByAccount(revenueJournals);
  const amountOn = (role) => posted.get(roles[role].id) || 0;
  const { total: postedMoney, accountId: postedTo } = postedMoneyOf(posted, moneyIds);

  const created = new Date(sale && invoice ? Math.min(sale.createdAt, invoice.createdAt) : (sale || invoice).createdAt);
  const isPast = created < syncFrom && !hints.correctPast;
  const neverPosted = revenueJournals.length === 0;

  let moneyChange = round2(paid - postedMoney);
  if (isPast && !neverPosted) moneyChange = Math.max(0, moneyChange);
  // Everything except money moving in against what the customer owes.
  const rest = isPast && !neverPosted
    ? new Map()
    : new Map([
        [roles.revenue.id, round2(-(total - tax) - amountOn('revenue'))],
        [roles.vatPayable.id, round2(-tax - amountOn('vatPayable'))],
      ]);
  // Anything else posted for this sale (older account choices) is cleared too.
  if (!isPast) {
    const known = [...moneyIds, ...['accountsReceivable', 'revenue', 'vatPayable'].map((r) => roles[r].id)];
    posted.forEach((amount, accountId) => {
      if (!known.includes(accountId) && !isZero(amount)) rest.set(accountId, round2((rest.get(accountId) || 0) - amount));
    });
  }

  const docDate = dateKey(sale && !(invoice && invoice.sourceType !== 'sale') ? sale.createdAt : invoice?.invoiceDate || sale?.createdAt);
  const plans = [];
  const restTotal = round2([...rest.values()].reduce((sum, amount) => sum + amount, 0));
  const hasRest = [...rest.values()].some((amount) => !isZero(amount));

  let payment = null;
  let paymentDate = docDate;
  let moneyId = moneyFor(hints.paymentMethod || sale?.paymentMethod);
  if (!isZero(moneyChange)) {
    payment = await findLatestPayment(tenantId, { sale, invoice }, transaction);
    paymentDate = dateKey(hints.paymentDate || payment?.paymentDate || (neverPosted ? docDate : new Date()));
    moneyId = moneyFor(hints.paymentMethod || payment?.paymentMethod || sale?.paymentMethod);
    // Money going back out comes from where it was put.
    if (moneyChange < 0) moneyId = postedTo || roles.cash.id;
  }

  const together = hasRest && !isZero(moneyChange) && (moneyChange < 0 || !neverPosted || paymentDate === docDate);
  const receivable = (amount) => [roles.accountsReceivable.id, amount];

  if (hasRest) {
    const money = together ? moneyChange : 0;
    const description = neverPosted
      ? (sale ? `Sale revenue - ${label}` : `Revenue from invoice ${label}`)
      : `Adjustment to ${label}`;
    plans.push({
      ...owner,
      reference: owner.source === 'invoice_revenue' ? `INV-${label}` : label,
      description,
      entryDate: neverPosted ? docDate : dateKey(),
      metadata: { ...metadata, revenueAmount: round2(total - tax), taxAmount: tax, ...(neverPosted ? {} : { kind: 'adjustment' }) },
      lines: linesFromNet([...rest, [moneyId, money], receivable(round2(-restTotal - money))], description),
    });
  }
  if (!isZero(moneyChange) && !together) {
    const description = `Payment received for ${label}`;
    plans.push({
      source: invoice ? 'invoice_payment' : 'sale_revenue',
      sourceId: invoice ? invoice.id : sale.id,
      reference: label,
      description,
      entryDate: paymentDate,
      metadata: {
        ...metadata,
        ...(hints.metadata || {}),
        kind: 'payment',
        paymentId: payment?.id || null,
        paymentRecordNumber: payment?.paymentNumber || null,
      },
      lines: linesFromNet([[moneyId, moneyChange], receivable(-moneyChange)], description),
    });
  }

  // Cost of sales is fixed at the first posting, so a later cost price change doesn't rewrite it.
  // A sale made from a paid invoice never took stock out, so it has no cost here.
  const madeFromInvoice = sale?.metadata?.sourceType === 'invoice_payment' && invoice && invoice.sourceType !== 'sale';
  const cogsPosted = journals.some((j) => j.source === 'sale_cogs');
  if (sale && !madeFromInvoice && !cogsPosted && !(isPast && !neverPosted)) {
    plans.push(...(await planSaleCogs(sale, context, transaction)));
  }
  return plans.filter((plan) => plan.lines.length >= 2);
};

const planReturn = async (tenantId, saleReturn, context, transaction) => {
  const { roles, moneyFor } = context;
  const journals = await loadPosted(tenantId, [{ source: 'sale_return', sourceId: saleReturn.id }], transaction);
  const sale = await Sale.findOne({ where: { tenantId, id: saleReturn.originalSaleId }, transaction });
  const target = { source: 'sale_return', sourceId: saleReturn.id, reference: saleReturn.returnNumber };
  const metadata = { saleId: sale?.id || null, saleReturnId: saleReturn.id };
  const active = saleReturn.status === 'completed' && sale && !sale.deletedAt && sale.status !== 'cancelled';
  if (!active) {
    return journals.length
      ? reversalPlan(journals, { ...target, description: `Reversal of return ${saleReturn.returnNumber}`, metadata })
      : [];
  }
  if (journals.length) return [];

  const [items, exchangeItems, cogsJournals] = await Promise.all([
    SaleReturnItem.findAll({ where: { saleReturnId: saleReturn.id }, transaction }),
    SaleReturnExchangeItem.findAll({ where: { saleReturnId: saleReturn.id }, transaction }),
    loadPosted(tenantId, [{ source: 'sale_cogs', sourceId: sale.id }], transaction),
  ]);
  const refund = round2(saleReturn.refundAmount);
  const collected = round2(saleReturn.collectAmount);
  const exchanged = round2(exchangeItems.reduce((sum, i) => sum + num(i.lineTotal || num(i.quantity) * num(i.unitPrice)), 0));
  const returned = round2(refund - collected + exchanged);
  const taxShare = num(sale.total) > 0 ? num(sale.tax) / num(sale.total) : 0;
  const returnedTax = round2(returned * taxShare);
  const exchangedTax = round2(exchanged * taxShare);

  const costOf = await productCosts([...items, ...exchangeItems], transaction);
  const unitCosts = cogsJournals.find((j) => j.metadata?.unitCosts)?.metadata.unitCosts || {};
  const costBack = round2(
    items
      .filter((i) => i.disposition === 'restock')
      .reduce((sum, i) => sum + num(i.qtyReturned) * (num(unitCosts[i.saleItemId]) || costOf(i)), 0)
  );
  const costOut = round2(exchangeItems.reduce((sum, i) => sum + num(i.quantity) * costOf(i), 0));
  const stockChange = round2(costBack - costOut);

  const net = new Map();
  const addTo = (id, amount) => net.set(id, round2((net.get(id) || 0) + amount));
  const add = (role, amount) => addTo(roles[role].id, amount);
  add('salesReturns', returned - returnedTax);
  add('revenue', -(exchanged - exchangedTax));
  add('vatPayable', returnedTax - exchangedTax);
  addTo(moneyFor(saleReturn.refundMethod), -refund);
  addTo(moneyFor(saleReturn.collectMethod), collected);
  add('inventory', stockChange);
  add('cogs', -stockChange);

  const description = `${saleReturn.type === 'exchange' ? 'Exchange' : 'Return'} ${saleReturn.returnNumber} on ${sale.saleNumber || sale.id}`;
  const lines = linesFromNet([...net], description);
  return lines.length >= 2
    ? [{ ...target, description, entryDate: dateKey(saleReturn.createdAt), metadata, lines }]
    : [];
};

/** Sync a sale with its invoice and returns. Give either id. */
const syncSale = (tenantId, ids, options = {}) =>
  runSync(tenantId, async (transaction, context) => {
    const plans = await planSaleGroup(tenantId, ids, context, transaction, options);
    const saleId = ids.saleId || (await loadSaleGroup(tenantId, ids, transaction)).sale?.id;
    if (!saleId) return plans;
    const returns = await SaleReturn.findAll({ where: { tenantId, originalSaleId: saleId }, transaction });
    for (const saleReturn of returns) {
      const isPast = new Date(saleReturn.createdAt) < context.syncFrom && !options.correctPast;
      // eslint-disable-next-line no-await-in-loop
      const returnPlans = await planReturn(tenantId, saleReturn, context, transaction);
      if (!isPast || returnPlans.some((p) => p.metadata.kind === 'reversal')) plans.push(...returnPlans);
    }
    return plans;
  }, options);

// ---------------------------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------------------------

const planExpense = async (tenantId, expenseId, context, transaction, { correctPast = false } = {}) => {
  const { roles, syncFrom, moneyIds, moneyFor } = context;
  const expense = await Expense.findOne({ where: { tenantId, id: expenseId }, transaction });
  const journals = await loadPosted(tenantId, [{ source: 'expense_approval', sourceId: expenseId }], transaction);
  const label = expense?.expenseNumber || expenseId;
  const target = { source: 'expense_approval', sourceId: expenseId, reference: label };
  const amount = round2(expense?.amount);
  const metadata = {
    expenseId,
    vendorId: expense?.vendorId || null,
    jobId: expense?.jobId || null,
    category: expense?.category || null,
  };
  // The bill posts it, together with what is owed.
  const onBill = !!expense && (await SupplierBillLine.count({ where: { tenantId, expenseId }, transaction })) > 0;
  if (!expense || onBill || expense.approvalStatus !== 'approved' || expense.isArchived || amount <= 0) {
    return journals.length ? reversalPlan(journals, { ...target, description: `Reversal of expense ${label}`, metadata }) : [];
  }

  const posted = netByAccount(journals);
  if (journals.length && new Date(expense.createdAt) < syncFrom && !correctPast) {
    // An older expense keeps the accounts it was posted to; only a changed amount is followed.
    const before = round2([...posted.values()].filter((v) => v > 0).reduce((s, v) => s + v, 0));
    if (before <= 0 || isZero(amount - before)) return [];
    const description = `Adjustment to expense ${label}`;
    return [{
      ...target,
      description,
      entryDate: dateKey(),
      metadata: { ...metadata, kind: 'adjustment' },
      lines: linesFromNet([...posted].map(([id, v]) => [id, (v * (amount - before)) / before]), description),
    }];
  }

  const account = await resolveExpenseAccount(tenantId, expense.category, context, { create: context.create });
  const isPaid = expense.status === 'paid';
  const { total: postedMoney, accountId: paidFrom } = postedMoneyOf(posted, moneyIds);
  const net = new Map();
  const add = (id, value) => net.set(id, round2((net.get(id) || 0) + value));
  posted.forEach((value, id) => {
    if (!moneyIds.has(id)) add(id, -value);
  });
  add(account.id, amount);
  if (!isPaid) add(roles.accountsPayable.id, -amount);
  // Once paid from an account it stays there, even if payments of this kind go elsewhere now.
  add(paidFrom || moneyFor(expense.paymentMethod), (isPaid ? -amount : 0) - postedMoney);

  const first = journals.length === 0;
  const justPaid = !first && isPaid && isZero(net.get(account.id)) && !isZero(net.get(roles.accountsPayable.id));
  let description = `Expense ${label} - ${expense.category || 'Expense'}`;
  if (justPaid) description = `Payment of expense ${label}`;
  else if (!first) description = `Adjustment to expense ${label}`;
  const lines = linesFromNet([...net], description);
  return lines.length >= 2
    ? [{
        ...target,
        description,
        entryDate: first ? dateKey(expense.expenseDate) : dateKey(),
        metadata: { ...metadata, ...(first ? {} : { kind: justPaid ? 'payment' : 'adjustment' }) },
        lines,
      }]
    : [];
};

const syncExpense = (tenantId, expenseId, options = {}) =>
  runSync(tenantId, (transaction, context) => planExpense(tenantId, expenseId, context, transaction, options), options);

// ---------------------------------------------------------------------------------------------
// Stock received, opening stock, counts and adjustments
// ---------------------------------------------------------------------------------------------

/** Sales, voids and returns are posted with their own documents, and transfers don't change the total. */
const STOCK_OFFSETS = {
  receive: { role: 'stockClearing', label: 'Stock received' },
  opening: { role: 'openingEquity', label: 'Opening stock' },
  import: { role: 'openingEquity', label: 'Imported stock' },
  adjustment: { role: 'stockAdjustments', label: 'Stock adjustment' },
  count_adjustment: { role: 'stockAdjustments', label: 'Stock count' },
  damage: { role: 'stockAdjustments', label: 'Damaged stock' },
};

/**
 * Stock put in for the first time through an import, a count or an adjustment is opening stock.
 * Counting it as a gain would show up as profit the business never made.
 */
const stockOffsetType = (movement) => {
  const firstStock = num(movement.quantityDelta) > 0 && num(movement.previousQuantity) <= 0;
  const imported = /import/i.test(`${movement.metadata?.source || ''} ${movement.reason || ''}`);
  return ['adjustment', 'count_adjustment'].includes(movement.type) && (firstStock || imported) ? 'opening' : movement.type;
};

const pendingMovementsWhere = (tenantId, syncFrom) => ({
  tenantId,
  type: { [Op.in]: Object.keys(STOCK_OFFSETS) },
  createdAt: { [Op.gte]: syncFrom },
  [Op.and]: [sequelize.literal(`("ProductStockMovement"."metadata"->>'books') IS NULL`)],
});

const syncStock = async (tenantId, { userId = null } = {}) => {
  const [syncFrom, { roles }] = await Promise.all([getSyncFrom(tenantId), resolveAccounts(tenantId)]);
  return withTenantLock(tenantId, async (transaction) => {
    const movements = await ProductStockMovement.findAll({
      where: pendingMovementsWhere(tenantId, syncFrom),
      order: [['createdAt', 'ASC']],
      limit: STOCK_BATCH,
      transaction,
    });
    const costOf = await productCosts(movements, transaction);
    const groups = new Map();
    const noCost = [];
    movements.forEach((movement) => {
      const value = num(movement.quantityDelta) * costOf(movement);
      if (isZero(value)) {
        noCost.push(movement.id);
        return;
      }
      const day = dateKey(movement.occurredAt || movement.createdAt);
      const type = stockOffsetType(movement);
      const key = [type, movement.reference || '', day].join('|');
      if (!groups.has(key)) groups.set(key, { type, reference: movement.reference, day, value: 0, ids: [] });
      const group = groups.get(key);
      group.value += value;
      group.ids.push(movement.id);
    });

    const mark = (ids, state) =>
      sequelize.query(
        `UPDATE product_stock_movements SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('books', :state::text) WHERE id IN (:ids)`,
        { replacements: { ids, state }, transaction }
      );

    const posted = [];
    for (const group of groups.values()) {
      const { role, label } = STOCK_OFFSETS[group.type];
      const value = round2(group.value);
      const lines = linesFromNet([[roles.inventory.id, value], [roles[role].id, -value]], label);
      let state = 'zero';
      if (lines.length) {
        // eslint-disable-next-line no-await-in-loop
        const [journal] = await postPlans(tenantId, [{
          source: 'stock_movement',
          sourceId: group.ids[0],
          reference: group.reference,
          description: `${label} (${group.ids.length} ${group.ids.length === 1 ? 'item' : 'items'})`,
          entryDate: group.day,
          metadata: { movementType: group.type, movementCount: group.ids.length },
          lines,
        }], { userId, moveIfClosed: true, transaction });
        posted.push(journal);
        state = journal.id;
      }
      // eslint-disable-next-line no-await-in-loop
      await mark(group.ids, state);
    }
    if (noCost.length) await mark(noCost, 'no_cost');
    return { posted, noCost: noCost.length, more: movements.length === STOCK_BATCH };
  });
};

// ---------------------------------------------------------------------------------------------
// Supplier bills
// ---------------------------------------------------------------------------------------------

/**
 * Plans to make what is posted for one document match `wanted` on `entryDate`. A correction takes the
 * old entry out on its own date and posts the new one on the right date, so each period stays right.
 * In a closed month neither date is open, so both land on the first open day.
 */
const planReplacement = (journals, wanted, { target, description, entryDate, metadata, closedThrough }) => {
  const posted = netByAccount(journals);
  const lines = linesFromNet([...wanted], description);
  const last = journals.filter((j) => j.metadata?.kind !== 'reversal').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const isPosted = [...posted.values()].some((value) => !isZero(value));
  const ids = new Set([...posted.keys(), ...wanted.keys()]);
  const same = [...ids].every((id) => isZero((posted.get(id) || 0) - (wanted.get(id) || 0)));
  const isSameDate = !!last && (
    (last.metadata?.documentDate || last.entryDate) === entryDate
    || postingDate(last.entryDate, closedThrough) === postingDate(entryDate, closedThrough)
  );
  if (same && (!isPosted || isSameDate)) return [];
  return [
    ...(isPosted ? reversalPlan(journals, { ...target, description: `Reversal of ${description}`, metadata }).map((plan) => ({ ...plan, entryDate: last?.entryDate || entryDate })) : []),
    ...(lines.length >= 2 ? [{ ...target, description, entryDate, metadata, lines }] : []),
  ];
};

/** A supplier bill and its payments. */
const syncBill = (tenantId, billId, options = {}) =>
  runSync(tenantId, async (transaction, context) => {
    const { roles, moneyIds, moneyFor } = context;
    const bill = await SupplierBill.findOne({ where: { tenantId, id: billId }, transaction });
    if (!bill) return [];
    const [lines, payments, vendor] = await Promise.all([
      SupplierBillLine.findAll({ where: { billId }, order: [['position', 'ASC']], transaction }),
      SupplierPayment.findAll({ where: { billId }, order: [['createdAt', 'ASC']], transaction }),
      Vendor.findOne({ where: { tenantId, id: bill.vendorId }, attributes: ['name'], transaction }),
    ]);
    const journals = await loadPosted(tenantId, [
      { source: 'supplier_bill', sourceId: billId },
      ...payments.map((payment) => ({ source: 'supplier_payment', sourceId: payment.id })),
    ], transaction);
    const metadata = { billId, vendorId: bill.vendorId };
    const supplier = vendor?.name || 'supplier';
    const closedThrough = await getClosedThrough(tenantId, transaction);

    const wanted = new Map();
    const add = (id, value) => wanted.set(id, round2((wanted.get(id) || 0) + value));
    if (bill.status !== 'void') {
      for (const line of lines) {
        const amount = round2(line.amount);
        if (line.kind === 'stock') {
          // Goods came in at cost price. A bill for more or less than that is a price difference.
          const received = line.deliveryReference ? round2(line.deliveryValue) : amount;
          add(roles.stockClearing.id, received);
          add(roles.stockAdjustments.id, amount - received);
        } else {
          // eslint-disable-next-line no-await-in-loop
          add((await resolveExpenseAccount(tenantId, line.category, context, { create: context.create })).id, amount);
        }
        add(roles.accountsPayable.id, -amount);
      }
    }
    const plans = planReplacement(journals.filter((j) => j.source === 'supplier_bill'), wanted, {
      target: { source: 'supplier_bill', sourceId: billId, reference: bill.billNumber },
      description: `Bill ${bill.billNumber} from ${supplier}`,
      entryDate: dateKey(bill.billDate),
      metadata,
      closedThrough,
    });
    payments.forEach((payment) => {
      const amount = payment.status === 'completed' ? round2(payment.amount) : 0;
      const paymentJournals = journals.filter((j) => j.source === 'supplier_payment' && j.sourceId === payment.id);
      const { accountId: paidFrom } = postedMoneyOf(netByAccount(paymentJournals), moneyIds);
      plans.push(...planReplacement(
        paymentJournals,
        new Map([[roles.accountsPayable.id, amount], [paidFrom || moneyFor(payment.paymentMethod), -amount]]),
        {
          target: { source: 'supplier_payment', sourceId: payment.id, reference: bill.billNumber },
          description: `Payment to ${supplier} for ${bill.billNumber}`,
          entryDate: dateKey(payment.paymentDate),
          metadata,
          closedThrough,
        }
      ));
    });
    return plans;
  }, options);

// ---------------------------------------------------------------------------------------------
// Dealer account payments
// ---------------------------------------------------------------------------------------------

/** A dealer paying down their account. Sales charged to the account are posted with the sale. */
const syncDealerEntry = (tenantId, entryId, options = {}) =>
  runSync(tenantId, async (transaction, { roles, moneyFor }) => {
    const entry = await DealerLedgerEntry.findOne({ where: { tenantId, id: entryId }, transaction });
    if (!entry || entry.entryType !== 'payment' || num(entry.amount) <= 0) return [];
    const source = { source: 'dealer_payment', sourceId: entry.id };
    if ((await loadPosted(tenantId, [source], transaction)).length) return [];
    const payment = entry.paymentId ? await Payment.findOne({ where: { tenantId, id: entry.paymentId }, transaction }) : null;
    const amount = round2(entry.amount);
    const description = entry.description || 'Dealer payment received';
    return [{
      ...source,
      reference: payment?.paymentNumber || null,
      description,
      entryDate: dateKey(entry.entryDate),
      metadata: { dealerId: entry.dealerId, paymentId: entry.paymentId || null },
      lines: linesFromNet([[moneyFor(payment?.paymentMethod), amount], [roles.accountsReceivable.id, -amount]], description),
    }];
  }, options);

module.exports = {
  SETTING_KEY,
  MONEY_SETTING_KEY,
  loadMoney,
  resolveExpenseAccount,
  STOCK_OFFSETS,
  dateKey,
  getSyncFrom,
  isStockPurchaseCategory,
  loadPosted,
  netByAccount,
  linesFromNet,
  pendingMovementsWhere,
  resolveAccounts,
  syncSale,
  syncExpense,
  syncStock,
  syncDealerEntry,
  syncBill,
  withTenantLock,
  postPlans,
  _clearCache: () => syncFromCache.clear(),
};
