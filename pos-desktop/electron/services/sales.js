/**
 * Selling. A sale takes today's prices from the database (not from the screen), lowers stock,
 * and gets the next receipt number. Sales are never deleted: the owner can void one, which puts
 * the stock back and leaves the sale in the list marked Voided.
 */
const { transaction, toMinor, fromMinor, newId, nowIso } = require('../db');
const { UserError, text, dayRange } = require('./common');
const { recordMovement } = require('./products');

const METHODS = new Set(['cash', 'mobile_money', 'card', 'pay_later']);
const MAX_LINES = 200;
const MAX_QUANTITY = 100000;
const QUICK_SALE_NAME = 'Quick sale';

/**
 * @param {{
 *   items: Array<{ productId?: string|null, quantity: number, unitPrice?: number, name?: string }>,
 *   paymentMethod: 'cash'|'mobile_money'|'card'|'pay_later',
 *   customerId?: string|null,
 *   cashGiven?: number|null,
 * }} input - a line without productId is a Quick sale for the amount typed
 */
function createSale(db, staffId, input, now = new Date()) {
  const items = Array.isArray(input?.items) ? input.items : [];
  const method = input?.paymentMethod;
  if (!items.length) throw new UserError('Add something to sell first.');
  if (items.length > MAX_LINES) throw new UserError('That is too many lines for one sale.');
  if (!METHODS.has(method)) throw new UserError('Pick how the customer is paying.');
  const customerId = input?.customerId ? String(input.customerId) : null;
  if (method === 'pay_later' && !customerId) throw new UserError('Pick the customer who will pay later.');

  return transaction(db, () => {
    if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id = ? AND active = 1').get(customerId)) {
      throw new UserError('That customer is no longer here.');
    }

    // Same product on two lines counts once against stock.
    const wanted = new Map();
    const lines = items.map((item) => {
      const quantity = Number(item?.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
        throw new UserError('Check the quantities.');
      }
      if (!item?.productId) {
        const unitPrice = toMinor(item?.unitPrice);
        if (!(unitPrice > 0)) throw new UserError('Enter the Quick sale amount.');
        return { productId: null, name: text(item?.name, 120) || QUICK_SALE_NAME, quantity, unitPrice, costPrice: null };
      }
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(String(item.productId));
      if (!product) throw new UserError('A product in this sale was removed. Take it out and try again.');
      if (product.track_stock) wanted.set(product.id, (wanted.get(product.id) || 0) + quantity);
      return {
        productId: product.id,
        name: product.name,
        quantity,
        unitPrice: product.selling_price,
        costPrice: product.cost_price,
        product,
      };
    });

    for (const [productId, quantity] of wanted) {
      const product = lines.find((line) => line.productId === productId).product;
      if (product.quantity < quantity) {
        throw new UserError(product.quantity <= 0
          ? `${product.name} is out of stock.`
          : `Only ${product.quantity} ${product.name} left.`);
      }
    }

    const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
    const total = subtotal;
    let cashGiven = null;
    let change = null;
    if (method === 'cash' && input?.cashGiven != null && input.cashGiven !== '') {
      cashGiven = toMinor(input.cashGiven);
      if (cashGiven < total) throw new UserError('The cash given is less than the total.');
      change = cashGiven - total;
    }
    const amountPaid = method === 'pay_later' ? 0 : total;

    const id = newId();
    const number = (db.prepare('SELECT MAX(number) AS n FROM sales').get().n || 0) + 1;
    const createdAt = now.toISOString();
    db.prepare(`INSERT INTO sales (id, number, created_at, staff_id, customer_id, subtotal, total, payment_method,
      amount_paid, cash_given, change_given) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, number, createdAt, staffId, customerId, subtotal, total, method, amountPaid, cashGiven, change);
    const insertItem = db.prepare(`INSERT INTO sale_items (id, sale_id, product_id, name, quantity, unit_price,
      cost_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const line of lines) {
      insertItem.run(newId(), id, line.productId, line.name, line.quantity, line.unitPrice, line.costPrice,
        line.unitPrice * line.quantity);
    }
    for (const [productId, quantity] of wanted) {
      db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = ? WHERE id = ?').run(quantity, createdAt, productId);
      recordMovement(db, { productId, change: -quantity, reason: 'sale', refId: id, staffId });
    }
    return getSale(db, id);
  });
}

