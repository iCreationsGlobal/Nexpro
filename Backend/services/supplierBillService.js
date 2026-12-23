/**
 * Supplier bills: what suppliers charged, what has been paid, and what is still owed.
 *
 * A bill's cost lines each keep an Expense, so they show in Expenses and on dashboards. Only the bill
 * posts to the books (see bookkeepingService.syncBill), so nothing counts twice.
 */
const crypto = require('crypto');
const { Op, QueryTypes } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const { SupplierBill, SupplierBillLine, SupplierPayment, Vendor, Expense, ExpenseActivity, User } = require('../models');
const bookkeepingService = require('./bookkeepingService');

const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank_transfer', 'check', 'credit_card', 'other'];
const LIVE = ['open', 'partial', 'paid'];
const UNPAID = ['open', 'partial'];
const MAX_AMOUNT = 99999999.99; // what an Expense can hold

const inputError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const text = (value, max) => String(value ?? '').trim().slice(0, max) || null;
const today = () => dayjs().format('YYYY-MM-DD');

const parseDay = (value, name) => {
  const day = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayjs(day).format('YYYY-MM-DD') !== day) throw inputError(`Choose the ${name}`);
  return day;
};
const parseAmount = (value, name) => {
  const amount = round2(value);
  if (!Number.isFinite(Number(value)) || amount <= 0) throw inputError(`Enter an amount above zero for ${name}`);
  if (amount > MAX_AMOUNT) throw inputError(`The amount for ${name} is too large`);
  return amount;
};
const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const balanceOf = (bill) => (bill.status === 'void' ? 0 : round2(bill.total - bill.amountPaid));
const statusOf = (total, paid) => {
  if (round2(paid) <= 0) return 'open';
  return round2(total - paid) <= 0 ? 'paid' : 'partial';
};

const present = (bill) => {
  const plain = bill.get ? bill.get({ plain: true }) : bill;
  const balance = balanceOf(plain);
  return {
    ...plain,
    total: round2(plain.total),
    amountPaid: round2(plain.amountPaid),
    balance,
    isOverdue: balance > 0 && plain.dueDate < today(),
  };
};

/** Post to the books now. A failure is not lost: the regular sweep and Books Check pick it up. */
const postToBooks = async (tenantId, billId, userId) => {
  try {
    await bookkeepingService.syncBill(tenantId, billId, { userId });
  } catch (error) {
    console.error(`[SupplierBills] bill ${billId} was not posted; the next sweep will retry:`, error?.message || error);
  }
};

// ---------------------------------------------------------------------------------------------
// Deliveries waiting for a bill
// ---------------------------------------------------------------------------------------------

/** Stock received that no live bill pays for yet, valued as it was posted to the books. */
const getUnbilledDeliveries = async (tenantId, { exceptBillId = null, reference = null, transaction } = {}) => {
  const { roles } = await bookkeepingService.resolveAccounts(tenantId);
  const rows = await sequelize.query(
    `SELECT e.reference, MIN(e."entryDate")::text AS date, SUM((e.metadata->>'movementCount')::int)::int AS items, SUM(l.credit - l.debit) AS value
     FROM journal_entries e
     JOIN journal_entry_lines l ON l."journalEntryId" = e.id AND l."accountId" = :clearing
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e.source = 'stock_movement'
       AND e.metadata->>'movementType' = 'receive' AND e.reference LIKE 'receive:%'
       ${reference ? 'AND e.reference = :reference' : ''}
       AND NOT EXISTS (
         SELECT 1 FROM supplier_bill_lines bl JOIN supplier_bills b ON b.id = bl."billId"
         WHERE bl."tenantId" = :tenantId AND bl."deliveryReference" = e.reference AND b.status <> 'void'
           ${exceptBillId ? 'AND b.id <> :exceptBillId' : ''})
     GROUP BY e.reference HAVING SUM(l.credit - l.debit) > 0
     ORDER BY MIN(e."entryDate") DESC, e.reference LIMIT 100`,
    { replacements: { tenantId, clearing: roles.stockClearing.id, exceptBillId, reference }, type: QueryTypes.SELECT, transaction },
  );
  return rows.map((row) => ({ ...row, value: round2(row.value) }));
};

// ---------------------------------------------------------------------------------------------
// Saving a bill
// ---------------------------------------------------------------------------------------------

