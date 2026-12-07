/** Money spent running the shop, as in Simple Mode: what it was for, how much, which day. */
const { toMinor, fromMinor, newId, nowIso } = require('../db');
const { UserError, text, optionalText, localDate } = require('./common');

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const mapExpense = (row) => ({
  id: row.id,
  category: row.category,
  amount: fromMinor(row.amount),
  expenseDate: row.expense_date,
  description: row.description || '',
  createdAt: row.created_at,
});

function listExpenses(db, { fromDate, toDate }) {
  if (!DATE_PATTERN.test(fromDate || '') || !DATE_PATTERN.test(toDate || '')) throw new UserError('Pick the dates again.');
  const rows = db.prepare(`SELECT * FROM expenses WHERE removed_at IS NULL AND expense_date BETWEEN ? AND ?
    ORDER BY expense_date DESC, created_at DESC`).all(fromDate, toDate);
  const expenses = rows.map(mapExpense);
  return {
    expenses,
    count: expenses.length,
    total: fromMinor(rows.reduce((sum, row) => sum + row.amount, 0)),
  };
}

function saveExpense(db, staffId, input) {
  const category = text(input?.category, 60);
  const amount = toMinor(input?.amount);
  const expenseDate = String(input?.expenseDate || '');
  if (!category) throw new UserError('Tap what you spent money on.');
  if (!(amount > 0)) throw new UserError('Enter the amount you spent.');
  if (!DATE_PATTERN.test(expenseDate)) throw new UserError('Pick the date.');
  if (expenseDate > localDate()) throw new UserError('The date cannot be in the future.');
  const description = optionalText(input?.description, 200);
  const now = nowIso();
  if (!input?.id) {
    const id = newId();
    db.prepare(`INSERT INTO expenses (id, category, amount, expense_date, description, staff_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, category, amount, expenseDate, description, staffId, now, now);
    return mapExpense(db.prepare('SELECT * FROM expenses WHERE id = ?').get(id));
  }
  const result = db.prepare(`UPDATE expenses SET category = ?, amount = ?, expense_date = ?, description = ?, updated_at = ?
    WHERE id = ? AND removed_at IS NULL`).run(category, amount, expenseDate, description, now, String(input.id));
  if (!result.changes) throw new UserError('That expense is no longer here.');
  return mapExpense(db.prepare('SELECT * FROM expenses WHERE id = ?').get(String(input.id)));
}

function removeExpense(db, id) {
  const result = db.prepare('UPDATE expenses SET removed_at = ? WHERE id = ? AND removed_at IS NULL').run(nowIso(), String(id || ''));
  if (!result.changes) throw new UserError('That expense is no longer here.');
}

module.exports = { listExpenses, saveExpense, removeExpense };