function mapSale(row) {
  return {
    id: row.id,
    number: row.number,
    createdAt: row.created_at,
    staffId: row.staff_id,
    staffName: row.staff_name || '',
    customerId: row.customer_id,
    customerName: row.customer_name || '',
    subtotal: fromMinor(row.subtotal),
    total: fromMinor(row.total),
    paymentMethod: row.payment_method,
    amountPaid: fromMinor(row.amount_paid),
    cashGiven: fromMinor(row.cash_given),
    change: fromMinor(row.change_given),
    voided: row.status === 'voided',
    voidedAt: row.voided_at,
    voidReason: row.void_reason || '',
    itemCount: row.item_count ?? undefined,
  };
}

const SALE_SELECT = `SELECT s.*, st.name AS staff_name, c.name AS customer_name,
  (SELECT SUM(quantity) FROM sale_items i WHERE i.sale_id = s.id) AS item_count
  FROM sales s LEFT JOIN staff st ON st.id = s.staff_id LEFT JOIN customers c ON c.id = s.customer_id`;

function getSale(db, id) {
  const row = db.prepare(`${SALE_SELECT} WHERE s.id = ?`).get(String(id || ''));
  if (!row) throw new UserError('That sale could not be found.');
  const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid').all(row.id).map((item) => ({
    id: item.id,
    productId: item.product_id,
    name: item.name,
    quantity: item.quantity,
    unitPrice: fromMinor(item.unit_price),
    lineTotal: fromMinor(item.line_total),
  }));
  return { ...mapSale(row), items };
}

/**
 * Sales between two local dates, newest first, with the total of those not voided.
 * @param {{ fromDate: string, toDate: string, staffId?: string }} input - staffId limits to one cashier's sales
 */
function listSales(db, { fromDate, toDate, staffId = null }) {
  const { start, end } = dayRange(fromDate, toDate);
  const rows = db.prepare(`${SALE_SELECT} WHERE s.created_at >= ? AND s.created_at < ?
    ${staffId ? 'AND s.staff_id = ?' : ''} ORDER BY s.created_at DESC LIMIT 2000`)
    .all(...[start, end, staffId].filter((v) => v !== null));
  const sales = rows.map(mapSale);
  const kept = sales.filter((s) => !s.voided);
  return {
    sales,
    count: kept.length,
    total: fromMinor(kept.reduce((sum, s) => sum + toMinor(s.total), 0)),
  };
}

/** Owner only: cancels a sale, puts its stock back and clears what it added to a customer's debt. */
function voidSale(db, staffId, { id, reason }) {
  return transaction(db, () => {
    const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(String(id || ''));
    if (!sale) throw new UserError('That sale could not be found.');
    if (sale.status === 'voided') throw new UserError('This sale was already voided.');
    const now = nowIso();
    db.prepare("UPDATE sales SET status = 'voided', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?")
      .run(now, staffId, text(reason, 200) || null, sale.id);
    const items = db.prepare(`SELECT i.product_id, SUM(i.quantity) AS quantity FROM sale_items i
      JOIN products p ON p.id = i.product_id WHERE i.sale_id = ? AND p.track_stock = 1 GROUP BY i.product_id`).all(sale.id);
    for (const item of items) {
      db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(item.quantity, now, item.product_id);
      recordMovement(db, { productId: item.product_id, change: item.quantity, reason: 'void', refId: sale.id, staffId });
    }
    // If the customer had already paid this sale back, their balance goes below zero: the shop
    // owes them that money, and their page says so.
    return getSale(db, sale.id);
  });
}

module.exports = { createSale, getSale, listSales, voidSale, METHODS };
