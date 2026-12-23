/**
 * @jest-environment node
 *
 * Supplier bills against a real PostgreSQL database. Skipped unless BOOKS_TEST_DATABASE_URL points at a
 * local database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;

describeDb('supplier bills on a real database', () => {
  let m;
  let books;
  let check;
  let bills;
  let reports;
  let tenant;
  let vendor;
  let shop;
  let n = 0;
  const day = (offset = 0) => books.dateKey(new Date(Date.now() + offset * 86400000));
  const next = (prefix) => `${prefix}-${Date.now()}-${(n += 1)}`;
  const ledger = async (range = {}) => {
    const rows = await reports.sumByAccount(tenant.id, range);
    expect(Math.round(rows.reduce((s, r) => s + r.debit - r.credit, 0) * 100)).toBe(0);
    const net = Object.fromEntries(rows.map((r) => [r.account.name, Math.round((r.debit - r.credit) * 100) / 100]));
    return new Proxy(net, { get: (target, key) => target[key] ?? 0 });
  };
  const rentAndFuel = [
    { kind: 'expense', category: 'Rent', amount: 300 },
    { kind: 'expense', category: 'Fuel', description: 'Diesel', amount: 50.5 },
  ];
  const create = (over = {}) => bills.createBill(tenant.id, { vendorId: vendor.id, billDate: day(-10), dueDate: day(-3), lines: rentAndFuel, ...over });
  const pay = (allocations, over = {}) => bills.payBills(tenant.id, { paymentDate: day(), paymentMethod: 'cash', allocations, ...over });

  beforeAll(() => {
    m = require('../../models');
    books = require('../../services/bookkeepingService');
    check = require('../../services/bookkeepingCheckService');
    bills = require('../../services/supplierBillService');
    reports = require('../../services/accountingReportService');
  });
  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Bills Test', slug: next('bills'), businessType: 'shop' });
    shop = await m.Shop.create({ tenantId: tenant.id, name: 'Main' });
    vendor = await m.Vendor.create({ tenantId: tenant.id, name: 'Kojo Wholesale' });
    await books.getSyncFrom(tenant.id);
  });
  afterAll(() => require('../../config/database').sequelize.close());

  test('a bill is owed on its date, shows in expenses, and counts once', async () => {
    const bill = await create();
    expect(bill).toMatchObject({ billNumber: 'BILL-0001', total: 350.5, balance: 350.5, status: 'open', isOverdue: true });
    const expenses = await m.Expense.findAll({ where: { tenantId: tenant.id } });
    expect(expenses.map((e) => [e.category, Number(e.amount), e.status, e.approvalStatus]).sort()).toEqual([
      ['Fuel', 50.5, 'pending', 'approved'], ['Rent', 300, 'pending', 'approved'],
    ]);
    for (const expense of expenses) await books.syncExpense(tenant.id, expense.id);
    await check.postMissing(tenant.id);
    let l = await ledger();
    expect([l.Rent, l.Fuel, l['Accounts Payable']]).toEqual([300, 50.5, -350.5]);
    expect((await ledger({ to: day(-11) })).Rent).toBe(0);
    expect((await ledger({ to: day(-10) })).Rent).toBe(300);

    await pay([{ billId: bill.id, amount: 100 }], { paymentDate: day(-5) });
    expect((await bills.getBill(tenant.id, bill.id))).toMatchObject({ status: 'partial', amountPaid: 100, balance: 250.5 });
    await pay([{ billId: bill.id, amount: 250.5 }]);
    l = await ledger();
    expect([l['Accounts Payable'], l['Cash and Bank']]).toEqual([0, -350.5]);
    expect((await ledger({ to: day(-5) }))['Cash and Bank']).toBe(-100);
    expect(await m.Expense.count({ where: { tenantId: tenant.id, status: 'paid' } })).toBe(2);
    expect(await check.findUnposted(tenant.id, { settledBefore: new Date(Date.now() + 1000) })).toEqual({ documents: [], stockMovements: 0 });
    const checked = await check.getBooksCheck(tenant.id);
    expect(checked.payable).toEqual({ ledger: 0, actual: 0, difference: 0 });
  });

  test('changing a bill corrects the books on the right dates', async () => {
    const bill = await create();
    const [rent, fuel] = bill.lines;
    const updated = await bills.updateBill(tenant.id, bill.id, {
      vendorId: vendor.id, billDate: day(-20), dueDate: day(5),
      lines: [{ id: rent.id, kind: 'expense', category: 'Rent', amount: 400 }, { kind: 'stock', amount: 60 }],
    });
    expect(updated).toMatchObject({ total: 460, isOverdue: false });
    expect(updated.lines[0].expenseId).toBe(rent.expenseId);
    expect(await m.Expense.findByPk(fuel.expenseId)).toBeNull();
    const l = await ledger();
    expect([l.Rent, l.Fuel, l['Stock Received, Not Yet Billed'], l['Accounts Payable']]).toEqual([400, 0, 60, -460]);
    expect((await ledger({ to: day(-20) })).Rent).toBe(400);
    expect((await ledger({ from: day(-19) }))['Accounts Payable']).toBe(0);
    const count = await m.JournalEntry.count({ where: { tenantId: tenant.id } });
    await books.syncBill(tenant.id, bill.id);
    expect(await m.JournalEntry.count({ where: { tenantId: tenant.id } })).toBe(count);
  });

  test('payments can be taken back, and only then can a bill be cancelled', async () => {
    const bill = await create();
    await pay([{ billId: bill.id, amount: 350.5 }], { paymentMethod: 'bank_transfer' });
    await expect(bills.voidBill(tenant.id, bill.id)).rejects.toThrow('has payments');
    await expect(bills.updateBill(tenant.id, bill.id, { vendorId: vendor.id, billDate: day(-10), lines: [{ kind: 'stock', amount: 1 }] })).rejects.toThrow('cannot be less');
    const { payments } = await bills.getBill(tenant.id, bill.id);
    expect((await bills.voidPayment(tenant.id, payments[0].id))).toMatchObject({ status: 'open', balance: 350.5 });
    let l = await ledger();
    expect([l['Undeposited Funds'], l['Accounts Payable']]).toEqual([0, -350.5]);
    expect((await bills.voidBill(tenant.id, bill.id))).toMatchObject({ status: 'void', balance: 0 });
    l = await ledger();
    expect([l.Rent, l.Fuel, l['Accounts Payable']]).toEqual([0, 0, 0]);
    expect(await m.Expense.count({ where: { tenantId: tenant.id, isArchived: false } })).toBe(0);
  });

  test('a bill for a delivery clears it, and a price difference is a cost', async () => {
    const product = await m.Product.create({ tenantId: tenant.id, shopId: shop.id, name: 'Rice', costPrice: 30, sellingPrice: 50 });
    const reference = 'receive:test-1';
    await m.ProductStockMovement.create({
      tenantId: tenant.id, productId: product.id, shopId: shop.id, type: 'receive', quantityDelta: 10, previousQuantity: 0, newQuantity: 10, reference,
    });
    await books.syncStock(tenant.id);
    expect(await bills.getUnbilledDeliveries(tenant.id)).toEqual([{ reference, date: day(), items: 1, value: 300 }]);
    const lines = [{ kind: 'stock', amount: 320, deliveryReference: reference }];
    const bill = await create({ lines });
    const l = await ledger();
    expect([l.Inventory, l['Stock Received, Not Yet Billed'], l['Stock Losses and Adjustments'], l['Accounts Payable']]).toEqual([300, 0, 20, -320]);
    expect(await m.Expense.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await bills.getUnbilledDeliveries(tenant.id)).toEqual([]);
    await expect(create({ lines })).rejects.toMatchObject({ statusCode: 409 });
    await bills.updateBill(tenant.id, bill.id, { vendorId: vendor.id, billDate: day(-10), lines: [{ ...lines[0], id: bill.lines[0].id, amount: 300 }] });
    expect((await ledger())['Stock Losses and Adjustments']).toBe(0);
    await bills.voidBill(tenant.id, bill.id);
    expect(await bills.getUnbilledDeliveries(tenant.id)).toHaveLength(1);
    expect((await ledger())['Stock Received, Not Yet Billed']).toBe(-300);
  });

  test('two people paying at once cannot pay a bill twice, and numbers are not reused', async () => {
    const made = await Promise.all([1, 2, 3].map((i) => create({ supplierReference: `INV-${i}` })));
    expect(made.map((b) => b.billNumber).sort()).toEqual(['BILL-0001', 'BILL-0002', 'BILL-0003']);
    const all = made.map((b) => ({ billId: b.id, amount: 350.5 }));
    const results = await Promise.allSettled([pay(all), pay(all)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await m.SupplierPayment.count({ where: { tenantId: tenant.id } })).toBe(3);
    expect((await ledger())['Cash and Bank']).toBe(-1051.5);
    await expect(create({ supplierReference: 'inv-2' })).rejects.toThrow('already entered as');
  });

  test('says what is owed, how late it is, and gives a statement', async () => {
    const late = await create({ billDate: day(-60), dueDate: day(-45), lines: [{ kind: 'expense', category: 'Rent', amount: 200 }] });
    await create({ billDate: day(-2), dueDate: day(3), lines: [{ kind: 'stock', amount: 70 }] });
    await pay([{ billId: late.id, amount: 50 }], { paymentDate: day(-30) });
    await m.Expense.create({ tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Water', description: 'x', amount: 9, approvalStatus: 'approved', status: 'pending' });
    const summary = await bills.getSummary(tenant.id);
    expect(summary).toMatchObject({ owed: 220, overdue: 150, dueSoon: 70, unpaidExpenses: { count: 1, total: 9 } });
    expect(summary.suppliers).toEqual([expect.objectContaining({ name: 'Kojo Wholesale', bills: 2, days31to60: 150, notDue: 70, total: 220 })]);
    const statement = await bills.getStatement(tenant.id, vendor.id, { startDate: day(-31), endDate: day() });
    expect(statement).toMatchObject({ opening: 200, billed: 70, paid: 50, closing: 220 });
    expect(statement.rows.map((r) => [r.type, r.balance])).toEqual([['payment', 150], ['bill', 220]]);
    const found = async (query) => (await bills.listBills(tenant.id, query)).count;
    expect(await Promise.all([found({}), found({ status: 'overdue' }), found({ search: 'kojo' }), found({ search: '%' }), found({ status: 'paid' })])).toEqual([2, 1, 2, 0, 0]);
  });

  test('rejects bad input and other workspaces', async () => {
    const bill = await create();
    const other = await m.Tenant.create({ name: 'Other', slug: next('other'), businessType: 'shop' });
    await expect(bills.getBill(other.id, bill.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(bills.payBills(other.id, { paymentDate: day(), allocations: [{ billId: bill.id, amount: 1 }] })).rejects.toMatchObject({ statusCode: 404 });
    await expect(bills.createBill(other.id, { vendorId: vendor.id, billDate: day(), lines: rentAndFuel })).rejects.toThrow('Choose a supplier');
    await expect(create({ lines: [] })).rejects.toThrow('at least one line');
    await expect(create({ lines: [{ kind: 'expense', category: 'Rent', amount: -5 }] })).rejects.toThrow('above zero');
    await expect(create({ lines: [{ kind: 'expense', category: 'Inventory', amount: 5 }] })).rejects.toThrow('Choose Stock');
    await expect(create({ dueDate: day(-11) })).rejects.toThrow('before the bill date');
    await expect(pay([{ billId: bill.id, amount: 351 }])).rejects.toThrow('only has 350.50 left');
    await expect(pay([{ billId: bill.id, amount: 1 }], { paymentDate: day(1) })).rejects.toThrow('in the future');
    expect(await bills.findBillOfExpense(tenant.id, bill.lines[0].expenseId)).toMatchObject({ billNumber: 'BILL-0001' });
  });
});