const readLines = async (tenantId, input, { billId, transaction }) => {
  if (!Array.isArray(input) || !input.length) throw inputError('Add at least one line to the bill');
  if (input.length > 50) throw inputError('A bill can have up to 50 lines');
  const lines = [];
  for (const [index, line] of input.entries()) {
    const name = `line ${index + 1}`;
    const kind = line?.kind === 'stock' ? 'stock' : 'expense';
    const amount = parseAmount(line?.amount, name);
    const description = text(line.description, 1000);
    const base = { id: isUuid(line.id) ? line.id : null, kind, amount, description, position: index, category: null, deliveryReference: null, deliveryValue: null };
    if (kind === 'expense') {
      const category = text(line.category, 200);
      if (!category) throw inputError(`Choose a category for ${name}`);
      if (bookkeepingService.isStockPurchaseCategory(category)) throw inputError(`${name[0].toUpperCase()}${name.slice(1)} is for stock. Choose Stock instead of a category`);
      lines.push({ ...base, category });
    } else if (line.deliveryReference) {
      const reference = String(line.deliveryReference);
      if (lines.some((other) => other.deliveryReference === reference)) throw inputError('The same delivery is on this bill twice');
      // eslint-disable-next-line no-await-in-loop
      const [delivery] = await getUnbilledDeliveries(tenantId, { exceptBillId: billId, reference, transaction });
      if (!delivery) throw inputError('That delivery is already on another bill. Refresh and try again', 409);
      lines.push({ ...base, deliveryReference: reference, deliveryValue: delivery.value });
    } else {
      lines.push(base);
    }
  }
  return lines;
};

/** Bring the bill's lines, and the expense behind each cost line, in step with what was entered. */
const saveLines = async (bill, vendor, lines, { userId, transaction }) => {
  const { generateExpenseNumber } = require('../controllers/expenseController');
  const existing = await SupplierBillLine.findAll({ where: { billId: bill.id }, transaction });
  const byId = new Map(existing.map((line) => [line.id, line]));
  const isPaid = statusOf(bill.total, bill.amountPaid) === 'paid';

  for (const { id, ...values } of lines) {
    const current = id ? byId.get(id) : null;
    if (current) byId.delete(id);
    let expenseId = values.kind === 'expense' ? current?.expenseId || null : null;
    if (values.kind === 'expense') {
      const fields = {
        vendorId: bill.vendorId,
        category: values.category,
        amount: values.amount,
        description: `${values.description || values.category} (${bill.billNumber}, ${vendor.name})`,
        expenseDate: bill.billDate,
        status: isPaid ? 'paid' : 'pending',
      };
      // eslint-disable-next-line no-await-in-loop
      const expense = expenseId ? await Expense.findOne({ where: { id: expenseId, tenantId: bill.tenantId }, transaction }) : null;
      if (expense) {
        // eslint-disable-next-line no-await-in-loop
        await expense.update(fields, { transaction });
      } else {
        // eslint-disable-next-line no-await-in-loop
        const created = await Expense.create({
          ...fields,
          tenantId: bill.tenantId,
          shopId: bill.shopId,
          studioLocationId: bill.studioLocationId,
          // eslint-disable-next-line no-await-in-loop
          expenseNumber: await generateExpenseNumber(bill.tenantId, transaction),
          approvalStatus: 'approved',
          submittedBy: userId,
          approvedBy: userId,
          approvedAt: new Date(),
        }, { transaction });
        expenseId = created.id;
      }
    }
    if (current?.expenseId && current.expenseId !== expenseId) {
      // eslint-disable-next-line no-await-in-loop
      await removeExpense(bill.tenantId, current, transaction);
    }
    const row = { ...values, expenseId };
    // eslint-disable-next-line no-await-in-loop
    if (current) await current.update(row, { transaction });
    // eslint-disable-next-line no-await-in-loop
    else await SupplierBillLine.create({ ...row, tenantId: bill.tenantId, billId: bill.id }, { transaction });
  }
  for (const line of byId.values()) {
    // eslint-disable-next-line no-await-in-loop
    if (line.expenseId) await removeExpense(bill.tenantId, line, transaction);
    // eslint-disable-next-line no-await-in-loop
    await line.destroy({ transaction });
  }
};

