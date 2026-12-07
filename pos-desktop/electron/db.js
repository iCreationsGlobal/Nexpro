/**
 * The shop's database: one SQLite file on this computer (Electron's built-in node:sqlite, so
 * nothing native to compile). Money is stored in pesewas (whole numbers) so totals never drift;
 * the screens send and receive cedis.
 */
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

const APP_MARK = 'abs-pos';

/**
 * Each entry upgrades the database by one version. Never edit one that has shipped: add another.
 * Every record has a permanent random id and sales are never changed in place (a void is marked,
 * not deleted), so a later "Connect to ABS" can upload the history as it happened.
 */
const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE staff (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'cashier')),
    pin_hash TEXT NOT NULL,
    pin_salt TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    barcode TEXT,
    sku TEXT,
    category TEXT,
    selling_price INTEGER NOT NULL DEFAULT 0,
    cost_price INTEGER,
    quantity INTEGER NOT NULL DEFAULT 0,
    reorder_level INTEGER NOT NULL DEFAULT 0,
    track_stock INTEGER NOT NULL DEFAULT 1,
    image_version INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX products_barcode ON products (barcode);
  CREATE INDEX products_name ON products (name COLLATE NOCASE);

  CREATE TABLE product_images (
    product_id TEXT PRIMARY KEY REFERENCES products (id),
    mime TEXT NOT NULL,
    data BLOB NOT NULL
  );

  CREATE TABLE customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX customers_name ON customers (name COLLATE NOCASE);

  CREATE TABLE sales (
    id TEXT PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    staff_id TEXT NOT NULL REFERENCES staff (id),
    customer_id TEXT REFERENCES customers (id),
    subtotal INTEGER NOT NULL,
    total INTEGER NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mobile_money', 'card', 'pay_later')),
    amount_paid INTEGER NOT NULL,
    cash_given INTEGER,
    change_given INTEGER,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided')),
    voided_at TEXT,
    voided_by TEXT REFERENCES staff (id),
    void_reason TEXT
  );
  CREATE INDEX sales_created ON sales (created_at);
  CREATE INDEX sales_customer ON sales (customer_id);

  CREATE TABLE sale_items (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL REFERENCES sales (id),
    product_id TEXT REFERENCES products (id),
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    cost_price INTEGER,
    line_total INTEGER NOT NULL
  );
  CREATE INDEX sale_items_sale ON sale_items (sale_id);
  CREATE INDEX sale_items_product ON sale_items (product_id);

  CREATE TABLE customer_payments (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    amount INTEGER NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('cash', 'mobile_money', 'card')),
    staff_id TEXT REFERENCES staff (id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX customer_payments_customer ON customer_payments (customer_id);
  CREATE INDEX customer_payments_created ON customer_payments (created_at);

  CREATE TABLE stock_movements (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products (id),
    change INTEGER NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('opening', 'sale', 'void', 'restock', 'adjust', 'import')),
    ref_id TEXT,
    staff_id TEXT REFERENCES staff (id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX stock_movements_product ON stock_movements (product_id);

  CREATE TABLE expenses (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL,
    expense_date TEXT NOT NULL,
    description TEXT,
    staff_id TEXT REFERENCES staff (id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    removed_at TEXT
  );
  CREATE INDEX expenses_date ON expenses (expense_date);

  CREATE TABLE used_codes (code TEXT PRIMARY KEY, used_at TEXT NOT NULL);
  `,
];

const SCHEMA_VERSION = MIGRATIONS.length;

/** Cedis (as typed) to pesewas. */
const toMinor = (cedis) => Math.round((Number(cedis) || 0) * 100);
/** Pesewas to cedis. */
const fromMinor = (minor) => (minor == null ? null : Number(minor) / 100);

const newId = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

/**
 * @param {string} file - path of the database file (':memory:' in tests)
 * @returns {DatabaseSync}
 */
function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = Number(db.prepare('PRAGMA user_version').get().user_version) || 0;
  if (current > SCHEMA_VERSION) {
    throw new Error('This database was made by a newer ABS POS. Install the latest version to open it.');
  }
  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
  if (getMeta(db, 'app') == null) setMeta(db, 'app', APP_MARK);
}

/** Runs fn inside one transaction; everything is undone if it throws. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function getMetaJson(db, key, fallback = null) {
  const raw = getMeta(db, key);
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function setMetaJson(db, key, value) {
  setMeta(db, key, JSON.stringify(value));
}

/** Whether a file is an ABS POS database (used before restoring a backup). */
function isAbsPosDatabase(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const version = Number(db.prepare('PRAGMA user_version').get().user_version) || 0;
    const mark = db.prepare("SELECT value FROM meta WHERE key = 'app'").get();
    return { ok: mark?.value === APP_MARK && version > 0, version, newer: version > SCHEMA_VERSION };
  } catch {
    return { ok: false, version: 0, newer: false };
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

module.exports = {
  APP_MARK,
  SCHEMA_VERSION,
  openDatabase,
  transaction,
  getMeta,
  setMeta,
  getMetaJson,
  setMetaJson,
  isAbsPosDatabase,
  toMinor,
  fromMinor,
  newId,
  nowIso,
};
