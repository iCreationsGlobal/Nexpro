/**
 * @jest-environment node
 *
 * Runs the bookkeeping against a real PostgreSQL database. Skipped unless BOOKS_TEST_DATABASE_URL points
 * at an empty local database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;

describeDb('bookkeeping on a real database', () => {
  let m;
  let books;
  let check;
  let reports;
  let tenant;
  let customer;
  let shop;
  let product;
  let n = 0;
  const day = (offset = 0) => books.dateKey(new Date(Date.now() + offset * 86400000));
  const next = (prefix) => `${prefix}-${Date.now()}-${(n += 1)}`;

  /** Ledger balances by account name, in each account's debit direction. */
  const ledger = async () => {
    const rows = await reports.sumByAccount(tenant.id, {});
    const net = Object.fromEntries(rows.map((r) => [r.account.name, Math.round((r.debit - r.credit) * 100) / 100]));
    expect(Math.round(rows.reduce((s, r) => s + r.debit - r.credit, 0) * 100)).toBe(0);
    return new Proxy(net, { get: (target, key) => target[key] ?? 0 });
  };

  const makeSale = async (over = {}, items = [{ quantity: 2, unitPrice: 57.5 }]) => {
    const sale = await m.Sale.create({
      tenantId: tenant.id, shopId: shop.id, saleNumber: next('SALE'), customerId: customer.id,
      subtotal: 100, tax: 15, total: 115, amountPaid: 115, paymentMethod: 'cash', status: 'completed', ...over,
    });
    await m.SaleItem.bulkCreate(items.map((i) => ({
      saleId: sale.id, productId: product.id, name: 'Rice', subtotal: 100, tax: 15, total: 115, ...i,
    })));
    return sale;
  };
  const makeInvoice = (over = {}) => m.Invoice.create({
    tenantId: tenant.id, customerId: customer.id, invoiceNumber: next('INV'), sourceType: 'job',
    dueDate: new Date(Date.now() + 86400000), subtotal: 100, taxRate: 15, status: 'sent', items: [], ...over,
  });

  beforeAll(() => {
    m = require('../../models');
    books = require('../../services/bookkeepingService');
    check = require('../../services/bookkeepingCheckService');
    reports = require('../../services/accountingReportService');
  });

  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Books Test', slug: next('books'), businessType: 'shop' });
    shop = await m.Shop.create({ tenantId: tenant.id, name: 'Main' });
    customer = await m.Customer.create({ tenantId: tenant.id, name: 'Ama', phone: `02${Date.now()}`.slice(0, 10) });
    product = await m.Product.create({
      tenantId: tenant.id, shopId: shop.id, name: 'Rice', costPrice: 30, sellingPrice: 57.5, quantityOnHand: 10, trackStock: true,
    });
    await books.getSyncFrom(tenant.id);
  });

  afterAll(() => m.sequelize?.close?.() || require('../../config/database').sequelize.close());

  const postAll = (tenantId, sale, invoice) => Promise.all([
    books.syncSale(tenantId, { saleId: sale.id }),
    books.syncSale(tenantId, { saleId: sale.id }),
    invoice && books.syncSale(tenantId, { invoiceId: invoice.id }),
  ]);

  test('a paid sale with its automatic invoice counts once', async () => {
    const sale = await makeSale();
    const invoice = await makeInvoice({ saleId: sale.id, sourceType: 'sale', amountPaid: 115 });
    await sale.update({ invoiceId: invoice.id });
    await postAll(tenant.id, sale, invoice);
    const l = await ledger();
    expect(l['Sales Revenue']).toBe(-100);
    expect(l['VAT Payable']).toBe(-15);
    expect(l['Cash and Bank']).toBe(115);
    expect(l['Accounts Receivable']).toBe(0);
    expect(l['Cost of Goods Sold']).toBe(60);
    expect(l.Inventory).toBe(-60);
  });

  test('a credit sale is owed, then part payments move it to cash', async () => {
    const sale = await makeSale({ status: 'pending', paymentMethod: 'credit', amountPaid: 0 });
    const invoice = await makeInvoice({ saleId: sale.id, sourceType: 'sale' });
    await postAll(tenant.id, sale, invoice);
    expect((await ledger())['Accounts Receivable']).toBe(115);

    await sale.update({ amountPaid: 40, status: 'partially_paid' });
    await books.syncSale(tenant.id, { saleId: sale.id }, { paymentMethod: 'bank_transfer' });
    await sale.update({ amountPaid: 115, status: 'completed' });
    await invoice.update({ amountPaid: 115 });
    await postAll(tenant.id, sale, invoice);
    const l = await ledger();
    expect(l['Accounts Receivable']).toBe(0);
    expect(l['Undeposited Funds']).toBe(40);
    expect(l['Cash and Bank']).toBe(75);
    expect(l['Sales Revenue']).toBe(-100);
    expect(l['Cost of Goods Sold']).toBe(60);
  });

  test('change given is not counted as money received', async () => {
    const sale = await makeSale({ amountPaid: 200, change: 85 });
    await postAll(tenant.id, sale);
    expect((await ledger())['Cash and Bank']).toBe(115);
  });

  test('cancelling or soft deleting a sale takes everything back out', async () => {
    const cancelled = await makeSale();
    const deleted = await makeSale();
    await postAll(tenant.id, cancelled);
    await postAll(tenant.id, deleted);
    await cancelled.update({ status: 'cancelled' });
    await deleted.update({ deletedAt: new Date() });
    await postAll(tenant.id, cancelled);
    await postAll(tenant.id, deleted);
    const l = await ledger();
    ['Sales Revenue', 'VAT Payable', 'Cash and Bank', 'Cost of Goods Sold', 'Inventory'].forEach((name) => expect(l[name]).toBe(0));
  });

  test('an edited then cancelled invoice follows its total, and a proforma is ignored', async () => {
    const invoice = await makeInvoice();
    await books.syncSale(tenant.id, { invoiceId: invoice.id });
    await invoice.update({ subtotal: 200 });
    await books.syncSale(tenant.id, { invoiceId: invoice.id });
    expect((await ledger())['Accounts Receivable']).toBe(230);
    await invoice.update({ status: 'cancelled' });
    await books.syncSale(tenant.id, { invoiceId: invoice.id });
    expect((await ledger())['Accounts Receivable']).toBe(0);

    const proforma = await makeInvoice({ metadata: { preBookingId: 'x', generatedFrom: 'prebooking' } });
    expect((await books.syncSale(tenant.id, { invoiceId: proforma.id })).posted).toHaveLength(0);
  });

  test('a later payment on an invoice uses the payment date', async () => {
    const invoice = await makeInvoice({ invoiceDate: new Date(Date.now() - 20 * 86400000) });
    await books.syncSale(tenant.id, { invoiceId: invoice.id });
    await invoice.update({ amountPaid: 50 });
    const { posted } = await books.syncSale(tenant.id, { invoiceId: invoice.id }, { paymentDate: day(-3) });
    expect(posted.map((j) => j.entryDate)).toEqual([day(-3)]);
    expect((await ledger())['Accounts Receivable']).toBe(65);
  });

  test('a return refunds the customer and puts the stock back at its original cost', async () => {
    const sale = await makeSale();
    await postAll(tenant.id, sale);
    await product.update({ costPrice: 99 });
    const [item] = await m.SaleItem.findAll({ where: { saleId: sale.id } });
    const saleReturn = await m.SaleReturn.create({
      tenantId: tenant.id, originalSaleId: sale.id, returnNumber: next('RET'), type: 'refund', refundAmount: 57.5, refundMethod: 'cash',
    });
    await m.SaleReturnItem.create({
      saleReturnId: saleReturn.id, saleItemId: item.id, productId: product.id, name: 'Rice', qtyReturned: 1, unitAmount: 57.5, lineRefundAmount: 57.5,
    });
    await postAll(tenant.id, sale);
    let l = await ledger();
    expect(l['Sales Returns']).toBe(50);
    expect(l['VAT Payable']).toBe(-7.5);
    expect(l['Cash and Bank']).toBe(57.5);
    expect(l['Cost of Goods Sold']).toBe(30);
    const pl = await reports.getProfitLossFromAccounting(tenant.id, day(-1), day(1));
    expect(pl).toMatchObject({ revenue: 50, cogs: 30, netProfit: 20 });

    await sale.update({ status: 'cancelled' });
    await postAll(tenant.id, sale);
    l = await ledger();
    expect(l['Sales Returns']).toBe(0);
    expect(l['Cash and Bank']).toBe(0);
  });

  test('expenses go to their own accounts, unpaid ones are owed, archived ones come out', async () => {
    const make = (over) => m.Expense.create({
      tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Rent', description: 'x', amount: 80, approvalStatus: 'approved', status: 'pending', ...over,
    });
    const rent = await make();
    const stock = await make({ category: 'Inventory', status: 'paid', amount: 20 });
    await books.syncExpense(tenant.id, rent.id);
    await books.syncExpense(tenant.id, stock.id);
    let l = await ledger();
    expect(l.Rent).toBe(80);
    expect(l['Accounts Payable']).toBe(-80);
    expect(l['Stock Received, Not Yet Billed']).toBe(20);
    await rent.update({ status: 'paid', category: 'Utilities' });
    await books.syncExpense(tenant.id, rent.id);
    l = await ledger();
    expect([l.Rent, l.Utilities, l['Accounts Payable'], l['Cash and Bank']]).toEqual([0, 80, 0, -100]);
    await rent.update({ isArchived: true });
    await books.syncExpense(tenant.id, rent.id);
    expect((await ledger())['Cash and Bank']).toBe(-20);
  });

  test('stock received raises inventory once, and missing costs are reported', async () => {
    const free = await m.Product.create({ tenantId: tenant.id, shopId: shop.id, name: 'No cost', costPrice: 0, sellingPrice: 5 });
    const move = (productId, type, quantityDelta, previousQuantity = 0) => m.ProductStockMovement.create({
      tenantId: tenant.id, productId, shopId: shop.id, type, quantityDelta, previousQuantity, newQuantity: previousQuantity + quantityDelta,
    });
    await move(product.id, 'opening', 10);
    await move(product.id, 'receive', 5);
    await move(product.id, 'count_adjustment', -1, 15);
    await move(product.id, 'count_adjustment', 4); // first count of stock never entered
    await move(product.id, 'transfer_out', -3);
    await move(free.id, 'receive', 5);
    await Promise.all([books.syncStock(tenant.id), books.syncStock(tenant.id)]);
    const l = await ledger();
    expect(l.Inventory).toBe(540);
    expect(l['Opening Balance Equity']).toBe(-420);
    expect(l['Stock Received, Not Yet Billed']).toBe(-150);
    expect(l['Stock Losses and Adjustments']).toBe(30);
    expect((await check.getBooksCheck(tenant.id)).productsWithoutCost).toBe(1);
  });

  test('the check finds what is missing, posts it, and the balance sheet balances', async () => {
    const sale = await makeSale();
    const later = { settledBefore: new Date(Date.now() + 1000) };
    expect((await check.findUnposted(tenant.id, later)).documents.map((d) => d.id)).toEqual([sale.id]);
    expect(await check.postMissing(tenant.id)).toEqual({ posted: 1, failed: [] });
    expect((await check.findUnposted(tenant.id, later)).documents).toEqual([]);

    const { accounts } = await check.getOpeningBalances(tenant.id);
    const id = (name) => accounts.find((a) => a.name === name).id;
    const save = (cash) => check.saveOpeningBalances(tenant.id, {
      date: day(-30), balances: [{ accountId: id('Cash and Bank'), amount: cash }, { accountId: id('Accounts Payable'), amount: 200 }],
    });
    await save(1000);
    await save(700);
    const l = await ledger();
    expect(l['Cash and Bank']).toBe(815);
    expect(l['Opening Balance Equity']).toBe(-500);
    const sheet = await reports.getFinancialPositionFromAccounting(tenant.id, day(1));
    expect(sheet.totalAssets).toBe(sheet.totalLiabilitiesAndEquity);
    expect(sheet.equity.retainedEarnings).toBe(40);
    const cash = await reports.getCashFlowFromAccounting(tenant.id, day(-40), day(1));
    expect(cash.netChangeInCash).toBe(115);
  });

  test('every figure in the reports equals the transactions behind it', async () => {
    const ledgerReports = require('../../services/ledgerReportService');
    const { roles } = await books.resolveAccounts(tenant.id);
    const addAccount = (code, name, type, category) => m.Account.create({ tenantId: tenant.id, code, name, type, category });
    const van = await addAccount('1500', 'Van', 'asset', 'Fixed Assets');
    const loan = await addAccount('2500', 'Bank Loan', 'liability', 'Long-term Liabilities');
    const rent = await addAccount('5300', 'Rent', 'expense', 'Operating Expense');
    const odd = await addAccount('9000', 'Unsorted', 'other', 'Other');
    const post = (entryDate, lines, source = null) => require('../../services/accountingService').createJournalEntry({
      tenantId: tenant.id, status: 'posted', entryDate, source, description: 'Test',
      lines: lines.map(([account, amount]) => ({ accountId: account.id, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) })),
    });
    await post('2024-12-31', [[roles.cash, 500], [roles.openingEquity, -500]], 'opening_balance');
    await post('2025-06-10', [[roles.cash, 230], [roles.revenue, -200], [roles.vatPayable, -30]]); // last year
    await post('2025-06-11', [[rent, 50], [roles.cash, -50]]);
    await post('2026-02-01', [[roles.accountsReceivable, 115], [roles.revenue, -100], [roles.vatPayable, -15]]);
    await post('2026-02-01', [[roles.cogs, 60], [roles.inventory, -60]]);
    await post('2026-02-15', [[roles.undeposited, 40], [roles.accountsReceivable, -40]]);
    await post('2026-02-16', [[roles.cash, 40], [roles.undeposited, -40]]); // only moves between cash accounts
    await post('2026-02-20', [[roles.vatPayable, 30], [roles.cash, -30]]); // VAT paid over
    await post('2026-02-28', [[rent, 25], [roles.cash, -25]]);
    await post('2026-03-01', [[van, 300], [roles.cash, -100], [loan, -200]]); // part cash, part loan
    await post('2026-03-02', [[odd, 7], [roles.cash, -7]]);

    const drillAll = async (data) => {
      for (const row of data.rows.filter((r) => ['account', 'cash'].includes(r.drill?.type))) {
        for (let i = 0; i < data.columns.length; i += 1) {
          const range = row.ranges?.[i] || data.columns[i].range;
          const found = await ledgerReports.getTransactions(tenant.id, {
            accountId: row.drill.accountId, cashGroup: row.drill.group, startDate: range.from, endDate: range.to, limit: 500,
          });
          expect(found.rows).toHaveLength(found.count);
          expect(found.rows.length ? found.rows[found.rows.length - 1].balance : found.opening).toBe(found.closing);
          const label = data.columns[i].label;
          let expected = found.closing;
          if (label === 'Opening balance') expected = found.opening;
          if (label === 'Debit') expected = data.report === 'general-ledger' ? found.debit : Math.max(found.debit - found.credit, 0);
          if (label === 'Credit') expected = data.report === 'general-ledger' ? found.credit : Math.max(found.credit - found.debit, 0);
          expect([row.label, label, row.amounts[i]]).toEqual([row.label, label, expected]);
        }
      }
    };
    const get = async (report, over = {}) => {
      const data = await ledgerReports.getReport(tenant.id, report, { startDate: '2026-01-01', endDate: '2026-03-31', ...over });
      await drillAll(data);
      return { ...data, of: (label) => data.rows.find((r) => r.label === label)?.amounts };
    };

    const pl = await get('profit-loss', { compare: 'lastYear', startDate: '2026-01-01', endDate: '2026-12-31' });
    expect(pl.of('Total income')).toEqual([100, 200]);
    expect(pl.of('Gross profit')).toEqual([40, 200]);
    expect(pl.of('Net profit')).toEqual([8, 150]);
    expect(pl.of('Net profit margin')).toEqual([8, 75]);
    const monthly = await get('profit-loss', { compare: 'months' });
    expect(monthly.columns.map((c) => c.label)).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026', 'Total']);
    expect(monthly.of('Net profit')).toEqual([0, 15, -7, 8]);

    const sheet = await get('balance-sheet', { compare: 'lastYear' });
    expect(sheet.difference).toEqual([0, 0]);
    expect(sheet.of('Profit from earlier years')).toEqual([150, 0]);
    expect(sheet.of('Profit this year')).toEqual([8, 0]);
    expect(sheet.of('Total assets')).toEqual([873, 500]);

    const cash = await get('cash-flow');
    expect(cash.difference).toEqual([0]);
    expect(cash.of('Money from customers')).toEqual([40]);
    expect(cash.of('Staff pay and taxes')).toEqual([-30]);
    expect(cash.of('Paid for expenses')).toEqual([-25]);
    expect(cash.of('Equipment and other long-term assets')).toEqual([-300]);
    expect(cash.of('Owner money and loans')).toEqual([200]);
    expect([cash.of('Cash at the start'), cash.of('Cash at the end')]).toEqual([[680], [558]]);
    const allCash = await get('cash-flow', { startDate: '2024-01-01' });
    expect(allCash.of('Opening balances entered')).toEqual([500]);
    expect(allCash.difference).toEqual([0]);
    expect(allCash.of('Money from customers')).toEqual([270]);

    const trial = await get('trial-balance');
    expect(trial.difference).toEqual([0]);
    expect(trial.of('Sales Revenue')).toEqual([0, 100]);
    expect(trial.of('Profit from earlier years')).toEqual([0, 150]);
    const general = await get('general-ledger');
    expect(general.of('Cash and Bank')).toEqual([680, 40, 162, 558]);
    expect(general.of('Rent')).toEqual([0, 25, 0, 25]);

    // Paging keeps the running balance, and another workspace sees nothing.
    const query = { accountId: roles.cash.id, startDate: '2026-01-01', endDate: '2026-03-31', limit: 2 };
    const second = await ledgerReports.getTransactions(tenant.id, { ...query, page: 2 });
    expect(second.rows.map((r) => r.balance)).toEqual([665, 565]);
    expect(second.rows[1].otherAccounts).toBe('Bank Loan, Van');
    const other = await m.Tenant.create({ name: 'Other', slug: next('other'), businessType: 'shop' });
    await expect(ledgerReports.getTransactions(other.id, query)).rejects.toMatchObject({ statusCode: 404 });
    for (const report of ledgerReports.REPORTS) {
      const empty = await ledgerReports.getReport(other.id, report, { startDate: '2026-01-01', endDate: '2026-03-31' });
      expect([report, empty.isEmpty]).toEqual([report, true]);
    }
  });

  describe('entries from before the start date', () => {
    const oldEntry = async (source, sourceId, lines) => {
      const { roles } = await books.resolveAccounts(tenant.id);
      return require('../../services/accountingService').createJournalEntry({
        tenantId: tenant.id, status: 'posted', source, sourceId,
        lines: lines.map(([role, amount]) => ({ accountId: roles[role].id, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) })),
      });
    };
    const age = (table, id) => require('../../config/database').sequelize.query(
      `UPDATE ${table} SET "createdAt" = now() - interval '60 days', "updatedAt" = now() - interval '60 days' WHERE id = '${id}'`
    );

    test('double counted sales are left alone and shown in the preview', async () => {
      const sale = await makeSale();
      const invoice = await makeInvoice({ saleId: sale.id, sourceType: 'sale', amountPaid: 115 });
      await oldEntry('sale_revenue', sale.id, [['cash', 115], ['revenue', -100], ['vatPayable', -15]]);
      await oldEntry('invoice_revenue', invoice.id, [['accountsReceivable', 115], ['revenue', -100], ['vatPayable', -15]]);
      await oldEntry('sale_cogs', sale.id, [['cogs', 60], ['inventory', -60]]);
      await age('sales', sale.id);
      await age('invoices', invoice.id);

      await postAll(tenant.id, sale, invoice);
      expect((await ledger())['Sales Revenue']).toBe(-200);
      const preview = await check.previewPastCorrections(tenant.id);
      expect(preview.documents).toEqual({ sales: 1, invoices: 0, expenses: 0 });
      expect(preview.profitChange).toBe(-100);
      expect(Object.fromEntries(preview.changes.map((c) => [c.name, c.change]))).toEqual({
        'Accounts Receivable': -115, 'Sales Revenue': -100, 'VAT Payable': -15,
      });
      expect((await ledger())['Sales Revenue']).toBe(-200);

      const profit = () => require('../../services/ledgerReportService').getReport(tenant.id, 'profit-loss', { startDate: day(-1), endDate: day(1) });
      expect((await profit()).olderEntries).toBeNull();
      await require('../../config/database').sequelize.query(
        `UPDATE journal_entries SET "createdAt" = now() - interval '60 days' WHERE "tenantId" = '${tenant.id}'`
      );
      expect((await profit()).olderEntries).toEqual({ before: expect.any(String) });
    });

    test('a new payment on an older invoice is posted', async () => {
      const invoice = await makeInvoice();
      await oldEntry('invoice_revenue', invoice.id, [['accountsReceivable', 115], ['revenue', -100], ['vatPayable', -15]]);
      await age('invoices', invoice.id);
      await invoice.reload();
      await invoice.update({ amountPaid: 115 });
      await books.syncSale(tenant.id, { invoiceId: invoice.id });
      const l = await ledger();
      expect([l['Accounts Receivable'], l['Cash and Bank'], l['Sales Revenue']]).toEqual([0, 115, -100]);
    });
  });

  test('changes made anywhere in the app are picked up, but unrelated saves are not', async () => {
    const { registerBookkeepingHooks, changesBooks } = require('../../services/bookkeepingHooks');
    registerBookkeepingHooks();
    const sale = await makeSale();
    await new Promise((resolve) => { setTimeout(resolve, 4000); });
    expect((await ledger())['Sales Revenue']).toBe(-100);
    await sale.update({ status: 'cancelled' });
    await new Promise((resolve) => { setTimeout(resolve, 4000); });
    expect((await ledger())['Sales Revenue']).toBe(0);
    sale.set('notes', 'called customer');
    sale.set('total', '115.00');
    expect(changesBooks(sale, { amounts: ['total'], states: { status: String } })).toBe(false);
  }, 15000);
});