/** Only ever called for an expense the bill itself made. */
async function removeExpense(tenantId, line, transaction) {
  const { expenseId } = line;
  await line.update({ expenseId: null }, { transaction });
  await ExpenseActivity.destroy({ where: { tenantId, expenseId }, transaction });
  await Expense.destroy({ where: { tenantId, id: expenseId }, transaction });
}

const setExpenses = async (bill, values, transaction) => {
  const lines = await SupplierBillLine.findAll({ where: { billId: bill.id, expenseId: { [Op.ne]: null } }, attributes: ['expenseId'], transaction });
  if (!lines.length) return;
  await Expense.update(values, { where: { tenantId: bill.tenantId, id: lines.map((line) => line.expenseId) }, transaction });
};

/** One change to a workspace's bills at a time, so numbers are not reused and nothing is paid or billed twice. */
const changeBills = (tenantId, task) =>
  sequelize.transaction(async (transaction) => {
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('supplier_bills'), hashtext(:tenantId))", {
      replacements: { tenantId }, type: QueryTypes.SELECT, transaction,
    });
    return task(transaction);
  });

const nextBillNumber = async (tenantId, transaction) => {
  const [row] = await sequelize.query(
    `SELECT COALESCE(MAX(SUBSTRING("billNumber" FROM 6)::int), 0) + 1 AS next FROM supplier_bills
     WHERE "tenantId" = :tenantId AND "billNumber" ~ '^BILL-[0-9]{1,9}$'`,
    { replacements: { tenantId }, type: QueryTypes.SELECT, transaction },
  );
  return `BILL-${String(row.next).padStart(4, '0')}`;
};

const findBill = async (tenantId, id, scope = {}, options = {}) => {
  const bill = isUuid(id) ? await SupplierBill.findOne({ where: { ...scope, tenantId, id }, ...options }) : null;
  if (!bill) throw inputError('Bill not found', 404);
  return bill;
};

const readHeader = async (tenantId, input, { bill = null, vendorScope = {}, transaction }) => {
  const vendor = isUuid(input.vendorId)
    ? await Vendor.findOne({ where: { ...vendorScope, tenantId, id: input.vendorId }, transaction })
    : null;
  if (!vendor) throw inputError('Choose a supplier');
  const billDate = parseDay(input.billDate, 'bill date');
  const dueDate = input.dueDate ? parseDay(input.dueDate, 'due date') : billDate;
  if (dueDate < billDate) throw inputError('The due date is before the bill date');
  const supplierReference = text(input.supplierReference, 100);
  if (supplierReference) {
    const same = await SupplierBill.findOne({
      where: {
        tenantId, vendorId: vendor.id, status: LIVE, ...(bill ? { id: { [Op.ne]: bill.id } } : {}),
        [Op.and]: [sequelize.where(sequelize.fn('LOWER', sequelize.col('supplierReference')), supplierReference.toLowerCase())],
      },
      transaction,
    });
    if (same) throw inputError(`${vendor.name}'s invoice ${supplierReference} is already entered as ${same.billNumber}`, 409);
  }
  return { vendor, values: { vendorId: vendor.id, billDate, dueDate, supplierReference, notes: text(input.notes, 2000) } };
};

/**
 * @param {string} tenantId
 * @param {{ vendorId, billDate, dueDate?, supplierReference?, notes?, lines: object[] }} input
 * @param {{ userId?: string, branch?: object, vendorScope?: object }} context
 */
const createBill = async (tenantId, input, { userId = null, branch = {}, vendorScope = {} } = {}) => {
  const id = await changeBills(tenantId, async (transaction) => {
    const { vendor, values } = await readHeader(tenantId, input, { vendorScope, transaction });
    const lines = await readLines(tenantId, input.lines, { transaction });
    const bill = await SupplierBill.create({
      ...values,
      tenantId,
      shopId: branch.shopId || null,
      studioLocationId: branch.studioLocationId || null,
      billNumber: await nextBillNumber(tenantId, transaction),
      total: round2(lines.reduce((sum, line) => sum + line.amount, 0)),
      createdBy: userId,
    }, { transaction });
    await saveLines(bill, vendor, lines.map((line) => ({ ...line, id: null })), { userId, transaction });
    return bill.id;
  });
  await postToBooks(tenantId, id, userId);
  return getBill(tenantId, id);
};

