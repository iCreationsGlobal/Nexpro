/**
 * Customers, and what they owe: the pay-later sales made to them, less what they have paid back.
 */
const { transaction, toMinor, fromMinor, newId, nowIso } = require('../db');
const { UserError, text, optionalText, phoneKey } = require('./common');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_METHODS = new Set(['cash', 'mobile_money', 'card']);

const BALANCE_SQL = `
  COALESCE((SELECT SUM(s.total - s.amount_paid) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0)
  - COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.customer_id = c.id), 0)`;

const mapCustomer = (row) => ({
  id: row.id,
  name: row.name,
  phone: row.phone || '',
  email: row.email || '',
  balance: fromMinor(row.balance ?? 0),
});

/** Customers A–Z with what each owes; those who owe come first when asked. */
function listCustomers(db, { owingFirst = false } = {}) {
  const rows = db.prepare(`SELECT c.*, (${BALANCE_SQL}) AS balance FROM customers c WHERE c.active = 1
    ORDER BY ${owingFirst ? 'balance > 0 DESC,' : ''} c.name COLLATE NOCASE`).all();
  return rows.map(mapCustomer);
}

function balanceOf(db, customerId) {
  const row = db.prepare(`SELECT (${BALANCE_SQL}) AS balance FROM customers c WHERE c.id = ?`).get(customerId);
  return row ? row.balance : 0;
}

/** One customer with their purchases and payments, newest first. */
function getCustomer(db, id) {
  const row = db.prepare(`SELECT c.*, (${BALANCE_SQL}) AS balance FROM customers c WHERE c.id = ?`).get(String(id || ''));
  if (!row) throw new UserError('That customer is no longer here.');
  const sales = db.prepare(`SELECT id, number, created_at, total, amount_paid, payment_method, status FROM sales
    WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100`).all(row.id).map((s) => ({
    id: s.id,
    number: s.number,
    createdAt: s.created_at,
    total: fromMinor(s.total),
    unpaid: s.status === 'completed' ? fromMinor(s.total - s.amount_paid) : 0,
    paymentMethod: s.payment_method,
    voided: s.status === 'voided',
  }));
  const payments = db.prepare(`SELECT id, amount, method, created_at FROM customer_payments WHERE customer_id = ?
    ORDER BY created_at DESC LIMIT 100`).all(row.id).map((p) => ({
    id: p.id,
    amount: fromMinor(p.amount),
    method: p.method,
    createdAt: p.created_at,
  }));
  return { ...mapCustomer(row), sales, payments };
}

/** Adding a number someone else already has says who has it. */
function checkPhoneFree(db, phone, exceptId) {
  const key = phoneKey(phone);
  if (!key) return;
  const others = db.prepare('SELECT id, name, phone FROM customers WHERE active = 1 AND id <> ? AND phone IS NOT NULL')
    .all(exceptId || '');
  const other = others.find((c) => phoneKey(c.phone) === key);
  if (other) throw new UserError(`${other.name} already has this number.`);
}

function saveCustomer(db, input) {
  const name = text(input?.name, 100);
  const phone = optionalText(input?.phone, 30);
  const email = optionalText(input?.email, 120);
  if (name.length < 2) throw new UserError("Enter the customer's name.");
  if (email && !EMAIL_PATTERN.test(email)) throw new UserError('That email does not look right.');
  return transaction(db, () => {
    checkPhoneFree(db, phone, input?.id);
    const now = nowIso();
    if (!input?.id) {
      const id = newId();
      db.prepare('INSERT INTO customers (id, name, phone, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, name, phone, email, now, now);
      return mapCustomer({ id, name, phone, email, balance: 0 });
    }
    const result = db.prepare('UPDATE customers SET name = ?, phone = ?, email = ?, updated_at = ? WHERE id = ? AND active = 1')
      .run(name, phone, email, now, String(input.id));
    if (!result.changes) throw new UserError('That customer is no longer here.');
    return mapCustomer({ id: input.id, name, phone, email, balance: balanceOf(db, input.id) });
  });
}

/** A customer paying back some or all of what they owe. */
function recordPayment(db, staffId, { customerId, amount, method }) {
  const paid = toMinor(amount);
  if (!(paid > 0)) throw new UserError('Enter the amount they paid.');
  if (!PAYMENT_METHODS.has(method)) throw new UserError('Pick how they paid.');
  return transaction(db, () => {
    const customer = db.prepare('SELECT id FROM customers WHERE id = ? AND active = 1').get(String(customerId || ''));
    if (!customer) throw new UserError('That customer is no longer here.');
    const owes = balanceOf(db, customer.id);
    if (owes <= 0) throw new UserError('This customer does not owe anything.');
    if (paid > owes) throw new UserError(`They only owe ₵ ${(owes / 100).toFixed(2)}.`);
    db.prepare('INSERT INTO customer_payments (id, customer_id, amount, method, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(newId(), customer.id, paid, method, staffId, nowIso());
    return { balance: fromMinor(owes - paid) };
  });
}

/** Customers are hidden, not deleted, so their sales keep their name. Not while they owe money. */
function removeCustomer(db, id) {
  const customer = db.prepare('SELECT id FROM customers WHERE id = ? AND active = 1').get(String(id || ''));
  if (!customer) throw new UserError('That customer is no longer here.');
  if (balanceOf(db, customer.id) > 0) throw new UserError('This customer still owes money.');
  db.prepare('UPDATE customers SET active = 0, updated_at = ? WHERE id = ?').run(nowIso(), customer.id);
}

module.exports = { listCustomers, getCustomer, saveCustomer, recordPayment, removeCustomer, balanceOf };
