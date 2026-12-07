/**
 * The figures the dashboard, Reports and the end-of-day slip show. Profit is worked out as in
 * ABS: sales, less what the goods sold cost (where a cost was entered), less expenses.
 */
const { fromMinor } = require('../db');
const { dayRange } = require('./common');
const { lowStock } = require('./products');

const METHODS = ['cash', 'mobile_money', 'card', 'pay_later'];

/**
 * @param {{ fromDate: string, toDate: string }} range - local dates, both included
 */
function summary(db, { fromDate, toDate }) {
  const { start, end } = dayRange(fromDate, toDate);

  const sales = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total FROM sales
    WHERE status = 'completed' AND created_at >= ? AND created_at < ?`).get(start, end);
  const voided = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total FROM sales
    WHERE status = 'voided' AND created_at >= ? AND created_at < ?`).get(start, end);

  const byMethodRows = db.prepare(`SELECT payment_method AS method, COUNT(*) AS count, SUM(total) AS total FROM sales
    WHERE status = 'completed' AND created_at >= ? AND created_at < ? GROUP BY payment_method`).all(start, end);
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, { count: 0, total: 0 }]));
  for (const row of byMethodRows) byMethod[row.method] = { count: row.count, total: fromMinor(row.total) };

  const paymentsRows = db.prepare(`SELECT method, COUNT(*) AS count, SUM(amount) AS total FROM customer_payments
    WHERE created_at >= ? AND created_at < ? GROUP BY method`).all(start, end);
  const debtPaid = Object.fromEntries(['cash', 'mobile_money', 'card'].map((m) => [m, 0]));
  for (const row of paymentsRows) debtPaid[row.method] = fromMinor(row.total);

  const cost = db.prepare(`SELECT COALESCE(SUM(i.cost_price * i.quantity), 0) AS cost,
    COALESCE(SUM(CASE WHEN i.product_id IS NOT NULL AND i.cost_price IS NULL THEN i.line_total ELSE 0 END), 0) AS without_cost
    FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?`).get(start, end);

  const expenses = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
    WHERE removed_at IS NULL AND expense_date BETWEEN ? AND ?`).get(fromDate, toDate);
  const byCategory = db.prepare(`SELECT category, SUM(amount) AS total FROM expenses
    WHERE removed_at IS NULL AND expense_date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`).all(fromDate, toDate)
    .map((row) => ({ category: row.category, amount: fromMinor(row.total) }));

  const topProducts = db.prepare(`SELECT COALESCE(i.product_id, '') AS product_id, i.name, SUM(i.quantity) AS quantity,
    SUM(i.line_total) AS total FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ? AND i.product_id IS NOT NULL
    GROUP BY i.product_id ORDER BY quantity DESC, total DESC LIMIT 5`).all(start, end)
    .map((row) => ({ productId: row.product_id, name: row.name, quantity: row.quantity, total: fromMinor(row.total) }));

  const byStaff = db.prepare(`SELECT st.name, COUNT(*) AS count, SUM(s.total) AS total FROM sales s
    JOIN staff st ON st.id = s.staff_id WHERE s.status = 'completed' AND s.created_at >= ? AND s.created_at < ?
    GROUP BY s.staff_id ORDER BY total DESC`).all(start, end)
    .map((row) => ({ name: row.name, count: row.count, total: fromMinor(row.total) }));

  const revenue = sales.total;
  const profit = revenue - cost.cost - expenses.total;
  return {
    fromDate,
    toDate,
    salesCount: sales.count,
    revenue: fromMinor(revenue),
    costOfGoods: fromMinor(cost.cost),
    /** Sales of products with no cost entered; profit counts them as if they cost nothing. */
    salesWithoutCost: fromMinor(cost.without_cost),
    expenses: fromMinor(expenses.total),
    profit: fromMinor(profit),
    voidedCount: voided.count,
    voidedTotal: fromMinor(voided.total),
    byMethod,
    debtPaid,
    /** Cash that should be in the drawer from this period: cash sales and cash paid on debts. */
    cashIn: fromMinor(Math.round((byMethod.cash.total + debtPaid.cash) * 100)),
    byCategory,
    topProducts,
    byStaff,
  };
}

/** Dashboard: the period's totals and what is running low. */
function dashboard(db, range) {
  return { ...summary(db, range), lowStock: lowStock(db, 8) };
}

module.exports = { summary, dashboard };
