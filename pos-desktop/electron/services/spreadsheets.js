/**
 * Excel in and out. Product import reads the same columns as the ABS web template
 * (Product Name, Selling Price, Cost Price, Stock, Reorder Level, Barcode, SKU, Category), so a
 * shop can bring its ABS product list across. A product already here (same barcode, or same name)
 * gets the sheet's prices and stock; anything else is added.
 */
const ExcelJS = require('exceljs');
const { transaction, toMinor, newId, nowIso } = require('../db');
const { UserError, text, optionalText } = require('./common');
const { recordMovement, listProducts } = require('./products');
const { METHOD_LABELS } = require('./labels');

const MAX_ROWS = 5000;

const COLUMNS = [
  { key: 'name', header: 'Product Name', aliases: ['product name', 'name', 'product', 'item', 'item name'] },
  { key: 'sellingPrice', header: 'Selling Price', aliases: ['selling price', 'price', 'unit price', 'sale price'] },
  { key: 'costPrice', header: 'Cost Price', aliases: ['cost price', 'cost', 'buying price', 'unit cost'] },
  { key: 'quantity', header: 'Stock', aliases: ['stock', 'quantity', 'qty', 'quantity on hand', 'in stock'] },
  { key: 'reorderLevel', header: 'Reorder Level', aliases: ['reorder level', 'low stock level', 'reorder'] },
  { key: 'barcode', header: 'Barcode', aliases: ['barcode', 'bar code'] },
  { key: 'sku', header: 'SKU', aliases: ['sku', 'product code', 'code'] },
  { key: 'category', header: 'Category', aliases: ['category', 'group'] },
];

const headerKey = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[*:]/g, '');

/** The plain value of an Excel cell (formulas, rich text, links, dates). */
function cellValue(cell) {
  const value = cell?.value;
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if ('result' in value) return value.result ?? '';
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return value.text;
    return '';
  }
  return value;
}

