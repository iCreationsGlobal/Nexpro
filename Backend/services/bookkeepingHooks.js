/**
 * Watches the models that affect the books and syncs what changed, whichever part of the app changed it
 * (till, online store, Paystack, rentals, dealers). Bulk updates skip model hooks; the scheduler's
 * sweep picks those up.
 */
const { Sale, SaleReturn, Invoice, Expense, ProductStockMovement, DealerLedgerEntry } = require('../models');
const bookkeepingService = require('./bookkeepingService');

const DELAY_MS = 3000;
const pending = new Map();
let registered = false;

const enqueue = (key, task) => {
  clearTimeout(pending.get(key));
  const timer = setTimeout(async () => {
    pending.delete(key);
    try {
      await task();
    } catch (error) {
      console.error(`[Bookkeeping] ${key} was not posted; the next sweep will retry:`, error?.message || error);
    }
  }, DELAY_MS);
  timer.unref?.();
  pending.set(key, timer);
};

const afterCommit = (options, task) => {
  if (options?.transaction) options.transaction.afterCommit(task);
  else task();
};

const cents = (value) => Math.round((parseFloat(value) || 0) * 100);

/** Whether a save changed anything the books depend on. */
const changesBooks = (instance, { amounts = [], values = [], states = {} }) => {
  if (instance.isNewRecord) return true;
  if (amounts.some((field) => cents(instance.get(field)) !== cents(instance.previous(field)))) return true;
  if (values.some((field) => (instance.get(field) || null) !== (instance.previous(field) || null))) return true;
  return Object.entries(states).some(([field, group]) => group(instance.get(field)) !== group(instance.previous(field)));
};

const watch = (Model, fields, sync) => {
  Model.addHook('beforeSave', 'bookkeepingCheck', (instance) => {
    instance.booksChanged = changesBooks(instance, fields);
  });
  Model.addHook('afterSave', 'bookkeepingSync', (instance, options) => {
    if (instance.booksChanged && instance.tenantId) afterCommit(options, () => sync(instance));
    instance.booksChanged = false;
  });
  Model.addHook('afterDestroy', 'bookkeepingSync', (instance, options) => {
    if (instance.tenantId) afterCommit(options, () => sync(instance));
  });
};

const syncStockSoon = (tenantId) =>
  enqueue(`stock ${tenantId}`, async () => {
    const result = await bookkeepingService.syncStock(tenantId);
    if (result.more) syncStockSoon(tenantId);
  });

const registerBookkeepingHooks = () => {
  if (registered) return;
  registered = true;

  watch(
    Sale,
    { amounts: ['total', 'tax', 'amountPaid'], states: { status: String, deletedAt: Boolean } },
    (sale) => enqueue(`sale ${sale.id}`, () => bookkeepingService.syncSale(sale.tenantId, { saleId: sale.id }))
  );
  watch(
    Invoice,
    { amounts: ['totalAmount', 'taxAmount', 'amountPaid'], values: ['saleId'], states: { status: (s) => s === 'cancelled' } },
    (invoice) => enqueue(`invoice ${invoice.id}`, () => bookkeepingService.syncSale(invoice.tenantId, { invoiceId: invoice.id }))
  );
  watch(
    SaleReturn,
    { states: { status: String } },
    (item) => enqueue(`sale ${item.originalSaleId}`, () => bookkeepingService.syncSale(item.tenantId, { saleId: item.originalSaleId }))
  );
  watch(
    Expense,
    {
      amounts: ['amount'],
      values: ['category'],
      states: { status: (s) => s === 'paid', approvalStatus: (s) => s === 'approved', isArchived: Boolean },
    },
    (expense) => enqueue(`expense ${expense.id}`, () => bookkeepingService.syncExpense(expense.tenantId, expense.id))
  );
  DealerLedgerEntry.addHook('afterCreate', 'bookkeepingSync', (entry, options) => {
    if (entry.entryType !== 'payment') return;
    afterCommit(options, () => enqueue(`dealer payment ${entry.id}`, () => bookkeepingService.syncDealerEntry(entry.tenantId, entry.id)));
  });

  const onMovements = (movements, options) => {
    const tenantIds = new Set(movements.filter((m) => bookkeepingService.STOCK_OFFSETS[m.type]).map((m) => m.tenantId));
    if (tenantIds.size) afterCommit(options, () => tenantIds.forEach(syncStockSoon));
  };
  ProductStockMovement.addHook('afterCreate', 'bookkeepingSync', (movement, options) => onMovements([movement], options));
  ProductStockMovement.addHook('afterBulkCreate', 'bookkeepingSync', (movements, options) => onMovements(movements, options));
};

module.exports = { registerBookkeepingHooks, changesBooks };
