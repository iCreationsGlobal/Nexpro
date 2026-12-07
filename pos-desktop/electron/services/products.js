/**
 * Products and their stock. Pictures are kept inside the database (small JPEGs made on the
 * screen before saving), so one backup file holds everything.
 */
const { transaction, toMinor, fromMinor, newId, nowIso } = require('../db');
const { UserError, text, optionalText } = require('./common');

const MAX_IMAGE_BYTES = 1024 * 1024;

function mapProduct(row) {
  return {
    id: row.id,
    name: row.name,
    barcode: row.barcode || '',
    sku: row.sku || '',
    category: row.category || '',
    sellingPrice: fromMinor(row.selling_price),
    costPrice: fromMinor(row.cost_price),
    quantity: row.quantity,
    reorderLevel: row.reorder_level,
    trackStock: Boolean(row.track_stock),
    imageUrl: row.image_version ? `absimg://product/${row.id}?v=${row.image_version}` : null,
    active: Boolean(row.active),
  };
}

/** Every active product, A–Z. The screens search this list as you type. */
function listProducts(db) {
  return db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY name COLLATE NOCASE').all().map(mapProduct);
}

function getProduct(db, id) {
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(String(id || ''));
  if (!row) throw new UserError('That product is no longer here.');
  return mapProduct(row);
}

/** What a barcode scanner typed: the product with that barcode or SKU. */
function findByCode(db, code) {
  const value = text(code, 80);
  if (!value) return null;
  const row = db.prepare(`SELECT * FROM products WHERE active = 1 AND (barcode = ? OR (sku <> '' AND sku = ?))
    ORDER BY updated_at DESC LIMIT 1`).get(value, value);
  return row ? mapProduct(row) : null;
}

function recordMovement(db, { productId, change, reason, refId = null, staffId = null }) {
  if (!change) return;
  db.prepare(`INSERT INTO stock_movements (id, product_id, change, reason, ref_id, staff_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newId(), productId, change, reason, refId, staffId, nowIso());
}

function wholeNumber(value, label) {
  if (value === '' || value == null) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
}

function money(value, label, { optional = false } = {}) {
  if (optional && (value === '' || value == null)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`Enter the ${label}.`);
  return toMinor(n);
}

function checkBarcodeFree(db, barcode, exceptId) {
  if (!barcode) return;
  const other = db.prepare('SELECT name FROM products WHERE active = 1 AND barcode = ? AND id <> ?').get(barcode, exceptId || '');
  if (other) throw new UserError(`That barcode is already used by ${other.name}.`);
}

/**
 * Add or change a product. Changing "How many do you have?" is recorded as a stock adjustment.
 * When editing, a field that is left out keeps its value (a blank quantity keeps the stock too).
 * @param {{ id?: string, name: string, sellingPrice: number, costPrice?: number|'', quantity?: number,
 *   reorderLevel?: number, barcode?: string, sku?: string, category?: string, trackStock?: boolean }} input
 */
function saveProduct(db, staffId, input) {
  return transaction(db, () => {
    const existing = input?.id ? db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(String(input.id)) : null;
    if (input?.id && !existing) throw new UserError('That product is no longer here.');
    const given = (key) => input?.[key] !== undefined;
    const name = text(input?.name, 120);
    if (name.length < 2) throw new UserError('Enter the product name.');
    const values = {
      name,
      barcode: given('barcode') || !existing ? optionalText(input?.barcode, 80) : existing.barcode,
      sku: given('sku') || !existing ? optionalText(input?.sku, 80) : existing.sku,
      category: given('category') || !existing ? optionalText(input?.category, 80) : existing.category,
      selling_price: given('sellingPrice') || !existing ? money(input?.sellingPrice, 'selling price') : existing.selling_price,
      cost_price: given('costPrice') || !existing ? money(input?.costPrice, 'cost', { optional: true }) : existing.cost_price,
      quantity: input?.quantity === undefined || input?.quantity === ''
        ? (existing ? existing.quantity : 0)
        : wholeNumber(input.quantity, 'How many you have'),
      reorder_level: given('reorderLevel') || !existing ? wholeNumber(input?.reorderLevel, 'Low stock level') : existing.reorder_level,
      track_stock: given('trackStock') || !existing ? (input?.trackStock === false ? 0 : 1) : existing.track_stock,
    };
    checkBarcodeFree(db, values.barcode, existing?.id);
    const now = nowIso();
    if (!existing) {
      const id = newId();
      db.prepare(`INSERT INTO products (id, name, barcode, sku, category, selling_price, cost_price, quantity,
        reorder_level, track_stock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, values.name, values.barcode, values.sku, values.category, values.selling_price, values.cost_price,
          values.quantity, values.reorder_level, values.track_stock, now, now);
      recordMovement(db, { productId: id, change: values.quantity, reason: 'opening', staffId });
      return getProduct(db, id);
    }
    db.prepare(`UPDATE products SET name = ?, barcode = ?, sku = ?, category = ?, selling_price = ?, cost_price = ?,
      quantity = ?, reorder_level = ?, track_stock = ?, updated_at = ? WHERE id = ?`)
      .run(values.name, values.barcode, values.sku, values.category, values.selling_price, values.cost_price,
        values.quantity, values.reorder_level, values.track_stock, now, existing.id);
    recordMovement(db, { productId: existing.id, change: values.quantity - existing.quantity, reason: 'adjust', staffId });
    return getProduct(db, existing.id);
  });
}