/** "1,200.50", "GH₵ 5", 5 → a number; blank → null; anything else → NaN. */
function readNumber(value) {
  if (value === '' || value == null) return null;
  if (typeof value === 'number') return value;
  const cleaned = String(value).replace(/gh₵|ghs|₵|cedis?/gi, '').replace(/,/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

async function loadWorkbook(file) {
  const workbook = new ExcelJS.Workbook();
  if (/\.csv$/i.test(file)) await workbook.csv.readFile(file);
  else await workbook.xlsx.readFile(file);
  return workbook;
}

/**
 * Reads the first sheet with a "Product Name" column.
 * @returns {Promise<{ rows: Array<object>, errors: Array<{ row: number, message: string }> }>}
 */
async function readProductSheet(file) {
  let workbook;
  try {
    workbook = await loadWorkbook(file);
  } catch {
    throw new UserError('That file could not be opened. Save it as an Excel (.xlsx) or CSV file and try again.');
  }
  for (const sheet of workbook.worksheets) {
    for (let headerRow = 1; headerRow <= Math.min(10, sheet.rowCount); headerRow += 1) {
      const columns = {};
      sheet.getRow(headerRow).eachCell((cell, col) => {
        const key = headerKey(cellValue(cell));
        const match = COLUMNS.find((c) => c.aliases.includes(key));
        if (match && !(match.key in columns)) columns[match.key] = col;
      });
      if (!('name' in columns)) continue;
      return readRows(sheet, headerRow, columns);
    }
  }
  throw new UserError('No "Product Name" column was found. Use the ABS POS template.');
}

function readRows(sheet, headerRow, columns) {
  const rows = [];
  const errors = [];
  for (let r = headerRow + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const get = (key) => (key in columns ? cellValue(row.getCell(columns[key])) : '');
    const name = text(get('name'), 120);
    const values = COLUMNS.slice(1).map((c) => get(c.key));
    if (!name && values.every((v) => String(v).trim() === '')) continue;
    if (rows.length >= MAX_ROWS) {
      errors.push({ row: r, message: `Only the first ${MAX_ROWS} products are read.` });
      break;
    }
    if (name.length < 2) {
      errors.push({ row: r, message: 'No product name.' });
      continue;
    }
    const numbers = {};
    let bad = null;
    for (const key of ['sellingPrice', 'costPrice', 'quantity', 'reorderLevel']) {
      const n = readNumber(get(key));
      if (Number.isNaN(n) || (n != null && n < 0)) bad = COLUMNS.find((c) => c.key === key).header;
      numbers[key] = n;
    }
    if (bad) {
      errors.push({ row: r, message: `${name}: ${bad} is not a number.` });
      continue;
    }
    for (const key of ['quantity', 'reorderLevel']) {
      if (numbers[key] != null) numbers[key] = Math.round(numbers[key]);
    }
    rows.push({
      row: r,
      name,
      ...numbers,
      barcode: optionalText(get('barcode'), 80),
      sku: optionalText(get('sku'), 80),
      category: optionalText(get('category'), 80),
    });
  }
  return { rows, errors };
}

/** Which rows add a product and which change one already here. */
function planImport(db, { rows, errors }) {
  const existing = db.prepare('SELECT id, name, barcode FROM products WHERE active = 1').all();
  const byBarcode = new Map(existing.filter((p) => p.barcode).map((p) => [p.barcode, p]));
  const byName = new Map(existing.map((p) => [p.name.toLowerCase(), p]));
  const seenBarcodes = new Map();
  const planned = [];
  const problems = [...errors];
  for (const row of rows) {
    if (row.barcode && seenBarcodes.has(row.barcode)) {
      problems.push({ row: row.row, message: `${row.name}: same barcode as row ${seenBarcodes.get(row.barcode)}.` });
      continue;
    }
    if (row.barcode) seenBarcodes.set(row.barcode, row.row);
    const match = (row.barcode && byBarcode.get(row.barcode)) || byName.get(row.name.toLowerCase());
    if (!match && row.sellingPrice == null) {
      problems.push({ row: row.row, message: `${row.name}: no selling price.` });
      continue;
    }
    planned.push({ ...row, existingId: match?.id || null });
  }
  return {
    rows: planned,
    adds: planned.filter((r) => !r.existingId).length,
    updates: planned.filter((r) => r.existingId).length,
    errors: problems.sort((a, b) => a.row - b.row),
  };
}

function applyImport(db, staffId, plan) {
  return transaction(db, () => {
    const now = nowIso();
    for (const row of plan.rows) {
      if (row.existingId) {
        const product = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(row.existingId);
        if (!product) continue;
        const quantity = row.quantity ?? product.quantity;
        const barcode = row.barcode ?? product.barcode;
        const clash = barcode && db.prepare('SELECT 1 FROM products WHERE active = 1 AND barcode = ? AND id <> ?').get(barcode, product.id);
        db.prepare(`UPDATE products SET name = ?, selling_price = ?, cost_price = ?, quantity = ?, reorder_level = ?,
          barcode = ?, sku = ?, category = ?, updated_at = ? WHERE id = ?`).run(
          row.name,
          row.sellingPrice != null ? toMinor(row.sellingPrice) : product.selling_price,
          row.costPrice != null ? toMinor(row.costPrice) : product.cost_price,
          quantity,
          row.reorderLevel ?? product.reorder_level,
          clash ? product.barcode : barcode,
          row.sku ?? product.sku,
          row.category ?? product.category,
          now,
          product.id,
        );
        recordMovement(db, { productId: product.id, change: quantity - product.quantity, reason: 'import', staffId });
      } else {
        const id = newId();
        const clash = row.barcode && db.prepare('SELECT 1 FROM products WHERE active = 1 AND barcode = ?').get(row.barcode);
        db.prepare(`INSERT INTO products (id, name, barcode, sku, category, selling_price, cost_price, quantity,
          reorder_level, track_stock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
          id, row.name, clash ? null : row.barcode, row.sku, row.category, toMinor(row.sellingPrice),
          row.costPrice != null ? toMinor(row.costPrice) : null, row.quantity ?? 0, row.reorderLevel ?? 0, now, now,
        );
        recordMovement(db, { productId: id, change: row.quantity ?? 0, reason: 'import', staffId });
      }
    }
    return { added: plan.adds, updated: plan.updates };
  });
}

function styleHeader(sheet) {
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF166534' } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

async function writeProductTemplate(file) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Products');
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.key === 'name' ? 34 : 16 }));
  styleHeader(sheet);
  const help = workbook.addWorksheet('How to fill');
  help.columns = [{ header: 'Column', key: 'column', width: 18 }, { header: 'What to put', key: 'what', width: 80 }];
  styleHeader(help);
  [
    ['Product Name', 'Needed. One product per row.'],
    ['Selling Price', 'Needed for new products. Numbers only, e.g. 12.50'],
    ['Cost Price', 'Optional. What it cost you, used to work out profit.'],
    ['Stock', 'Optional. How many you have now.'],
    ['Reorder Level', 'Optional. ABS POS warns you when stock falls to this number.'],
    ['Barcode', 'Optional. The number under the barcode.'],
    ['SKU', 'Optional. Your own product code.'],
    ['Category', 'Optional. e.g. Drinks, Provisions.'],
  ].forEach(([column, what]) => help.addRow({ column, what }));
  await workbook.xlsx.writeFile(file);
}

async function writeProducts(db, file) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Products');
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.key === 'name' ? 34 : 16 }));
  styleHeader(sheet);
  for (const p of listProducts(db)) {
    sheet.addRow({ ...p, costPrice: p.costPrice ?? '', barcode: p.barcode || '', sku: p.sku || '', category: p.category || '' });
  }
  await workbook.xlsx.writeFile(file);
}

/**
 * The report for a period: summary, every sale and its items, expenses and the stock list.
 */
async function writeReport(file, { report, sales, expenses, products, businessName }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ABS POS';

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ header: businessName || 'Report', key: 'label', width: 34 }, { header: `${report.fromDate} to ${report.toDate}`, key: 'value', width: 20 }];
  styleHeader(summary);
  [
    ['Number of sales', report.salesCount],
    ['Sales (GH₵)', report.revenue],
    ...Object.entries(report.byMethod).map(([key, v]) => [`  ${METHOD_LABELS[key]} (GH₵)`, v.total]),
    ['Debts paid back (GH₵)', report.debtPaid.cash + report.debtPaid.mobile_money + report.debtPaid.card],
    ['Cost of goods sold (GH₵)', report.costOfGoods],
    ['Expenses (GH₵)', report.expenses],
    [report.profit < 0 ? 'Loss (GH₵)' : 'Profit (GH₵)', report.profit],
    ['Voided sales', report.voidedCount],
  ].forEach(([label, value]) => summary.addRow({ label, value }));

  const salesSheet = workbook.addWorksheet('Sales');
  salesSheet.columns = [
    { header: 'Receipt', key: 'number', width: 10 },
    { header: 'Date', key: 'date', width: 20 },
    { header: 'Served by', key: 'staff', width: 18 },
    { header: 'Customer', key: 'customer', width: 22 },
    { header: 'Paid by', key: 'method', width: 14 },
    { header: 'Total (GH₵)', key: 'total', width: 14 },
    { header: 'Status', key: 'status', width: 10 },
  ];
  styleHeader(salesSheet);
  const itemsSheet = workbook.addWorksheet('Items sold');
  itemsSheet.columns = [
    { header: 'Receipt', key: 'number', width: 10 },
    { header: 'Date', key: 'date', width: 20 },
    { header: 'Product', key: 'name', width: 34 },
    { header: 'Quantity', key: 'quantity', width: 10 },
    { header: 'Price (GH₵)', key: 'unitPrice', width: 14 },
    { header: 'Total (GH₵)', key: 'lineTotal', width: 14 },
  ];
  styleHeader(itemsSheet);
  for (const sale of sales) {
    const date = new Date(sale.createdAt).toLocaleString('en-GB');
    salesSheet.addRow({
      number: sale.number,
      date,
      staff: sale.staffName,
      customer: sale.customerName,
      method: METHOD_LABELS[sale.paymentMethod],
      total: sale.total,
      status: sale.voided ? 'Voided' : 'Done',
    });
    if (sale.voided) continue;
    for (const item of sale.items) itemsSheet.addRow({ number: sale.number, date, ...item });
  }

  const expensesSheet = workbook.addWorksheet('Expenses');
  expensesSheet.columns = [
    { header: 'Date', key: 'expenseDate', width: 14 },
    { header: 'For', key: 'category', width: 24 },
    { header: 'Amount (GH₵)', key: 'amount', width: 14 },
  ];
  styleHeader(expensesSheet);
  expenses.forEach((e) => expensesSheet.addRow(e));

  const stock = workbook.addWorksheet('Stock now');
  stock.columns = [
    { header: 'Product', key: 'name', width: 34 },
    { header: 'In stock', key: 'quantity', width: 10 },
    { header: 'Selling price (GH₵)', key: 'sellingPrice', width: 18 },
    { header: 'Cost price (GH₵)', key: 'costPrice', width: 16 },
    { header: 'Barcode', key: 'barcode', width: 18 },
  ];
  styleHeader(stock);
  products.forEach((p) => stock.addRow({ ...p, costPrice: p.costPrice ?? '' }));

  await workbook.xlsx.writeFile(file);
}

module.exports = { readProductSheet, planImport, applyImport, writeProductTemplate, writeProducts, writeReport, COLUMNS };
