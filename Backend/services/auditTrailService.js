/**
 * The audit trail: who added, changed or deleted anything that affects the money, and what it was before.
 *
 * Model hooks record it, so it covers every part of the app. An event is written after the change is
 * committed, and a failure to write one never stops the change itself.
 */
const { QueryTypes, Op } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const models = require('../models');
const { getActor } = require('../utils/requestContext');

const BULK_LIMIT = 1000;
const MAX_PAGE_SIZE = 5000;
const MAX_TEXT = 500;
let registered = false;

/** Journal entries people enter. The rest are posted from a sale, bill and so on, which has its own event. */
const HAND_SOURCES = ['manual', 'opening_balance', 'bank_transfer', 'bank_entry'];

const nameOf = async (Model, id, field = 'name') => (id ? (await Model.findByPk(id, { attributes: [field] }))?.[field] : null) || null;

/**
 * What to watch on each record. `fields` are the ones whose changes are kept; figures worked out from
 * payments are left out, since each payment has its own event.
 */
const WATCHED = {
  sale: {
    model: 'Sale',
    fields: ['status', 'total', 'tax', 'discount', 'paymentMethod', 'customerId', 'deletedAt'],
    label: (row) => row.saleNumber,
    amount: 'total',
    describe: (row, changes) => (changes?.deletedAt?.to ? { action: 'deleted', note: row.deletionReason } : {}),
  },
  sale_return: { model: 'SaleReturn', fields: ['status', 'refundAmount', 'collectAmount'], label: (row) => row.returnNumber, amount: 'refundAmount' },
  invoice: {
    model: 'Invoice',
    fields: ['status', 'totalAmount', 'taxAmount', 'discountAmount', 'customerId', 'invoiceDate', 'dueDate'],
    label: (row) => row.invoiceNumber,
    amount: 'totalAmount',
    // An invoice made with a sale is part of it, and becoming overdue is just time passing.
    skip: (row, action, changes) => (action === 'added' && !!row.saleId)
      || (action === 'changed' && Object.keys(changes).length === 1 && changes.status?.to === 'overdue'),
  },
  payment: {
    model: 'Payment',
    fields: ['status', 'amount', 'paymentMethod', 'paymentDate', 'referenceNumber'],
    label: (row) => row.paymentNumber,
    amount: 'amount',
  },
  expense: {
    model: 'Expense',
    fields: ['status', 'approvalStatus', 'amount', 'category', 'description', 'expenseDate', 'paymentMethod', 'vendorId', 'isArchived'],
    label: (row) => [row.expenseNumber, row.category].filter(Boolean).join(' · '),
    amount: 'amount',
    describe: (row, changes) => (changes?.approvalStatus?.to === 'rejected' ? { note: row.rejectionReason } : {}),
  },
  bill: {
    model: 'SupplierBill',
    fields: ['status', 'total', 'vendorId', 'billDate', 'dueDate', 'supplierReference'],
    label: (row) => row.billNumber,
    amount: 'total',
    // Part paid and paid follow from the payments.
    skip: (row, action, changes) => action === 'changed' && Object.keys(changes).length === 1 && !!changes.status && changes.status.to !== 'void' && changes.status.from !== 'void',
  },
  bill_payment: {
    model: 'SupplierPayment',
    fields: ['status', 'amount', 'paymentDate', 'paymentMethod', 'reference'],
    label: (row) => nameOf(models.SupplierBill, row.billId, 'billNumber'),
    amount: 'amount',
  },
  journal: {
    model: 'JournalEntry',
    fields: ['status', 'entryDate', 'description', 'reference'],
    label: (row) => row.description || row.reference,
    skip: (row) => !!row.source && !HAND_SOURCES.includes(row.source),
  },
  recurring: {
    model: 'RecurringJournal',
    fields: ['name', 'status', 'amount', 'frequency', 'interval', 'debitAccountId', 'creditAccountId', 'startDate', 'endDate', 'autoPost'],
    label: (row) => row.name,
    amount: 'amount',
  },
  account: {
    model: 'Account',
    fields: ['code', 'name', 'type', 'category', 'isActive'],
    label: (row) => [row.code, row.name].filter(Boolean).join(' '),
    skip: (row, action) => action === 'added' && !!(row.metadata?.systemRole || row.metadata?.expenseCategory),
  },
  reconciliation: {
    model: 'BankReconciliation',
    fields: ['status', 'statementDate', 'closingBalance'],
    label: (row) => nameOf(models.Account, row.accountId),
    amount: 'closingBalance',
    skip: (row, action, changes) => action === 'added' || (action === 'changed' && !changes.status),
    describe: (row, changes) => (changes?.status ? { action: changes.status.to === 'finished' ? 'finished' : 'reopened' } : {}),
  },
  asset: {
    model: 'FixedAsset',
    fields: ['name', 'status', 'cost', 'purchaseDate', 'salvageValue', 'lifeMonths', 'disposalDate', 'proceeds'],
    label: (row) => row.name,
    amount: 'cost',
  },
  payroll: {
    model: 'PayrollRun',
    fields: ['status', 'payDate', 'totalGross', 'totalNet', 'totalTax'],
    label: (row) => `Pay date ${dayjs(row.payDate).format('D MMM YYYY')}`,
    amount: 'totalNet',
  },
};
/** Recorded with `record`, not by watching a model. */
const OTHER_TYPES = ['month', 'payment_accounts', 'budget'];
const TYPES = [...Object.keys(WATCHED), ...OTHER_TYPES];
const ACTIONS = ['added', 'changed', 'deleted', 'finished', 'closed', 'reopened'];

