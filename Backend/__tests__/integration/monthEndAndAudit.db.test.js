/**
 * @jest-environment node
 *
 * Closing months and the audit trail against a real PostgreSQL database. Skipped unless
 * BOOKS_TEST_DATABASE_URL points at a local database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;
const dayjs = require('dayjs');

describeDb('month end and audit trail on a real database', () => {
  let m;
  let sequelize;
  let books;
  let banking;
  let bills;
  let accounting;
  let closing;
  let audit;
  let reports;
  let recurring;
  let context;
  let tenant;
  let user;
  let n = 0;
  const next = (prefix) => `${prefix}-${Date.now()}-${(n += 1)}`;
  const month = (back) => dayjs().subtract(back, 'month').format('YYYY-MM');
  const inMonth = (back, date = 10) => `${month(back)}-${String(date).padStart(2, '0')}`;
  const firstOfThisMonth = dayjs().startOf('month').format('YYYY-MM-DD');
  const as = (person, task, extra = {}) => new Promise((resolve, reject) => {
    context.requestContext({ user: person, ...extra }, {}, () => task().then(resolve, reject));
  });
  const ledger = async (range = {}) => {
    const rows = await reports.sumByAccount(tenant.id, range);
    expect(Math.round(rows.reduce((s, r) => s + r.debit - r.credit, 0) * 100)).toBe(0);
    const net = Object.fromEntries(rows.map((r) => [r.account.name, Math.round((r.debit - r.credit) * 100) / 100]));
    return new Proxy(net, { get: (target, key) => target[key] ?? 0 });
  };
  const expense = (over = {}) => m.Expense.create({
    tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Rent', amount: 100, description: 'x', expenseDate: inMonth(1), status: 'paid', approvalStatus: 'approved', paymentMethod: 'cash', ...over,
  });
  const close = (back) => closing.closeMonth(tenant.id, { month: month(back) }, { userId: user.id });
  const accountId = async (role) => (await books.resolveAccounts(tenant.id)).roles[role].id;
  const typed = async (entryDate, over = {}) => accounting.createJournalEntry({
    tenantId: tenant.id, description: 'Typed in', entryDate, status: 'posted', source: 'manual', userId: user.id,
    lines: [{ accountId: await accountId('cash'), debit: 50 }, { accountId: await accountId('openingEquity'), credit: 50 }], ...over,
  });
  /** Events are written just after the change is saved. */
  const events = async (query = {}, atLeast = 1) => {
    for (let i = 0; i < 40; i += 1) {
      const found = await audit.getEvents(tenant.id, query);
      if (found.count >= atLeast) return found;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return audit.getEvents(tenant.id, query);
  };
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 200); });

  beforeAll(() => {
    m = require('../../models');
    ({ sequelize } = require('../../config/database'));
    books = require('../../services/bookkeepingService');
    banking = require('../../services/bankingService');
    bills = require('../../services/supplierBillService');
    accounting = require('../../services/accountingService');
    closing = require('../../services/monthClosingService');
    audit = require('../../services/auditTrailService');
    reports = require('../../services/accountingReportService');
    recurring = require('../../services/recurringJournalService');
    context = require('../../utils/requestContext');
    audit.registerAuditTrail();
  });
  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Month End Test', slug: next('month-end'), businessType: 'shop' });
    user = await m.User.create({ name: 'Efua', email: `${next('efua')}@example.com`, password: 'Secret123!' });
    await books.getSyncFrom(tenant.id);
  });
  afterAll(() => sequelize.close());

  describe('closing a month', () => {
    test('late items count on the first open day, typed entries are refused, and closed figures stay', async () => {
      const early = await expense({ amount: 100 });
      await books.syncExpense(tenant.id, early.id);
      await close(1);
      const range = { from: `${month(1)}-01`, to: dayjs(`${month(1)}-01`).endOf('month').format('YYYY-MM-DD') };
      const before = await ledger(range);
      expect(before.Rent).toBe(100);

      const late = await expense({ amount: 30 });
      await books.syncExpense(tenant.id, late.id);
      await early.update({ amount: 90 });
      await books.syncExpense(tenant.id, early.id);
      await books.syncExpense(tenant.id, early.id);
      expect((await ledger(range)).Rent).toBe(100);
      expect((await ledger({ from: firstOfThisMonth })).Rent).toBe(20);

      await expect(typed(inMonth(1))).rejects.toMatchObject({ statusCode: 400, errorCode: 'BOOKS_CLOSED' });
      await expect(typed(dayjs().format('YYYY-MM-DD'))).resolves.toBeTruthy();

      const data = await closing.getClosing(tenant.id);
      expect(data.closedThrough).toBe(range.to);
      expect(data.canClose).toEqual([]);
      expect(data.month).toBe(null);
      expect(data.late.rows.map((row) => [row.date, row.documentDate])).toContainEqual([firstOfThisMonth, inMonth(1)]);
      expect(data.history[0]).toMatchObject({ action: 'closed', month: month(1), name: 'Efua' });
    });

    test('closing posts what was missing first, and a month cannot be closed twice or before it ends', async () => {
      await expense({ amount: 70, createdAt: new Date() });
      await sequelize.query(`UPDATE expenses SET "createdAt" = NOW() - INTERVAL '3 minutes', "updatedAt" = NOW() - INTERVAL '3 minutes' WHERE "tenantId" = '${tenant.id}'`);
      const open = await closing.getClosing(tenant.id);
      expect(open.checks.find((c) => c.key === 'unposted').count).toBe(1);
      await expect(closing.closeMonth(tenant.id, { month: dayjs().format('YYYY-MM') })).rejects.toThrow('has not ended yet');
      await expect(closing.closeMonth(tenant.id, { month: '2026-13' })).rejects.toThrow('Choose a month');
      await close(1);
      expect((await ledger({ to: dayjs(firstOfThisMonth).subtract(1, 'day').format('YYYY-MM-DD') })).Rent).toBe(70);
      await expect(close(1)).rejects.toThrow('already closed');
      await expect(close(2)).rejects.toThrow('already closed');
    });

    test('two people closing at once leaves one closing', async () => {
      const results = await Promise.allSettled([close(1), close(1)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await closing.getClosing(tenant.id)).history).toHaveLength(1);
    });

    test('reopening needs a reason, opens later months too, and allows typed entries again', async () => {
      await typed(inMonth(3));
      await close(1);
      await expect(closing.reopenMonth(tenant.id, { month: month(2) }, { userId: user.id })).rejects.toThrow('Say why');
      await closing.reopenMonth(tenant.id, { month: month(2), reason: 'Wrong rent' }, { userId: user.id });
      const data = await closing.getClosing(tenant.id);
      expect(data.closedThrough.slice(0, 7)).toBe(month(3));
      expect(data.canClose).toEqual([month(1), month(2)]);
      expect(data.month).toBe(month(2));
      expect(data.history[0]).toMatchObject({ action: 'reopened', reason: 'Wrong rent' });
      await expect(typed(inMonth(2))).resolves.toBeTruthy();
      await expect(typed(inMonth(3))).rejects.toMatchObject({ errorCode: 'BOOKS_CLOSED' });
      await closing.reopenMonth(tenant.id, { month: null, reason: 'Start again' }, { userId: user.id });
      expect((await closing.getClosing(tenant.id)).closedThrough).toBe(null);
    });

    test('the checks list what is left to settle', async () => {
      const bank = await banking.addAccount(tenant.id, { name: 'GCB', kind: 'bank', openingBalance: 500, openingDate: inMonth(1, 1) });
      await banking.importStatement(tenant.id, bank.id, { buffer: Buffer.from(`Date,Description,Reference,Amount,Balance\n${inMonth(1)},SMS,,-10,490`), commit: true });
      await typed(inMonth(1), { status: 'draft', description: 'Unfinished' });
      await expense({ approvalStatus: 'pending_approval', status: 'pending' });
      const spent = await expense({ amount: 40 });
      await books.syncExpense(tenant.id, spent.id);
      await recurring.createRecurringJournal({
        tenantId: tenant.id, userId: user.id, name: 'Insurance', amount: 5, startDate: inMonth(1), debitAccountId: await accountId('cogs'), creditAccountId: await accountId('cash'),
      });
      const { checks, figures } = await closing.getClosing(tenant.id);
      const counts = Object.fromEntries(checks.map((c) => [c.key, c.count]));
      expect(counts).toMatchObject({ unposted: 0, statementLines: 1, unreconciled: 1, belowZero: 1, drafts: 1, expenses: 1, payroll: 0, recurring: 1 });
      expect(figures).toEqual({ income: 0, costs: 40, profit: -40 });
    });

    test('bills and payments that come late move, a banking entry is refused, and a closed sale cannot be deleted', async () => {
      const sale = await m.Sale.create({ tenantId: tenant.id, saleNumber: next('SALE'), subtotal: 50, tax: 0, total: 50, amountPaid: 50, paymentMethod: 'cash', status: 'completed', createdAt: new Date(`${inMonth(1)}T10:00:00`) });
      await books.syncSale(tenant.id, { saleId: sale.id });
      await close(1);
      const vendor = await m.Vendor.create({ tenantId: tenant.id, name: 'Kojo' });
      const bill = await bills.createBill(tenant.id, { vendorId: vendor.id, billDate: inMonth(1), lines: [{ kind: 'expense', category: 'Fuel', amount: 90 }] });
      await bills.payBills(tenant.id, { paymentDate: inMonth(1, 12), paymentMethod: 'cash', allocations: [{ billId: bill.id, amount: 90 }] });
      const open = await ledger({ from: firstOfThisMonth });
      expect([open.Fuel, open['Accounts Payable'], open['Cash and Bank']]).toEqual([90, 0, -90]);
      await expect(banking.recordMoney(tenant.id, { type: 'expense', category: 'Fuel', accountId: await accountId('cash'), date: inMonth(1), amount: 5, direction: 'out' })).rejects.toMatchObject({ errorCode: 'BOOKS_CLOSED' });
      await expect(sequelize.transaction((transaction) => accounting.reverseAndDestroyJournalEntries({ tenantId: tenant.id, sources: [{ source: 'sale_revenue', sourceId: sale.id }], transaction }))).rejects.toMatchObject({ errorCode: 'BOOKS_CLOSED' });
    });

    test('a recurring entry due in a closed month is posted once, on the first open day', async () => {
      const schedule = await recurring.createRecurringJournal({
        tenantId: tenant.id, userId: user.id, name: 'Insurance', amount: 5, startDate: inMonth(1), debitAccountId: await accountId('cogs'), creditAccountId: await accountId('cash'),
      });
      await close(1);
      await recurring.runDueSchedules({ tenantId: tenant.id });
      await recurring.runDueSchedules({ tenantId: tenant.id });
      const runs = await recurring.getRecurringRuns(tenant.id, schedule.id);
      expect(runs.every((run) => run.status === 'success')).toBe(true);
      expect((await ledger({ from: firstOfThisMonth }))['Cost of Goods Sold']).toBe(5 * runs.length);
    });
  });

  describe('audit trail', () => {
    test('records who changed what, with old and new values', async () => {
      const item = await as(user, () => expense({ amount: 100 }));
      await as(user, () => item.update({ amount: 80 }));
      await item.update({ amount: '80.00' });
      await item.update({ notes: 'not watched' });
      await item.update({ status: 'pending' });
      const { rows, people } = await events({ type: 'expense' }, 3);
      expect(rows).toHaveLength(3);
      expect(rows[2]).toMatchObject({ action: 'added', userName: 'Efua', amount: 100, isSupport: false });
      expect(rows[1]).toMatchObject({ action: 'changed', userId: user.id, changes: { amount: { from: 100, to: 80 } } });
      expect(rows[0]).toMatchObject({ userId: null, changes: { status: { from: 'paid', to: 'pending' } } });
      expect(people).toEqual([{ id: user.id, name: 'Efua' }]);
      expect((await audit.getEvents(tenant.id, { userId: 'automatic' })).rows.every((row) => row.userId === null)).toBe(true);
      expect((await audit.getEvents(tenant.id, { search: item.expenseNumber })).count).toBe(3);
      expect((await audit.getEvents(tenant.id, { search: '100%' })).count).toBe(0);
    });

    test('a change that is undone leaves nothing, and one inside a savepoint waits for the whole', async () => {
      await expect(sequelize.transaction(async (transaction) => {
        await m.Expense.create({ tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Rent', amount: 5, description: 'x', expenseDate: inMonth(1), paymentMethod: 'cash' }, { transaction });
        await sequelize.transaction({ transaction }, (inner) => m.Expense.create({ tenantId: tenant.id, expenseNumber: next('EXP'), category: 'Rent', amount: 6, description: 'x', expenseDate: inMonth(1), paymentMethod: 'cash' }, { transaction: inner }));
        throw new Error('undo');
      })).rejects.toThrow('undo');
      await settle();
      expect((await audit.getEvents(tenant.id, { type: 'expense' })).count).toBe(0);
    });

    test('many rows changed or deleted at once are each recorded', async () => {
      await expense({ amount: 1 });
      await expense({ amount: 2 });
      await events({ type: 'expense' }, 2);
      await m.Expense.update({ category: 'Fuel' }, { where: { tenantId: tenant.id } });
      const changed = await events({ type: 'expense', action: 'changed' }, 2);
      expect(changed.rows.map((row) => row.changes)).toEqual(Array(2).fill({ category: { from: 'Rent', to: 'Fuel' } }));
      await m.Expense.destroy({ where: { tenantId: tenant.id } });
      expect((await events({ type: 'expense', action: 'deleted' }, 2)).count).toBe(2);
    });

    test('names suppliers, shows journal amounts, and leaves out entries posted from other records', async () => {
      const [a, b] = await Promise.all(['Kojo', 'Yaa'].map((name) => m.Vendor.create({ tenantId: tenant.id, name })));
      const item = await expense({ vendorId: a.id });
      await item.update({ vendorId: b.id });
      await books.syncExpense(tenant.id, item.id);
      await typed(inMonth(1));
      const { rows } = await events({ type: 'expense', action: 'changed' });
      expect(rows[0].changes.vendorId).toEqual({ from: 'Kojo', to: 'Yaa' });
      const journals = await events({ type: 'journal' });
      expect(journals.rows).toHaveLength(1);
      expect(journals.rows[0]).toMatchObject({ label: 'Typed in', amount: 50 });
    });

    test('closing, reopening and payment accounts are recorded, and support is marked', async () => {
      await as(user, () => close(1), { isSupportAccess: true });
      await as(user, () => closing.reopenMonth(tenant.id, { month: null, reason: 'Check' }, { userId: user.id }));
      const { rows } = await events({ type: 'month' }, 2);
      expect(rows.map((row) => [row.action, row.note, row.isSupport])).toEqual([['reopened', 'Check', false], ['closed', null, true]]);
    });

    test('a failure to record never stops the change', async () => {
      const spy = jest.spyOn(m.AuditEvent, 'create').mockRejectedValue(new Error('down'));
      const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(expense()).resolves.toBeTruthy();
      await settle();
      expect(quiet).toHaveBeenCalled();
      spy.mockRestore();
      quiet.mockRestore();
    });

    test('resetting a workspace clears its trail', async () => {
      await expense();
      await events({ type: 'expense' });
      const { deleteTenantData } = require('../../utils/deleteTenantData');
      await sequelize.transaction((transaction) => deleteTenantData(tenant.id, transaction, { preserveWorkspace: true }));
      await settle();
      expect(await m.AuditEvent.count({ where: { tenantId: tenant.id } })).toBe(0);
    });

    test('refuses filters it does not know', async () => {
      await expect(audit.getEvents(tenant.id, { type: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
      await expect(audit.getEvents(tenant.id, { startDate: '2026-02-31' })).rejects.toMatchObject({ statusCode: 400 });
    });
  });
});
