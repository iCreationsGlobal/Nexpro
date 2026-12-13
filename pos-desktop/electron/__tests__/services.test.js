/**
 * Run with `npm test` (Electron's own Node, which has node:sqlite).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

const { openDatabase, setMeta } = require('../db');
const staff = require('../services/staff');
const products = require('../services/products');
const customers = require('../services/customers');
const sales = require('../services/sales');
const expenses = require('../services/expenses');
const reports = require('../services/reports');
const licence = require('../services/licence');
const sheets = require('../services/spreadsheets');
const backup = require('../backup');
const codes = require('../licence');
const { localDate } = require('../services/common');

// A throwaway key pair: the real private key is never in the repo or the app.
const { privateKey: testPrivateKey } = require('node:crypto').generateKeyPairSync('ed25519');
const PRIVATE = Buffer.from(testPrivateKey.export({ format: 'jwk' }).d, 'base64url').toString('hex');
const PUBLIC = codes.publicKeyHexFor(PRIVATE);
const MACHINE = codes.machineCodeFor('test-machine');
const today = localDate();

function freshShop() {
  const db = openDatabase(':memory:');
  const { owner, recoveryCode } = staff.setupBusiness(db, {
    business: { name: 'Ama Provisions', phone: '024 000 0000' },
    owner: { name: 'Ama', pin: '1234' },
  });
  return { db, owner, recoveryCode };
}

const expectUserError = (fn, pattern) => assert.throws(fn, (error) => error.userFacing && pattern.test(error.message));

test('setup, sign-in and lock after five wrong PINs', () => {
  const { db, owner } = freshShop();
  assert.equal(staff.isSetupDone(db), true);
  expectUserError(() => staff.setupBusiness(db, { business: { name: 'Again' }, owner: { name: 'X', pin: '1111' } }), /already set up/);
  assert.equal(staff.signIn(db, { staffId: owner.id, pin: '1234' }).role, 'owner');
  for (let i = 0; i < 4; i += 1) expectUserError(() => staff.signIn(db, { staffId: owner.id, pin: '0000' }), /Wrong PIN/);
  expectUserError(() => staff.signIn(db, { staffId: owner.id, pin: '0000' }), /Too many/);
  expectUserError(() => staff.signIn(db, { staffId: owner.id, pin: '1234' }), /Too many/);
  const later = new Date(Date.now() + 6 * 60 * 1000);
  assert.equal(staff.signIn(db, { staffId: owner.id, pin: '1234' }, later).id, owner.id);
});

test('recovery code sets a new owner PIN and is replaced', () => {
  const { db, owner, recoveryCode } = freshShop();
  expectUserError(() => staff.recoverOwner(db, { recoveryCode: 'AAAA-BBBB-CCCC', newPin: '5555' }), /not right/);
  const result = staff.recoverOwner(db, { recoveryCode: recoveryCode.toLowerCase(), newPin: '5555' });
  assert.notEqual(result.recoveryCode, recoveryCode);
  assert.equal(staff.signIn(db, { staffId: owner.id, pin: '5555' }).id, owner.id);
  expectUserError(() => staff.recoverOwner(db, { recoveryCode, newPin: '6666' }), /not right/);
});

test('the shop always keeps an owner', () => {
  const { db, owner } = freshShop();
  const cashier = staff.saveStaff(db, { name: 'Kofi', role: 'cashier', pin: '2222' });
  expectUserError(() => staff.saveStaff(db, { id: owner.id, name: 'Ama', role: 'cashier' }), /at least one owner/);
  expectUserError(() => staff.removeStaff(db, owner.id, owner.id), /yourself/);
  staff.removeStaff(db, cashier.id, owner.id);
  assert.deepEqual(staff.listStaff(db).map((s) => s.name), ['Ama']);
});

test('a sale uses stored prices, lowers stock and numbers receipts', () => {
  const { db, owner } = freshShop();
  const milo = products.saveProduct(db, owner.id, { name: 'Milo 400g', sellingPrice: 45.5, costPrice: 38, quantity: 10, barcode: '6001' });
  const first = sales.createSale(db, owner.id, {
    items: [{ productId: milo.id, quantity: 2, unitPrice: 1 }, { productId: null, quantity: 1, unitPrice: 3.2 }],
    paymentMethod: 'cash',
    cashGiven: 100,
  });
  assert.equal(first.number, 1);
  assert.equal(first.total, 94.2);
  assert.equal(first.change, 5.8);
  assert.equal(first.items[1].name, 'Quick sale');
  assert.equal(products.getProduct(db, milo.id).quantity, 8);
  const second = sales.createSale(db, owner.id, { items: [{ productId: milo.id, quantity: 1 }], paymentMethod: 'card' });
  assert.equal(second.number, 2);
  expectUserError(() => sales.createSale(db, owner.id, { items: [{ productId: milo.id, quantity: 8 }], paymentMethod: 'cash' }), /Only 7/);
  expectUserError(() => sales.createSale(db, owner.id, { items: [{ productId: milo.id, quantity: 1 }], paymentMethod: 'cash', cashGiven: 10 }), /less than/);
  assert.equal(products.findByCode(db, '6001').id, milo.id);
});

test('pay later builds a debt that payments and voids reduce', () => {
  const { db, owner } = freshShop();
  const rice = products.saveProduct(db, owner.id, { name: 'Rice 5kg', sellingPrice: 120, quantity: 5 });
  const ama = customers.saveCustomer(db, { name: 'Akosua', phone: '024 123 4567' });
  expectUserError(() => customers.saveCustomer(db, { name: 'Other', phone: '+233241234567' }), /Akosua already has this number/);
  expectUserError(() => sales.createSale(db, owner.id, { items: [{ productId: rice.id, quantity: 1 }], paymentMethod: 'pay_later' }), /Pick the customer/);
  const sale = sales.createSale(db, owner.id, { items: [{ productId: rice.id, quantity: 2 }], paymentMethod: 'pay_later', customerId: ama.id });
  assert.equal(customers.getCustomer(db, ama.id).balance, 240);
  expectUserError(() => customers.recordPayment(db, owner.id, { customerId: ama.id, amount: 300, method: 'cash' }), /only owe/);
  assert.equal(customers.recordPayment(db, owner.id, { customerId: ama.id, amount: 100, method: 'mobile_money' }).balance, 140);
  sales.voidSale(db, owner.id, { id: sale.id, reason: 'Returned' });
  assert.equal(customers.getCustomer(db, ama.id).balance, -100);
  assert.equal(products.getProduct(db, rice.id).quantity, 5);
  expectUserError(() => sales.voidSale(db, owner.id, { id: sale.id }), /already voided/);
});

test('reports: sales less cost of goods less expenses', () => {
  const { db, owner } = freshShop();
  const soap = products.saveProduct(db, owner.id, { name: 'Soap', sellingPrice: 10, costPrice: 6, quantity: 20 });
  const pen = products.saveProduct(db, owner.id, { name: 'Pen', sellingPrice: 2, quantity: 20 });
  sales.createSale(db, owner.id, { items: [{ productId: soap.id, quantity: 3 }], paymentMethod: 'cash' });
  sales.createSale(db, owner.id, { items: [{ productId: pen.id, quantity: 5 }], paymentMethod: 'mobile_money' });
  const voided = sales.createSale(db, owner.id, { items: [{ productId: soap.id, quantity: 1 }], paymentMethod: 'cash' });
  sales.voidSale(db, owner.id, { id: voided.id });
  expenses.saveExpense(db, owner.id, { category: 'Transport', amount: 5, expenseDate: today });
  const gone = expenses.saveExpense(db, owner.id, { category: 'Food', amount: 50, expenseDate: today });
  expenses.removeExpense(db, gone.id);
  const report = reports.summary(db, { fromDate: today, toDate: today });
  assert.equal(report.salesCount, 2);
  assert.equal(report.revenue, 40);
  assert.equal(report.costOfGoods, 18);
  assert.equal(report.salesWithoutCost, 10);
  assert.equal(report.expenses, 5);
  assert.equal(report.profit, 17);
  assert.equal(report.byMethod.cash.total, 30);
  assert.equal(report.cashIn, 30);
  assert.equal(report.voidedCount, 1);
  assert.equal(report.topProducts[0].name, 'Pen');
  expectUserError(() => expenses.saveExpense(db, owner.id, { category: 'Rent', amount: 5, expenseDate: '2999-01-01' }), /future/);
});

test('editing a product without a quantity keeps its stock', () => {
  const { db, owner } = freshShop();
  const p = products.saveProduct(db, owner.id, { name: 'Sugar', sellingPrice: 8, quantity: 12, barcode: 'S1' });
  const edited = products.saveProduct(db, owner.id, { id: p.id, name: 'Sugar 1kg', sellingPrice: 9 });
  assert.equal(edited.quantity, 12);
  assert.equal(products.addStock(db, owner.id, { id: p.id, quantity: 3 }).quantity, 15);
  expectUserError(() => products.saveProduct(db, owner.id, { name: 'Other', sellingPrice: 1, barcode: 'S1' }), /already used by Sugar 1kg/);
});

test('codes only work on their machine, and say what they are', () => {
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: '2027-12-31', serial: 77 });
  assert.match(code, /^2[0-9A-Z]{3}(-[0-9A-Z]{4}){27}$/);
  const read = codes.readCode({ publicKeyHex: PUBLIC, machineCode: MACHINE.toLowerCase(), code: code.toLowerCase().replace(/-/g, ' ') });
  assert.deepEqual({ kind: read.kind, date: read.date, serial: read.serial }, { kind: 1, date: '2027-12-31', serial: 77 });
  assert.equal(codes.readCode({ publicKeyHex: PUBLIC, machineCode: codes.machineCodeFor('other'), code }), null);
  const typo = code.slice(0, 3) + (code[3] === 'A' ? 'B' : 'A') + code.slice(4);
  assert.equal(codes.readCode({ publicKeyHex: PUBLIC, machineCode: MACHINE, code: typo }), null);
  const sigTypo = code.slice(0, 100) + (code[100] === 'A' ? 'B' : 'A') + code.slice(101);
  assert.equal(codes.readCode({ publicKeyHex: PUBLIC, machineCode: MACHINE, code: sigTypo }), null);
  // Codes made with any other key do not work.
  const { privateKey: otherKey } = require('node:crypto').generateKeyPairSync('ed25519');
  const otherHex = Buffer.from(otherKey.export({ format: 'jwk' }).d, 'base64url').toString('hex');
  const forged = codes.makeCode({ privateKeyHex: otherHex, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: '2027-12-31' });
  assert.equal(codes.readCode({ publicKeyHex: PUBLIC, machineCode: MACHINE, code: forged }), null);
});

test('codes are found in licence files and pasted messages', () => {
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: '2027-12-31' });
  const file = `ABS POS licence\r\nMachine: ${MACHINE}\r\nWorks until: 2027-12-31\r\n\r\n${code.split('-').join(' ').match(/.{1,40}/g).join('\r\n')}\r\n`;
  assert.equal(codes.findCode(file), code);
  assert.equal(codes.findCode(`Your ABS POS licence code: ${code}. Thank you.`), code);
  assert.equal(codes.findCode(code.replace(/-/g, '').toLowerCase()), code);
  assert.equal(codes.findCode('Machine: 7K3D-9QWX'), null);
});

test('a wrong code says what to check', () => {
  const db = freshShop().db;
  const context = { machineCode: MACHINE, publicKeyHex: PUBLIC };
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: '2027-12-31' });
  expectUserError(() => licence.activate(db, { ...context, code: 'ABCDE-FGHJK-MNPQR-STVWX' }), /old code/);
  expectUserError(() => licence.activate(db, { ...context, code: code.slice(0, 100) }), /too short/);
  const groups = code.split('-');
  const typedTwice = [...groups.slice(0, 10), groups[9], ...groups.slice(10)].join('-');
  expectUserError(() => licence.activate(db, { ...context, code: typedTwice }), /too long/);
  expectUserError(() => licence.activate(db, { ...context, code: code.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }), /not right for this computer/);
  assert.equal(licence.activate(db, { ...context, code: `Code: ${code}` }).state, 'active');
});

test('the app ships the public key only', () => {
  const real = require('../licence-public-key');
  assert.match(real, /^[0-9a-f]{64}$/);
  const shipped = fs.readdirSync(path.join(__dirname, '..'));
  assert.ok(!shipped.some((name) => /private/i.test(name)), 'no private key inside electron/');
});

test('trial, licence, grace and expiry', () => {
  const { db } = freshShop();
  const context = { machineCode: MACHINE, publicKeyHex: PUBLIC };
  const day = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
  assert.equal(licence.status(db, { ...context, now: day(0) }).state, 'trial');
  assert.equal(licence.status(db, { ...context, now: day(0) }).daysLeft, 14);
  setMeta(db, 'last_seen_at', day(0).toISOString());
  const expired = licence.status(db, { ...context, now: day(20) });
  assert.equal(expired.state, 'expired');
  assert.equal(expired.canSell, false);

  const until = localDate(day(30));
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: until });
  const active = licence.activate(db, { ...context, code, now: day(20) });
  assert.equal(active.state, 'active');
  assert.equal(licence.status(db, { ...context, now: day(35) }).state, 'grace');
  assert.equal(licence.status(db, { ...context, now: day(50) }).state, 'expired');
  const shorter = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.LICENCE, date: localDate(day(25)) });
  expectUserError(() => licence.activate(db, { ...context, code: shorter, now: day(20) }), /already have a licence/);
});

test('a clock moved back stops selling until a clock code is used once', () => {
  const { db } = freshShop();
  const context = { machineCode: MACHINE, publicKeyHex: PUBLIC };
  licence.status(db, { ...context, now: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) });
  const back = licence.status(db, { ...context, now: new Date() });
  assert.equal(back.clockProblem, true);
  assert.equal(back.canSell, false);
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.CLOCK_RESET, date: today });
  assert.equal(licence.useSupportCode(db, { ...context, code }).kind, 'clock');
  assert.equal(licence.status(db, { ...context }).clockProblem, false);
  expectUserError(() => licence.useSupportCode(db, { ...context, code }), /already used/);
});

test('owner support code sets a new PIN', () => {
  const { db, owner } = freshShop();
  const context = { machineCode: MACHINE, publicKeyHex: PUBLIC };
  const old = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.OWNER_RESET, date: '2025-01-05' });
  expectUserError(() => licence.useSupportCode(db, { ...context, code: old, newPin: '4321' }), /run out/);
  const code = codes.makeCode({ privateKeyHex: PRIVATE, machineCode: MACHINE, kind: codes.KIND.OWNER_RESET, date: today });
  assert.equal(licence.useSupportCode(db, { ...context, code, newPin: '4321' }).kind, 'owner');
  assert.equal(staff.signIn(db, { staffId: owner.id, pin: '4321' }).id, owner.id);
});

test('backup makes a standalone file that restores', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abs-pos-test-'));
  try {
    const dbFile = path.join(dir, 'shop.db');
    const db = openDatabase(dbFile);
    staff.setupBusiness(db, { business: { name: 'Kiosk' }, owner: { name: 'Yaw', pin: '1234' } });
    const file = backup.autoBackup(db, path.join(dir, 'backups'), 'test');
    assert.equal(backup.checkBackupFile(file).ok, true);
    db.close();
    const other = path.join(dir, 'other.db');
    backup.restoreFrom(file, { dbFile: other, backupsDir: path.join(dir, 'backups') });
    const restored = openDatabase(other);
    assert.equal(staff.listStaff(restored)[0].name, 'Yaw');
    restored.close();
    fs.writeFileSync(path.join(dir, 'fake.absbackup'), 'not a database');
    assert.throws(() => backup.checkBackupFile(path.join(dir, 'fake.absbackup')), /not an ABS POS backup/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Excel import adds new products and updates ones already here', async () => {
  const { db, owner } = freshShop();
  products.saveProduct(db, owner.id, { name: 'Milo 400g', sellingPrice: 40, quantity: 3, barcode: '6001' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abs-pos-xlsx-'));
  try {
    const file = path.join(dir, 'products.xlsx');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');
    sheet.addRow(['STOCK LIST']);
    sheet.addRow(['Product Name', 'Selling Price', 'Cost Price', 'Stock', 'Barcode']);
    sheet.addRow(['Milo tin', 'GH₵ 45.50', 38, 10, '6001']);
    sheet.addRow(['Peak Milk', '1,200.00', '', 4, '']);
    sheet.addRow(['No Price Item', '', '', 2, '']);
    sheet.addRow(['Bad', 'abc', '', '', '']);
    sheet.addRow(['', '', '', '', '']);
    await workbook.xlsx.writeFile(file);
    const plan = sheets.planImport(db, await sheets.readProductSheet(file));
    assert.equal(plan.adds, 1);
    assert.equal(plan.updates, 1);
    assert.equal(plan.errors.length, 2);
    sheets.applyImport(db, owner.id, plan);
    const list = products.listProducts(db);
    const milo = list.find((p) => p.barcode === '6001');
    assert.equal(milo.name, 'Milo tin');
    assert.equal(milo.sellingPrice, 45.5);
    assert.equal(milo.quantity, 10);
    assert.equal(list.find((p) => p.name === 'Peak Milk').sellingPrice, 1200);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