/** "Add stock received": adds to what is there. */
function addStock(db, staffId, { id, quantity }) {
  const amount = wholeNumber(quantity, 'Quantity');
  if (amount <= 0) throw new UserError('Enter how many came in.');
  return transaction(db, () => {
    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(String(id || ''));
    if (!existing) throw new UserError('That product is no longer here.');
    db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(amount, nowIso(), existing.id);
    recordMovement(db, { productId: existing.id, change: amount, reason: 'restock', staffId });
    return getProduct(db, existing.id);
  });
}

/** Removed products are hidden, not deleted, so old receipts still show them. */
function removeProduct(db, id) {
  const result = db.prepare('UPDATE products SET active = 0, barcode = NULL, updated_at = ? WHERE id = ? AND active = 1')
    .run(nowIso(), String(id || ''));
  if (!result.changes) throw new UserError('That product is no longer here.');
}

/** @param {{ mime: string, base64: string } | null} image - null removes the picture */
function setImage(db, id, image) {
  return transaction(db, () => {
    const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(String(id || ''));
    if (!existing) throw new UserError('That product is no longer here.');
    if (!image) {
      db.prepare('DELETE FROM product_images WHERE product_id = ?').run(existing.id);
      db.prepare('UPDATE products SET image_version = 0, updated_at = ? WHERE id = ?').run(nowIso(), existing.id);
      return getProduct(db, existing.id);
    }
    if (!/^image\/(jpeg|png|webp)$/.test(image.mime || '')) throw new UserError('Use a JPG, PNG or WebP picture.');
    const data = Buffer.from(String(image.base64 || ''), 'base64');
    if (!data.length) throw new UserError('That picture could not be read.');
    if (data.length > MAX_IMAGE_BYTES) throw new UserError('That picture is too big.');
    db.prepare(`INSERT INTO product_images (product_id, mime, data) VALUES (?, ?, ?)
      ON CONFLICT (product_id) DO UPDATE SET mime = excluded.mime, data = excluded.data`).run(existing.id, image.mime, data);
    db.prepare('UPDATE products SET image_version = image_version + 1, updated_at = ? WHERE id = ?').run(nowIso(), existing.id);
    return getProduct(db, existing.id);
  });
}

function getImage(db, id) {
  return db.prepare('SELECT mime, data FROM product_images WHERE product_id = ?').get(String(id || '')) || null;
}

/** Products at or under their low-stock level, or out of stock. */
function lowStock(db, limit = 20) {
  return db.prepare(`SELECT * FROM products WHERE active = 1 AND track_stock = 1
    AND (quantity <= 0 OR (reorder_level > 0 AND quantity <= reorder_level))
    ORDER BY quantity, name COLLATE NOCASE LIMIT ?`).all(limit).map(mapProduct);
}

module.exports = {
  mapProduct,
  listProducts,
  getProduct,
  findByCode,
  saveProduct,
  addStock,
  removeProduct,
  setImage,
  getImage,
  lowStock,
  recordMovement,
  wholeNumber,
};