const updateBill = async (tenantId, id, input, { userId = null, scope = {}, vendorScope = {} } = {}) => {
  await changeBills(tenantId, async (transaction) => {
    const bill = await findBill(tenantId, id, scope, { transaction });
    if (bill.status === 'void') throw inputError('This bill was cancelled and cannot be changed');
    const { vendor, values } = await readHeader(tenantId, input, { bill, vendorScope, transaction });
    const paid = round2(bill.amountPaid);
    if (vendor.id !== bill.vendorId && paid > 0) throw inputError('This bill has payments. Remove them before changing the supplier');
    const lines = await readLines(tenantId, input.lines, { billId: bill.id, transaction });
    const total = round2(lines.reduce((sum, line) => sum + line.amount, 0));
    if (total < paid) throw inputError('The bill cannot be less than what has already been paid on it');
    await bill.update({ ...values, total, status: statusOf(total, paid) }, { transaction });
    await saveLines(bill, vendor, lines, { userId, transaction });
  });
  await postToBooks(tenantId, id, userId);
  return getBill(tenantId, id);
};

const voidBill = async (tenantId, id, { userId = null, scope = {} } = {}) => {
  await changeBills(tenantId, async (transaction) => {
    const bill = await findBill(tenantId, id, scope, { transaction });
    if (bill.status === 'void') return;
    if (round2(bill.amountPaid) > 0) throw inputError('This bill has payments. Remove them before cancelling it');
    await bill.update({ status: 'void' }, { transaction });
    await setExpenses(bill, { isArchived: true }, transaction);
  });
  await postToBooks(tenantId, id, userId);
  return getBill(tenantId, id);
};

// ---------------------------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------------------------

/** Set what has been paid from the payments themselves, and mark the bill's expenses to match. */
const refreshPaid = async (bill, transaction) => {
  const paid = round2(await SupplierPayment.sum('amount', { where: { billId: bill.id, status: 'completed' }, transaction }));
  const status = statusOf(bill.total, paid);
  await bill.update({ amountPaid: paid, status }, { transaction });
  await setExpenses(bill, { status: status === 'paid' ? 'paid' : 'pending' }, transaction);
};

/** Pay one or more bills from one supplier. */
const payBills = async (tenantId, input, { userId = null, scope = {} } = {}) => {
  const allocations = Array.isArray(input.allocations) ? input.allocations.filter((item) => Number(item?.amount) !== 0) : [];
  if (!allocations.length) throw inputError('Enter an amount for at least one bill');
  if (new Set(allocations.map((item) => item.billId)).size !== allocations.length) throw inputError('A bill is listed twice');
  const paymentDate = parseDay(input.paymentDate, 'payment date');
  if (paymentDate > today()) throw inputError('The payment date is in the future');
  const paymentMethod = input.paymentMethod || 'cash';
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw inputError('Choose how it was paid');
  const batchId = crypto.randomUUID();

  await changeBills(tenantId, async (transaction) => {
    let vendorId = null;
    for (const item of allocations) {
      // eslint-disable-next-line no-await-in-loop
      const bill = await findBill(tenantId, item.billId, scope, { transaction });
      if (vendorId && vendorId !== bill.vendorId) throw inputError('Pay one supplier at a time');
      vendorId = bill.vendorId;
      const amount = parseAmount(item.amount, bill.billNumber);
      const balance = balanceOf(bill);
      if (balance <= 0) throw inputError(`${bill.billNumber} has nothing left to pay`);
      if (amount > balance) throw inputError(`${bill.billNumber} only has ${balance.toFixed(2)} left to pay`);
      // eslint-disable-next-line no-await-in-loop
      await SupplierPayment.create({
        tenantId, billId: bill.id, vendorId, batchId, amount, paymentDate, paymentMethod, reference: text(input.reference, 100), createdBy: userId,
      }, { transaction });
      // eslint-disable-next-line no-await-in-loop
      await refreshPaid(bill, transaction);
    }
  });
  for (const item of allocations) {
    // eslint-disable-next-line no-await-in-loop
    await postToBooks(tenantId, item.billId, userId);
  }
  return { batchId, bills: allocations.length, total: round2(allocations.reduce((sum, item) => sum + Number(item.amount), 0)) };
};