// ---------------------------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------------------------

/** One way of writing each value, so 5, '5.00' and a date in two formats are not seen as changes. */
const clean = (Model, field, value) => {
  if (value === null || value === undefined || value === '') return null;
  const type = Model.rawAttributes[field]?.type?.key;
  if (['DECIMAL', 'INTEGER', 'FLOAT'].includes(type)) return Math.round(Number(value) * 100) / 100;
  if (['DATE', 'DATEONLY'].includes(type)) return dayjs(value).isValid() ? dayjs(value).format('YYYY-MM-DD') : null;
  if (typeof value === 'boolean') return value;
  return String(value).slice(0, MAX_TEXT);
};

const compare = (Model, fields, before, after) => {
  const changes = {};
  fields.forEach((field) => {
    const from = clean(Model, field, before(field));
    const to = clean(Model, field, after(field));
    if (from !== to) changes[field] = { from, to };
  });
  return changes;
};

/** After the outermost transaction: a savepoint can still be undone with the rest. */
const afterCommit = (transaction, task) => {
  if (!transaction) { task(); return; }
  let outer = transaction;
  while (outer.parent) outer = outer.parent;
  outer.afterCommit(() => { task(); });
};

/**
 * Record an event.
 * @param {{ tenantId, action, entityType, entityId?, label?: string|function, amount?, changes?, note?, transaction? }} event
 */
const record = ({ transaction = null, label, ...event }) => {
  const actor = getActor();
  afterCommit(transaction, async () => {
    try {
      const text = typeof label === 'function' ? await label() : label;
      await models.AuditEvent.create({ ...event, ...actor, label: text ? String(text).slice(0, 200) : null });
    } catch (error) {
      console.error('[AuditTrail] Not recorded:', { entityType: event.entityType, entityId: event.entityId, error: error?.message || error });
    }
  });
};

const recordRow = (entityType, row, action, changes, options) => {
  const { label, amount, skip, describe } = WATCHED[entityType];
  if (!row.tenantId || skip?.(row, action, changes)) return;
  const kept = { ...row };
  record({
    tenantId: row.tenantId,
    action,
    entityType,
    entityId: row.id,
    label: () => label(kept),
    amount: amount ? row[amount] : null,
    changes: action === 'changed' ? changes : null,
    transaction: options.transaction,
    ...describe?.(row, changes),
  });
};

/** A mistake here must never stop a sale, so nothing is thrown. */
const safely = (task) => async (...args) => {
  try {
    await task(...args);
  } catch (error) {
    console.error('[AuditTrail] Not recorded:', error?.message || error);
  }
};

const watch = (entityType, { model, fields }) => {
  const Model = models[model];
  if (!Model?.addHook) return;
  const on = (hook, task) => Model.addHook(hook, 'auditTrail', safely(task));
  const isOff = (options) => options?.audit === false;

  on('beforeUpdate', (row) => {
    row.auditChanges = compare(Model, fields.filter((field) => row.changed(field)), (field) => row.previous(field), (field) => row.get(field));
  });
  on('afterUpdate', (row, options) => {
    const changes = row.auditChanges || {};
    row.auditChanges = null;
    if (!isOff(options) && Object.keys(changes).length) recordRow(entityType, row.get({ plain: true }), 'changed', changes, options);
  });
  on('afterCreate', (row, options) => {
    if (!isOff(options)) recordRow(entityType, row.get({ plain: true }), 'added', null, options);
  });
  on('afterDestroy', (row, options) => {
    if (!isOff(options)) recordRow(entityType, row.get({ plain: true }), 'deleted', null, options);
  });

  // Updating or deleting many rows at once runs no hooks for each row, so look them up first.
  const load = (options) => Model.findAll({ where: options.where, limit: BULK_LIMIT, transaction: options.transaction, raw: true, hooks: false });
  on('beforeBulkUpdate', async (options) => {
    if (isOff(options) || !fields.some((field) => field in (options.attributes || {}))) return;
    options.auditRows = await load(options);
  });
  on('afterBulkUpdate', (options) => {
    const values = options.attributes || {};
    // A value worked out in the database, like `amount + 5`, is not known here.
    const known = fields.filter((field) => field in values && !(values[field] && typeof values[field] === 'object' && !(values[field] instanceof Date)));
    (options.auditRows || []).forEach((row) => {
      const changes = compare(Model, known, (field) => row[field], (field) => values[field]);
      if (Object.keys(changes).length) recordRow(entityType, { ...row, ...values, id: row.id, tenantId: row.tenantId }, 'changed', changes, options);
    });
  });
  on('beforeBulkDestroy', async (options) => {
    // With individualHooks each row is recorded by afterDestroy.
    if (!isOff(options) && !options.individualHooks) options.auditRows = await load(options);
  });
  on('afterBulkDestroy', (options) => {
    (options.auditRows || []).forEach((row) => recordRow(entityType, row, 'deleted', null, options));
  });
};

