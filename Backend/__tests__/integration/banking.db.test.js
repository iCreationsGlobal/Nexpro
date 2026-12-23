/**
 * @jest-environment node
 *
 * Banking against a real PostgreSQL database. Skipped unless BOOKS_TEST_DATABASE_URL points at a local
 * database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;

describeDb('banking on a real database', () => {
  let m;
  let books;
  let banking;
  let bills;
  let reports;
  let ledgerReports;
  let tenant;
  let n = 0;
  const day = (offset = 0) => books.dateKey(new Date(Date.now() + offset * 86400000));
  const next = (prefix) => `${prefix}-${Date.now()}-${(n += 1)}`;
  const ledger = async (range = {}) => {
    const rows = await reports.sumByAccount(tenant.id, range);
    expect(Math.round(rows.reduce((s, r) => s + r.debit - r.credit, 0) * 100)).toBe(0);
    const net = Object.fromEntries(rows.map((r) => [r.account.name, Math.round((r.debit - r.credit) * 100) / 100]));
    return new Proxy(net, { get: (target, key) => target[key] ?? 0 });
  };
  const addBank = (over = {}) => banking.addAccount(tenant.id, { name: 'GCB Current', kind: 'bank', ...over }).then((r) => r.id);
  const accountNamed = async (name) => (await banking.getAccounts(tenant.id)).accounts.find((a) => a.name === name);
  const expense = (over = {}) => m.Expense.create({
    tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Rent', amount: 100, description: 'x', expenseDate: day(-5), status: 'paid', approvalStatus: 'approved', paymentMethod: 'bank_transfer', ...over,
  });
  const load = (accountId, rows, commit = true) =>
    banking.importStatement(tenant.id, accountId, { buffer: Buffer.from(['Date,Description,Reference,Amount,Balance', ...rows].join('\n')), commit });
  const review = async (accountId, status) => (await banking.getStatementLines(tenant.id, accountId, { status })).rows;
  const entry = (accountId, over = {}) => banking.recordMoney(tenant.id, { type: 'expense', category: 'Fuel', accountId, date: day(-2), amount: 40, direction: 'out', ...over });

  beforeAll(() => {
    m = require('../../models');
    books = require('../../services/bookkeepingService');
    banking = require('../../services/bankingService');
    bills = require('../../services/supplierBillService');
    reports = require('../../services/accountingReportService');
    ledgerReports = require('../../services/ledgerReportService');
  });
  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Banking Test', slug: next('banking'), businessType: 'shop' });
    await books.getSyncFrom(tenant.id);
  });
  afterAll(() => require('../../config/database').sequelize.close());

  test('payments go to the chosen account from then on, and earlier ones stay where they were', async () => {
    const before = await expense();
    await books.syncExpense(tenant.id, before.id);
    const vendor = await m.Vendor.create({ tenantId: tenant.id, name: 'Kojo' });
    const bill = await bills.createBill(tenant.id, { vendorId: vendor.id, billDate: day(-9), lines: [{ kind: 'expense', category: 'Fuel', amount: 90 }] });
    const pay = (amount) => bills.payBills(tenant.id, { paymentDate: day(), paymentMethod: 'bank_transfer', allocations: [{ billId: bill.id, amount }] });
    await pay(30);
    expect(await ledger()).toMatchObject({ 'Undeposited Funds': -130 });

    const bank = await addBank({ openingBalance: 1000, openingDate: day(-30), methods: ['bank_transfer'] });
    await books.syncExpense(tenant.id, before.id);
    await pay(60);
    const after = await expense({ amount: 25 });
    await books.syncExpense(tenant.id, after.id);
    let net = await ledger();
    expect([net['Undeposited Funds'], net['GCB Current'], net['Opening Balance Equity']]).toEqual([-130, 915, -1000]);

    // An older payment changed or taken back is corrected in the account it was made from.
    await before.update({ amount: 80 });
    await books.syncExpense(tenant.id, before.id);
    await bills.voidPayment(tenant.id, (await bills.getBill(tenant.id, bill.id)).payments.find((p) => Number(p.amount) === 30).id);
    await after.update({ isArchived: true });
    await books.syncExpense(tenant.id, after.id);
    net = await ledger();
    expect([net['Undeposited Funds'], net['GCB Current']]).toEqual([-80, 940]);

    const sale = await m.Sale.create({ tenantId: tenant.id, saleNumber: next('SALE'), subtotal: 50, tax: 0, total: 50, amountPaid: 50, paymentMethod: 'bank_transfer', status: 'completed' });
    await books.syncSale(tenant.id, { saleId: sale.id });
    await books.syncSale(tenant.id, { saleId: sale.id });
    expect((await ledger())['GCB Current']).toBe(990);
    await banking.setMethods(tenant.id, { bank_transfer: null });
    await sale.update({ status: 'cancelled' });
    await books.syncSale(tenant.id, { saleId: sale.id });
    net = await ledger();
    expect([net['Undeposited Funds'], net['GCB Current']]).toEqual([-80, 940]);
  });

  test('transfers, fees and other money, and taking them back', async () => {
    const bank = await addBank({ openingBalance: 500, openingDate: day(-30) });
    const momo = await banking.addAccount(tenant.id, { name: 'MTN MoMo', kind: 'mobile_money' }).then((r) => r.id);
    const loan = await m.Account.create({ tenantId: tenant.id, code: '2500', name: 'Bank Loan', type: 'liability' });
    await banking.recordMoney(tenant.id, { type: 'transfer', accountId: bank, otherAccountId: momo, direction: 'out', amount: 101, fee: 1, date: day(-3) });
    await banking.recordMoney(tenant.id, { type: 'account', accountId: bank, counterAccountId: loan.id, direction: 'in', amount: 2000, date: day(-3) });
    await entry(momo);
    const net = await ledger();
    expect(net).toMatchObject({ 'GCB Current': 2399, 'MTN MoMo': 60, 'Bank Charges': 1, Fuel: 40, 'Bank Loan': -2000 });
    const expenses = await m.Expense.findAll({ where: { tenantId: tenant.id } });
    expect(expenses.map((e) => [e.category, Number(e.amount), e.status]).sort()).toEqual([['Bank Charges', 1, 'paid'], ['Fuel', 40, 'paid']]);
    for (const item of expenses) expect((await books.syncExpense(tenant.id, item.id)).posted).toEqual([]);

    const flow = await ledgerReports.getReport(tenant.id, 'cash-flow', { startDate: day(-40), endDate: day() });
    expect(flow.difference).toEqual([0]);
    expect(flow.rows.find((r) => r.label === 'Cash at the end').amounts).toEqual([2459]);

    const recorded = await banking.getRecorded(tenant.id);
    const transfer = recorded.find((r) => r.source === 'bank_transfer');
    expect(transfer).toMatchObject({ amount: 100, hasFee: true });
    await banking.undoMoney(tenant.id, transfer.id);
    for (const item of expenses) await books.syncExpense(tenant.id, item.id);
    expect(await ledger()).toMatchObject({ 'GCB Current': 2500, 'MTN MoMo': -40, Fuel: 40 });
    expect((await ledger())['Bank Charges']).toBe(0);
    expect((await banking.getRecorded(tenant.id)).map((r) => r.source)).toEqual(['bank_entry']);
  });

  test('a statement is imported once, matched, and gaps are filled from it', async () => {
    const bank = await addBank({ openingBalance: 1000, openingDate: day(-30), methods: ['bank_transfer'] });
    const rent = await expense({ amount: 300, expenseDate: day(-6) });
    await books.syncExpense(tenant.id, rent.id);
    const { roles } = await books.resolveAccounts(tenant.id);
    const rows = [`${day(-5)},RENT,,-300,700`, `${day(-4)},SMS CHARGE,,-2.50,697.50`, `${day(-3)},POS SETTLEMENT,,97,794.50`, `${day(-2)},NOT OURS,,-9,785.50`];
    expect(await load(bank, rows, false)).toMatchObject({ count: 4, duplicates: 0, moneyIn: 97, moneyOut: 311.5, warning: null });
    expect(await load(bank, rows)).toMatchObject({ imported: 4, duplicates: 0 });
    expect(await load(bank, [...rows, `${day(-1)},LATE,,5,790.50`])).toMatchObject({ imported: 1, duplicates: 4 });

    let lines = await review(bank);
    const find = (text) => lines.find((line) => line.description === text);
    expect(find('RENT').suggestion).toMatchObject({ amount: -300, isSure: true });
    expect(find('SMS CHARGE').suggestion).toBeNull();
    await expect(banking.matchLines(tenant.id, [{ lineId: find('SMS CHARGE').id, bookLineIds: [find('RENT').suggestion.id] }])).rejects.toThrow(/add up to -300.00/);
    await banking.matchLines(tenant.id, [{ lineId: find('RENT').id, bookLineIds: [find('RENT').suggestion.id] }]);
    await banking.addFromLine(tenant.id, find('SMS CHARGE').id, { type: 'expense', category: 'Bank Charges' });
    await banking.addFromLine(tenant.id, find('POS SETTLEMENT').id, { type: 'transfer', otherAccountId: roles.undeposited.id, fee: 3 });
    await banking.excludeLine(tenant.id, find('NOT OURS').id);
    await expect(banking.addFromLine(tenant.id, find('SMS CHARGE').id, { type: 'expense', category: 'Fuel' })).rejects.toThrow(/already matched/);
    expect(await ledger()).toMatchObject({ 'GCB Current': 794.5, 'Undeposited Funds': -100, 'Bank Charges': 5.5, Rent: 300 });
    expect((await review(bank)).map((l) => l.description)).toEqual(['LATE']);
    expect(await review(bank, 'done')).toHaveLength(3);
    expect(await accountNamed('GCB Current')).toMatchObject({ balance: 794.5, toReview: 1, statement: { balance: 790.5 } });

    await banking.undoLine(tenant.id, find('POS SETTLEMENT').id);
    await banking.undoLine(tenant.id, find('NOT OURS').id);
    expect(await ledger()).toMatchObject({ 'GCB Current': 697.5, 'Bank Charges': 2.5 });
    lines = await review(bank);
    expect(lines).toHaveLength(3);
    const { latestImport } = await banking.getStatementLines(tenant.id, bank);
    expect(await banking.undoImport(tenant.id, latestImport.importId)).toEqual({ removed: 1 });

    for (const role of ['accountsReceivable', 'inventory']) {
      await expect(banking.addFromLine(tenant.id, find('POS SETTLEMENT').id, { type: 'account', counterAccountId: roles[role].id })).rejects.toThrow(/Record it there/);
    }
  });

  test('reconciling: only finishes at zero, carries forward, and protects what was checked', async () => {
    const bank = await addBank({ openingBalance: 1000, openingDate: day(-30) });
    await entry(bank, { date: day(-20), amount: 100 });
    await entry(bank, { date: day(-10), amount: 50, category: 'Rent' });
    const wrong = await entry(bank, { date: day(-12), amount: 7, category: 'Water', type: 'expense' });
    expect(wrong.expenseIds).toHaveLength(1);
    await expect(banking.startReconciliation(tenant.id, bank, { statementDate: day(-9), closingBalance: '' })).rejects.toThrow(/closing balance/);
    const { id } = await banking.startReconciliation(tenant.id, bank, { statementDate: day(-9), closingBalance: 850 });
    await expect(banking.startReconciliation(tenant.id, bank, { statementDate: day(-9), closingBalance: 850 })).rejects.toThrow(/under way/);
    let current = await banking.getReconciliation(tenant.id, id);
    expect(current).toMatchObject({ opening: 0, difference: 850 });
    expect(current.lines).toHaveLength(4);
    const ids = current.lines.filter((line) => line.amount !== -7).map((line) => line.id);
    await banking.setCleared(tenant.id, id, { lineIds: ids.slice(0, 2), isCleared: true });
    await expect(banking.finishReconciliation(tenant.id, id)).rejects.toThrow(/difference of -50.00/);
    expect(await banking.setCleared(tenant.id, id, { lineIds: ids, isCleared: true })).toMatchObject({ difference: 0, clearedCount: 3, moneyIn: 1000, moneyOut: 150 });
    await banking.finishReconciliation(tenant.id, id);
    await expect(banking.setCleared(tenant.id, id, { lineIds: ids, isCleared: false })).rejects.toThrow(/finished/);
    await expect(banking.startReconciliation(tenant.id, bank, { statementDate: day(-9), closingBalance: 1 })).rejects.toThrow(/already reconciled/);

    // The unticked line carries over; a matched line is ticked by itself.
    await entry(bank, { date: day(-3), amount: 20 });
    await load(bank, [`${day(-3)},FUEL,,-20,823`]);
    const [line] = await review(bank);
    await banking.matchLines(tenant.id, [{ lineId: line.id, bookLineIds: [line.suggestion.id] }]);
    const second = await banking.startReconciliation(tenant.id, bank, { statementDate: day(-1), closingBalance: 823 });
    current = await banking.getReconciliation(tenant.id, second.id);
    expect(current).toMatchObject({ opening: 850, difference: -7 });
    expect(current.lines.map((l) => [l.amount, l.isCleared, l.isMatched])).toEqual([[-7, false, false], [-20, true, true]]);
    await banking.setCleared(tenant.id, second.id, { lineIds: [current.lines[0].id], isCleared: true });
    await banking.finishReconciliation(tenant.id, second.id);
    await expect(banking.undoLine(tenant.id, line.id)).rejects.toThrow(/finished reconciliation/);
    await expect(banking.undoReconciliation(tenant.id, id)).rejects.toThrow(/later reconciliations/);
    expect(await accountNamed('GCB Current')).toMatchObject({ balance: 823, lastReconciled: { balance: 823, isChanged: false } });

    // Taking a checked entry out of the books shows up.
    await m.JournalEntryLine.destroy({ where: { id: ids[1] } });
    expect((await accountNamed('GCB Current')).lastReconciled.isChanged).toBe(true);
    await banking.undoReconciliation(tenant.id, second.id);
    expect(await banking.listReconciliations(tenant.id, bank)).toMatchObject([{ status: 'open' }, { status: 'finished' }]);
    await banking.undoReconciliation(tenant.id, second.id);
    expect(await banking.listReconciliations(tenant.id, bank)).toHaveLength(1);
  });

  test('a first reconciliation can start from a date, and reversed entries stay out of the way', async () => {
    const { roles } = await books.resolveAccounts(tenant.id);
    const cash = roles.cash.id;
    await entry(cash, { date: day(-60), amount: 10 });
    await entry(cash, { date: day(-50), amount: 15 });
    await entry(cash, { date: day(-5), amount: 30 });
    const { entries } = await banking.recordMoney(tenant.id, { type: 'transfer', accountId: cash, otherAccountId: roles.undeposited.id, direction: 'out', amount: 99, date: day(-4) });
    await banking.undoMoney(tenant.id, entries[0].sourceId);
    const { id } = await banking.startReconciliation(tenant.id, cash, { statementDate: day(), closingBalance: -55, startFrom: day(-20) });
    const current = await banking.getReconciliation(tenant.id, id);
    expect(current).toMatchObject({ opening: -25, difference: -30 });
    expect(current.lines.map((line) => line.amount)).toEqual([-30]);
    await banking.setCleared(tenant.id, id, { lineIds: [current.lines[0].id], isCleared: true });
    await banking.updateReconciliation(tenant.id, id, { statementDate: day(-1), closingBalance: -55 });
    await banking.finishReconciliation(tenant.id, id);
    expect((await accountNamed('Cash and Bank')).lastReconciled).toMatchObject({ balance: -55, isChanged: false });
  });

  test('an entry typed in after the statement ended still counts once it is matched to it', async () => {
    const bank = await addBank();
    await entry(bank, { date: day(-1), amount: 60 });
    await load(bank, [`${day(-5)},FUEL,,-60,-60`]);
    const [line] = await review(bank);
    expect(line.suggestion).toMatchObject({ amount: -60 });
    const early = await banking.startReconciliation(tenant.id, bank, { statementDate: day(-3), closingBalance: -60 });
    expect((await banking.getReconciliation(tenant.id, early.id)).lines).toEqual([]);
    await banking.matchLines(tenant.id, [{ lineId: line.id, bookLineIds: [line.suggestion.id] }]);
    expect(await banking.getReconciliation(tenant.id, early.id)).toMatchObject({ difference: 0, lines: [{ amount: -60, isCleared: true }] });
    await banking.updateReconciliation(tenant.id, early.id, { statementDate: day(-4), closingBalance: -60 });
    await banking.undoReconciliation(tenant.id, early.id);
    const again = await banking.startReconciliation(tenant.id, bank, { statementDate: day(-3), closingBalance: -60 });
    await banking.finishReconciliation(tenant.id, again.id);
    expect((await accountNamed('GCB Current')).lastReconciled).toMatchObject({ balance: -60, isChanged: false });
  });

  test('rejects bad input, other workspaces, and closing an account in use', async () => {
    const bank = await addBank({ methods: ['card'] });
    await expect(addBank()).rejects.toThrow(/already have an account/);
    await expect(banking.updateAccount(tenant.id, bank, { name: 'GCB Current', kind: 'bank', isActive: false })).rejects.toThrow(/Payments still go/);
    await expect(entry(bank, { date: day(2) })).rejects.toThrow(/future/);
    await expect(entry(bank, { amount: -4 })).rejects.toThrow(/above zero/);
    await expect(entry(bank, { category: 'Inventory' })).rejects.toThrow(/Bills/);
    await expect(entry(bank, { type: 'transfer', otherAccountId: bank })).rejects.toThrow(/different/);
    const other = await m.Tenant.create({ name: 'Other', slug: next('other'), businessType: 'shop' });
    await expect(banking.getStatementLines(other.id, bank)).rejects.toThrow(/Choose an account/);
    await expect(banking.recordMoney(other.id, { type: 'expense', category: 'Fuel', accountId: bank, date: day(), amount: 1 })).rejects.toThrow(/Choose an account/);
    await load(bank, [`${day(-1)},A,,5,5`]);
    const [line] = await review(bank);
    await expect(banking.excludeLine(other.id, line.id)).rejects.toThrow(/not found/);
    // Two people accepting the same line at once: only one counts.
    const { roles } = await books.resolveAccounts(tenant.id);
    const add = () => banking.addFromLine(tenant.id, line.id, { type: 'transfer', otherAccountId: roles.undeposited.id });
    const results = await Promise.allSettled([add(), add()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await ledger())['GCB Current']).toBe(5);
  });
});