/** Take back a payment entered by mistake. */
const voidPayment = async (tenantId, paymentId, { userId = null, scope = {} } = {}) => {
  const billId = await changeBills(tenantId, async (transaction) => {
    const payment = isUuid(paymentId) ? await SupplierPayment.findOne({ where: { tenantId, id: paymentId }, transaction }) : null;
    if (!payment) throw inputError('Payment not found', 404);
    const bill = await findBill(tenantId, payment.billId, scope, { transaction });
    if (payment.status !== 'void') {
      await payment.update({ status: 'void' }, { transaction });
      await refreshPaid(bill, transaction);
    }
    return bill.id;
  });
  await postToBooks(tenantId, billId, userId);
  return getBill(tenantId, billId);
};

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

async function getBill(tenantId, id, { scope = {} } = {}) {
  const bill = await findBill(tenantId, id, scope, {
    include: [
      { model: Vendor, as: 'vendor', attributes: ['id', 'name', 'company', 'phone'] },
      { model: SupplierBillLine, as: 'lines' },
      { model: SupplierPayment, as: 'payments', include: [{ model: User, as: 'creator', attributes: ['id', 'name'] }] },
      { model: User, as: 'creator', attributes: ['id', 'name'] },
    ],
    order: [
      [{ model: SupplierBillLine, as: 'lines' }, 'position', 'ASC'],
      [{ model: SupplierPayment, as: 'payments' }, 'paymentDate', 'ASC'],
      [{ model: SupplierPayment, as: 'payments' }, 'createdAt', 'ASC'],
    ],
  });
  return present(bill);
}

const STATUS_FILTERS = {
  unpaid: () => ({ status: UNPAID }),
  overdue: () => ({ status: UNPAID, dueDate: { [Op.lt]: today() } }),
  paid: () => ({ status: 'paid' }),
  void: () => ({ status: 'void' }),
  all: () => ({}),
};

const listBills = async (tenantId, { status = 'unpaid', vendorId, search } = {}, { limit = 20, offset = 0, scope = {} } = {}) => {
  const where = { ...scope, tenantId, ...(STATUS_FILTERS[status] || STATUS_FILTERS.unpaid)() };
  if (vendorId) {
    if (!isUuid(vendorId)) throw inputError('Choose a supplier');
    where.vendorId = vendorId;
  }
  const term = text(search, 100);
  if (term) {
    const like = { [Op.iLike]: `%${term.replace(/[\\%_]/g, '\\$&')}%` };
    where[Op.and] = [...(where[Op.and] ? [].concat(where[Op.and]) : []), { [Op.or]: [{ billNumber: like }, { supplierReference: like }, { '$vendor.name$': like }] }];
  }
  const { rows, count } = await SupplierBill.findAndCountAll({
    where,
    include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'name'] }],
    order: ['unpaid', 'overdue'].includes(status) ? [['dueDate', 'ASC'], ['billNumber', 'ASC']] : [['billDate', 'DESC'], ['billNumber', 'DESC']],
    limit,
    offset,
  });
  return { rows: rows.map(present), count };
};

const BUCKETS = ['notDue', 'days1to30', 'days31to60', 'days61to90', 'over90'];
const bucketOf = (dueDate, asAt) => {
  const late = dayjs(asAt).diff(dayjs(dueDate), 'day');
  if (late <= 0) return 'notDue';
  if (late <= 30) return 'days1to30';
  if (late <= 60) return 'days31to60';
  return late <= 90 ? 'days61to90' : 'over90';
};
const emptyBuckets = () => Object.fromEntries([...BUCKETS, 'total'].map((key) => [key, 0]));