const registerAuditTrail = () => {
  if (registered) return;
  registered = true;
  Object.entries(WATCHED).forEach(([entityType, spec]) => watch(entityType, spec));
};

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

const inputError = (message) => Object.assign(new Error(message), { statusCode: 400 });
const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const readDay = (value, name) => {
  if (!value) return null;
  const day = dayjs(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || day.format('YYYY-MM-DD') !== value) throw inputError(`${name} must be a date like 2026-12-31`);
  return day;
};

/** Changes that point at another record are shown by its name. */
const NAMED_FIELDS = { customerId: 'Customer', vendorId: 'Vendor', debitAccountId: 'Account', creditAccountId: 'Account' };

const addNames = async (tenantId, rows) => {
  const ids = {};
  const eachName = (visit) => rows.forEach((row) => Object.entries(row.changes || {}).forEach(([field, change]) => {
    if (NAMED_FIELDS[field]) visit(NAMED_FIELDS[field], change);
  }));
  eachName((model, change) => {
    ids[model] = ids[model] || new Set();
    [change.from, change.to].filter(isUuid).forEach((id) => ids[model].add(id));
  });
  const names = new Map();
  await Promise.all(Object.entries(ids).map(async ([model, set]) => {
    if (!set.size) return;
    const found = await models[model].findAll({ where: { tenantId, id: [...set] }, attributes: ['id', 'name'], raw: true });
    found.forEach((item) => names.set(item.id, item.name));
  }));
  eachName((model, change) => {
    ['from', 'to'].forEach((side) => {
      if (isUuid(change[side])) change[side] = names.get(change[side]) || 'Deleted record';
    });
  });
};

/** A journal entry's lines are saved after it, so its amount is read from the books. */
const addJournalAmounts = async (tenantId, rows) => {
  const ids = [...new Set(rows.filter((row) => row.entityType === 'journal' && row.entityId).map((row) => row.entityId))];
  if (!ids.length) return;
  const sums = await sequelize.query(
    `SELECT "journalEntryId" AS id, SUM(debit) AS amount FROM journal_entry_lines WHERE "tenantId" = :tenantId AND "journalEntryId" IN (:ids) GROUP BY 1`,
    { replacements: { tenantId, ids }, type: QueryTypes.SELECT }
  );
  const byId = new Map(sums.map((row) => [row.id, Number(row.amount)]));
  rows.forEach((row) => { if (row.entityType === 'journal') row.amount = byId.get(row.entityId) ?? null; });
};

/**
 * @param {{ type?, action?, userId?: string|'automatic', startDate?, endDate?, search?, page?, limit? }} query
 */
const getEvents = async (tenantId, { type, action, userId, startDate, endDate, search, page = 1, limit = 50 } = {}) => {
  if (type && !TYPES.includes(type)) throw inputError('Unknown kind of record');
  if (action && !ACTIONS.includes(action)) throw inputError('Unknown action');
  if (userId && userId !== 'automatic' && !isUuid(userId)) throw inputError('Unknown person');
  const from = readDay(startDate, 'startDate');
  const to = readDay(endDate, 'endDate');
  const size = Math.min(Math.max(1, parseInt(limit, 10) || 50), MAX_PAGE_SIZE);
  const number = Math.max(1, parseInt(page, 10) || 1);
  const text = String(search || '').trim().slice(0, 100).replace(/[\\%_]/g, '\\$&');

  const where = {
    tenantId,
    ...(type && { entityType: type }),
    ...(action && { action }),
    ...(userId && { userId: userId === 'automatic' ? null : userId }),
    ...((from || to) && { createdAt: { ...(from && { [Op.gte]: from.startOf('day').toDate() }), ...(to && { [Op.lte]: to.endOf('day').toDate() }) } }),
    ...(text && { [Op.or]: [{ label: { [Op.iLike]: `%${text}%` } }, { note: { [Op.iLike]: `%${text}%` } }] }),
  };
  const [{ count, rows: found }, people] = await Promise.all([
    models.AuditEvent.findAndCountAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: size, offset: (number - 1) * size, raw: true }),
    sequelize.query(
      `SELECT DISTINCT ON ("userId") "userId" AS id, COALESCE("userName", 'Unknown') AS name FROM audit_events
       WHERE "tenantId" = :tenantId AND "userId" IS NOT NULL ORDER BY "userId", "createdAt" DESC`,
      { replacements: { tenantId }, type: QueryTypes.SELECT }
    ),
  ]);
  const rows = found.map(({ tenantId: _tenantId, amount, ...row }) => ({ ...row, amount: amount === null ? null : Number(amount) }));
  await Promise.all([addNames(tenantId, rows), addJournalAmounts(tenantId, rows)]);
  return { count, rows, people: people.sort((a, b) => a.name.localeCompare(b.name)) };
};

module.exports = { registerAuditTrail, record, getEvents };
