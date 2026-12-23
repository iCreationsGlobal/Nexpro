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