/** What is owed now, by supplier and by how late it is. */
const getSummary = async (tenantId, { scope = {} } = {}) => {
  const [bills, expenses] = await Promise.all([
    SupplierBill.findAll({ where: { ...scope, tenantId, status: UNPAID }, include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'name'] }] }),
    Expense.findAll({
      attributes: [[sequelize.fn('COUNT', sequelize.col('id')), 'count'], [sequelize.fn('SUM', sequelize.col('amount')), 'total']],
      where: {
        ...scope, tenantId, approvalStatus: 'approved', isArchived: false, status: { [Op.ne]: 'paid' },
        [Op.and]: [
          ...(scope[Op.and] ? [].concat(scope[Op.and]) : []),
          sequelize.literal('NOT EXISTS (SELECT 1 FROM supplier_bill_lines bl WHERE bl."expenseId" = "Expense".id)'),
        ],
      },
      raw: true,
    }),
  ]);
  const totals = { ...emptyBuckets(), bills: bills.length };
  const suppliers = new Map();
  const asAt = today();
  const nextWeek = dayjs(asAt).add(7, 'day').format('YYYY-MM-DD');
  let dueSoon = 0;
  bills.forEach((bill) => {
    const balance = balanceOf(bill);
    const bucket = bucketOf(bill.dueDate, asAt);
    if (!suppliers.has(bill.vendorId)) suppliers.set(bill.vendorId, { vendorId: bill.vendorId, name: bill.vendor?.name || 'Supplier', bills: 0, ...emptyBuckets() });
    const supplier = suppliers.get(bill.vendorId);
    supplier.bills += 1;
    [supplier, totals].forEach((row) => {
      row[bucket] = round2(row[bucket] + balance);
      row.total = round2(row.total + balance);
    });
    if (bill.dueDate >= asAt && bill.dueDate <= nextWeek) dueSoon = round2(dueSoon + balance);
  });
  return {
    asAt,
    owed: totals.total,
    overdue: round2(totals.total - totals.notDue),
    dueSoon,
    totals,
    suppliers: [...suppliers.values()].sort((a, b) => b.total - a.total),
    unpaidExpenses: { count: Number(expenses[0]?.count || 0), total: round2(expenses[0]?.total) },
  };
};

/** Everything between the business and one supplier, oldest first, with a running balance of what is owed. */
const getStatement = async (tenantId, vendorId, { startDate, endDate } = {}, { scope = {}, vendorScope = {} } = {}) => {
  const from = parseDay(startDate, 'start date');
  const to = parseDay(endDate, 'end date');
  if (to < from) throw inputError('The end date is before the start date');
  const vendor = isUuid(vendorId) ? await Vendor.findOne({ where: { ...vendorScope, tenantId, id: vendorId }, attributes: ['id', 'name', 'company', 'phone', 'email', 'address'] }) : null;
  if (!vendor) throw inputError('Supplier not found', 404);
  const bills = await SupplierBill.findAll({ where: { ...scope, tenantId, vendorId, status: LIVE }, raw: true });
  const billById = new Map(bills.map((bill) => [bill.id, bill]));
  const payments = bills.length
    ? await SupplierPayment.findAll({ where: { tenantId, billId: [...billById.keys()], status: 'completed' }, raw: true })
    : [];
  const all = [
    ...bills.map((bill) => ({
      id: bill.id, billId: bill.id, type: 'bill', date: bill.billDate, order: 0, number: bill.billNumber,
      reference: bill.supplierReference, billed: round2(bill.total), paid: 0,
    })),
    ...payments.map((payment) => ({
      id: payment.id, billId: payment.billId, type: 'payment', date: payment.paymentDate, order: 1, number: billById.get(payment.billId).billNumber,
      reference: payment.reference, paymentMethod: payment.paymentMethod, billed: 0, paid: round2(payment.amount),
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.number.localeCompare(b.number));

  const opening = round2(all.filter((row) => row.date < from).reduce((sum, row) => sum + row.billed - row.paid, 0));
  let balance = opening;
  const rows = all
    .filter((row) => row.date >= from && row.date <= to)
    .map(({ order, ...row }) => {
      balance = round2(balance + row.billed - row.paid);
      return { ...row, balance };
    });
  const sum = (field) => round2(rows.reduce((total, row) => total + row[field], 0));
  return { vendor, startDate: from, endDate: to, opening, billed: sum('billed'), paid: sum('paid'), closing: balance, rows };
};

/** The bill an expense belongs to, if any. Such an expense is changed from its bill. */
const findBillOfExpense = async (tenantId, expenseId) => {
  const line = await SupplierBillLine.findOne({ where: { tenantId, expenseId }, attributes: ['billId'] });
  return line ? SupplierBill.findOne({ where: { tenantId, id: line.billId }, attributes: ['id', 'billNumber'] }) : null;
};

module.exports = {
  PAYMENT_METHODS,
  createBill,
  updateBill,
  voidBill,
  payBills,
  voidPayment,
  getBill,
  listBills,
  getSummary,
  getStatement,
  getUnbilledDeliveries,
  findBillOfExpense,
};
