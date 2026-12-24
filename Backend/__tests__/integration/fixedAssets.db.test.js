/**
 * @jest-environment node
 *
 * Fixed assets against a real PostgreSQL database. Skipped unless BOOKS_TEST_DATABASE_URL points at a
 * local database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;
const dayjs = require('dayjs');

describeDb('fixed assets on a real database', () => {
  let m;
  let books;
  let banking;
  let closing;
  let assets;
  let check;
  let reports;
  let ledgerReports;
  let tenant;
  let cash;
  let n = 0;
  const next = (prefix) => `${prefix}-${Date.now()}-${(n += 1)}`;
  const month = (back) => dayjs().subtract(back, 'month').format('YYYY-MM');
  const inMonth = (back, date = 10) => `${month(back)}-${String(date).padStart(2, '0')}`;
  const endOf = (back) => dayjs(`${month(back)}-01`).endOf('month').format('YYYY-MM-DD');
  const today = dayjs().format('YYYY-MM-DD');
  const ledger = async (range = {}) => {
    const rows = await reports.sumByAccount(tenant.id, range);
    expect(Math.round(rows.reduce((s, r) => s + r.debit - r.credit, 0) * 100)).toBe(0);
    const net = Object.fromEntries(rows.map((r) => [r.account.name, Math.round((r.debit - r.credit) * 100) / 100]));
    return new Proxy(net, { get: (target, key) => target[key] ?? 0 });
  };
  const add = (over = {}) => assets.addAsset(tenant.id, {
    name: 'Van', kind: 'vehicle', purchaseDate: inMonth(3), cost: 1200, salvageValue: 0, lifeYears: 1, origin: 'money', accountId: cash, ...over,
  }).then((r) => r.id);
  const get = (id) => assets.getAsset(tenant.id, id);
  const nothingLeft = async () => Object.values({ ...(await ledger()) }).every((value) => value === 0);

  beforeAll(() => {
    m = require('../../models');
    books = require('../../services/bookkeepingService');
    banking = require('../../services/bankingService');
    closing = require('../../services/monthClosingService');
    assets = require('../../services/fixedAssetService');
    check = require('../../services/bookkeepingCheckService');
    reports = require('../../services/accountingReportService');
    ledgerReports = require('../../services/ledgerReportService');
  });
  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Assets Test', slug: next('assets'), businessType: 'shop' });
    await books.getSyncFrom(tenant.id);
    cash = (await books.resolveAccounts(tenant.id)).roles.cash.id;
  });
  afterAll(() => require('../../config/database').sequelize.close());

  test('a purchase moves money into the asset and charges each month that ended, once', async () => {
    const id = await add();
    let net = await ledger();
    expect([net.Vehicles, net['Cash and Bank'], net.Depreciation, net['Accumulated Depreciation']]).toEqual([1200, -1200, 300, -300]);
    expect((await ledger({ to: endOf(3) })).Depreciation).toBe(100);
    await Promise.all([assets.postDepreciation(tenant.id), assets.postDepreciation(tenant.id)]);
    expect((await ledger()).Depreciation).toBe(300);
    const asset = await get(id);
    expect(asset).toMatchObject({ depreciation: 300, value: 900, monthlyCharge: 100, lifeYears: 1, endsIn: dayjs(`${month(3)}-01`).add(11, 'month').format('YYYY-MM') });
    expect(asset.entries).toHaveLength(4);
    const list = await assets.listAssets(tenant.id);
    expect(list.totals).toEqual({ cost: 1200, depreciation: 300, value: 900, monthlyCharge: 100 });
  });

  test('uneven amounts add up exactly by the end of the life, and then charging stops', async () => {
    const id = await add({ purchaseDate: inMonth(20), cost: 1000, salvageValue: 0.01, lifeYears: 0.58 });
    const asset = await get(id);
    expect(asset).toMatchObject({ depreciation: 999.99, value: 0.01, monthlyCharge: 0, endsIn: null });
    expect(asset.entries.filter((entry) => entry.source === 'depreciation')).toHaveLength(7);
    expect((await assets.postDepreciation(tenant.id)).posted).toBe(0);
  });

  test('land is never charged', async () => {
    await add({ kind: 'land', lifeYears: null });
    expect((await ledger()).Depreciation).toBe(0);
  });

  test('something already owned comes in at what it is worth now, against the owner', async () => {
    const id = await add({ origin: 'owned', purchaseDate: inMonth(8), booksDate: inMonth(2, 1), lifeYears: 1 });
    const net = await ledger();
    // Six months were lost before it came in, and two have ended since.
    expect([net.Vehicles, net['Cash and Bank'], net['Opening Balance Equity'], net['Accumulated Depreciation'], net.Depreciation]).toEqual([1200, 0, -600, -800, 200]);
    expect(await get(id)).toMatchObject({ openingDepreciation: 600, value: 400, monthlyCharge: 100 });
    const typed = await get(await add({ origin: 'owned', purchaseDate: inMonth(8), booksDate: inMonth(2, 1), openingDepreciation: 1000 }));
    expect(typed.openingDepreciation).toBe(1000);
    expect(typed.depreciation).toBe(1066.66);
    const opening = await check.getOpeningBalances(tenant.id);
    expect(opening.accounts.some((account) => ['Vehicles', 'Accumulated Depreciation'].includes(account.name))).toBe(false);
  });

  test('one entered as an expense is moved out of that expense', async () => {
    const expense = await m.Expense.create({ tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Tools', amount: 1200, description: 'x', expenseDate: inMonth(1), status: 'paid', approvalStatus: 'approved', paymentMethod: 'cash' });
    await books.syncExpense(tenant.id, expense.id);
    const tools = (await assets.getOptions(tenant.id)).expenses.find((account) => account.name === 'Tools');
    await expect(add({ origin: 'expense', accountId: tools.id, cost: 1300 })).rejects.toThrow('Only 1200.00 is recorded under Tools');
    await add({ origin: 'expense', accountId: tools.id, purchaseDate: inMonth(1) });
    const net = await ledger();
    expect([net.Tools, net.Vehicles, net['Cash and Bank'], net.Depreciation]).toEqual([0, 1200, -1200, 100]);
  });

  test('a sale takes it off the books with a gain or loss, and can be undone', async () => {
    const id = await add();
    const { gain } = await assets.disposeAsset(tenant.id, id, { type: 'sold', date: inMonth(1), proceeds: 950, accountId: cash });
    // Charged for two months (up to the month before), so it was worth 1,000.
    expect(gain).toBe(-50);
    let net = await ledger();
    expect([net.Vehicles, net['Accumulated Depreciation'], net.Depreciation, net['Gain or Loss on Assets Sold'], net['Cash and Bank']]).toEqual([0, 0, 200, 50, -250]);
    expect((await ledger({ to: endOf(1) }))['Accumulated Depreciation']).toBe(0);
    expect(await get(id)).toMatchObject({ status: 'sold', value: 0, monthlyCharge: 0, disposalGain: -50, proceeds: 950 });
    expect((await assets.postDepreciation(tenant.id)).posted).toBe(0);
    await expect(assets.disposeAsset(tenant.id, id, { type: 'scrapped', date: today })).rejects.toMatchObject({ statusCode: 409 });

    const flow = await ledgerReports.getReport(tenant.id, 'cash-flow', { startDate: inMonth(3, 1), endDate: today });
    expect(flow.rows.find((row) => row.label === 'Net cash from investing').amounts[0]).toBe(-250);
    expect(flow.difference[0]).toBe(0);
    const sheet = await ledgerReports.getReport(tenant.id, 'balance-sheet', { startDate: today, endDate: today });
    expect(sheet.difference[0]).toBe(0);

    await assets.undoDisposal(tenant.id, id);
    net = await ledger();
    expect([net.Vehicles, net['Accumulated Depreciation'], net.Depreciation, net['Gain or Loss on Assets Sold'], net['Cash and Bank']]).toEqual([1200, -300, 300, 0, -1200]);
    await assets.disposeAsset(tenant.id, id, { type: 'scrapped', date: today });
    net = await ledger();
    expect([net.Vehicles, net['Gain or Loss on Assets Sold']]).toEqual([0, 900]);
    expect((await get(id)).status).toBe('scrapped');
  });

  test('sold above its value is a gain', async () => {
    const id = await add();
    expect((await assets.disposeAsset(tenant.id, id, { type: 'sold', date: today, proceeds: 1000, accountId: cash })).gain).toBe(100);
    expect((await ledger())['Gain or Loss on Assets Sold']).toBe(-100);
  });

  test('a longer life only changes the months still to come', async () => {
    const id = await add();
    await assets.updateAsset(tenant.id, id, { lifeYears: 2, salvageValue: 60, name: 'Big van' });
    // 1,200 - 60 - 300 charged, over the 21 months left.
    expect(await get(id)).toMatchObject({ name: 'Big van', depreciation: 300, monthlyCharge: 40 });
    await expect(assets.updateAsset(tenant.id, id, { salvageValue: 5000 })).rejects.toMatchObject({ statusCode: 400 });
  });

  test('deleting takes everything back, sold or not', async () => {
    await assets.deleteAsset(tenant.id, await add());
    expect(await nothingLeft()).toBe(true);
    const id = await add();
    await assets.disposeAsset(tenant.id, id, { type: 'sold', date: inMonth(1), proceeds: 100, accountId: cash });
    await assets.deleteAsset(tenant.id, id);
    expect(await nothingLeft()).toBe(true);
    expect((await ledger({ to: endOf(1) })).Vehicles).toBe(0);
    await expect(get(id)).rejects.toMatchObject({ statusCode: 404 });
  });

  test('closing a month charges it first, and closed months keep their figures afterwards', async () => {
    const id = await add({ purchaseDate: inMonth(2) });
    // As if the last month's charge had not run yet.
    const last = await m.JournalEntry.findOne({ where: { tenantId: tenant.id, source: 'depreciation', entryDate: endOf(1) } });
    await m.JournalEntryLine.destroy({ where: { journalEntryId: last.id } });
    await last.destroy();
    await closing.closeMonth(tenant.id, { month: month(1) });
    const before = await ledger({ to: endOf(1) });
    expect(before.Depreciation).toBe(200);

    await assets.deleteAsset(tenant.id, id);
    await add({ purchaseDate: inMonth(1), cost: 600 });
    const after = await ledger({ to: endOf(1) });
    expect([after.Depreciation, after.Vehicles]).toEqual([200, 1200]);
    const net = await ledger();
    expect([net.Depreciation, net.Vehicles]).toEqual([50, 600]);
  });

  test('a payment matched to the bank must be unmatched before the asset is deleted', async () => {
    const bank = await banking.addAccount(tenant.id, { name: 'GCB', kind: 'bank' });
    const id = await add({ accountId: bank.id, purchaseDate: inMonth(1) });
    await banking.importStatement(tenant.id, bank.id, { buffer: Buffer.from(`Date,Description,Reference,Amount,Balance\n${inMonth(1)},VAN,,-1200,0`), commit: true });
    const [line] = (await banking.getStatementLines(tenant.id, bank.id, { status: 'review' })).rows;
    expect(line.suggestion.amount).toBe(-1200);
    await banking.matchLines(tenant.id, [{ lineId: line.id, bookLineIds: [line.suggestion.id] }]);
    await expect(assets.deleteAsset(tenant.id, id)).rejects.toThrow('matched to a bank statement');
    await banking.undoLine(tenant.id, line.id);
    await assets.deleteAsset(tenant.id, id);
    expect((await ledger()).GCB).toBe(0);
  });

  test('an item from the Equipment page can be added once, and follows its sale', async () => {
    const item = await m.Equipment.create({ tenantId: tenant.id, name: 'Laptop', purchaseDate: inMonth(1), purchaseValue: 900 });
    expect((await assets.getOptions(tenant.id)).equipment).toEqual([{ id: item.id, name: 'Laptop', purchaseDate: inMonth(1), cost: 900 }]);
    const id = await add({ kind: 'computer', equipmentId: item.id });
    expect((await assets.getOptions(tenant.id)).equipment).toEqual([]);
    await expect(add({ equipmentId: item.id })).rejects.toMatchObject({ statusCode: 409 });
    await assets.disposeAsset(tenant.id, id, { type: 'scrapped', date: today });
    expect((await item.reload()).status).toBe('disposed');
    await assets.undoDisposal(tenant.id, id);
    expect((await item.reload()).status).toBe('active');
    await item.destroy();
    expect((await get(id)).name).toBe('Van');
  });

  test('refuses what does not make sense, and another business\'s records', async () => {
    const bad = (over, message) => expect(add(over)).rejects.toThrow(message);
    await bad({ name: ' ' }, 'Enter a name');
    await bad({ kind: 'constructor' }, 'what kind');
    await bad({ cost: 0 }, 'what it cost');
    await bad({ cost: 'abc' }, 'as a number');
    await bad({ salvageValue: 1300 }, 'cannot be more than the cost');
    await bad({ lifeYears: undefined }, 'how many years');
    await bad({ lifeYears: 0 }, 'how many years');
    await bad({ purchaseDate: dayjs().add(1, 'day').format('YYYY-MM-DD') }, 'in the future');
    await bad({ accountId: undefined }, 'Choose an account');
    await bad({ origin: 'owned', booksDate: inMonth(5) }, 'before it was bought');
    await bad({ origin: 'owned', booksDate: today, openingDepreciation: 1300 }, 'already lost cannot be more');
    expect(await m.FixedAsset.count({ where: { tenantId: tenant.id } })).toBe(0);

    const id = await add();
    await expect(assets.disposeAsset(tenant.id, id, { type: 'sold', date: inMonth(5), proceeds: 5, accountId: cash })).rejects.toThrow('on or after');
    const other = await m.Tenant.create({ name: 'Other', slug: next('other'), businessType: 'shop' });
    await expect(assets.getAsset(other.id, id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assets.deleteAsset(other.id, id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(assets.addAsset(other.id, { name: 'X', kind: 'other', purchaseDate: today, cost: 5, lifeYears: 1, origin: 'money', accountId: cash })).rejects.toThrow('Choose an account');
  });

  test('resetting a workspace removes its assets', async () => {
    await add();
    const { deleteTenantData } = require('../../utils/deleteTenantData');
    await m.FixedAsset.sequelize.transaction((transaction) => deleteTenantData(tenant.id, transaction, { preserveWorkspace: true }));
    expect(await m.FixedAsset.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});
