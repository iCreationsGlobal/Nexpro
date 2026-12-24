/**
 * @jest-environment node
 *
 * Budgets against a real PostgreSQL database. Skipped unless BOOKS_TEST_DATABASE_URL points at a local
 * database that already has the app's tables.
 */
const url = process.env.BOOKS_TEST_DATABASE_URL || '';
const isLocal = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
const describeDb = isLocal ? describe : describe.skip;
if (isLocal) process.env.DATABASE_URL = url;

describeDb('budgets on a real database', () => {
  let m;
  let books;
  let budgets;
  let accounting;
  let audit;
  let tenant;
  let roles;
  let n = 0;
  const year = new Date().getFullYear();
  const every = (amount) => Array(12).fill(amount);
  const row = (data, name) => data.accounts.find((account) => account.name === name);
  const post = (entryDate, debit, credit, amount, status = 'posted') => accounting.createJournalEntry({
    tenantId: tenant.id, description: 'x', entryDate, status, lines: [{ accountId: debit, debit: amount }, { accountId: credit, credit: amount }],
  });
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 200); });

  beforeAll(() => {
    m = require('../../models');
    books = require('../../services/bookkeepingService');
    budgets = require('../../services/budgetService');
    accounting = require('../../services/accountingService');
    audit = require('../../services/auditTrailService');
  });
  beforeEach(async () => {
    tenant = await m.Tenant.create({ name: 'Budget Test', slug: `budget-${Date.now()}-${(n += 1)}`, businessType: 'shop' });
    ({ roles } = await books.resolveAccounts(tenant.id));
  });
  afterAll(() => require('../../config/database').sequelize.close());

  test('shows posted figures by month, in the direction people expect, for this year and last', async () => {
    await post(`${year}-01-31`, roles.cash.id, roles.revenue.id, 500);
    await post(`${year}-01-02`, roles.cogs.id, roles.cash.id, 200);
    await post(`${year}-01-03`, roles.salesReturns.id, roles.cash.id, 20);
    await post(`${year - 1}-12-31`, roles.cash.id, roles.revenue.id, 70);
    await post(`${year}-02-01`, roles.cash.id, roles.revenue.id, 999, 'draft');
    const data = await budgets.getBudget(tenant.id, { year: String(year) });
    expect(data.hasBudget).toBe(false);
    expect(row(data, 'Sales Revenue')).toMatchObject({ group: 'income', actual: [500, ...Array(11).fill(0)], lastYear: [...Array(11).fill(0), 70], budget: every(0) });
    expect(row(data, 'Cost of Goods Sold')).toMatchObject({ group: 'cogs', actual: [200, ...Array(11).fill(0)] });
    expect(row(data, 'Sales Returns')).toMatchObject({ canPlan: false, actual: [-20, ...Array(11).fill(0)] });
    expect(row(data, 'Cash and Bank')).toBeUndefined();
  });

  test('saves only what is sent, removes an emptied account, and records the change', async () => {
    await budgets.saveBudget(tenant.id, { year, lines: [{ accountId: roles.revenue.id, amounts: every(100.005) }, { accountId: roles.cogs.id, amounts: every('40') }] });
    let data = await budgets.saveBudget(tenant.id, { year, lines: [{ accountId: roles.cogs.id, amounts: every(0) }] });
    expect(row(data, 'Sales Revenue').budget).toEqual(every(100.01));
    expect(row(data, 'Cost of Goods Sold').budget).toEqual(every(0));
    expect(await m.BudgetLine.count({ where: { tenantId: tenant.id } })).toBe(1);
    data = await budgets.getBudget(tenant.id, { year: year + 1 });
    expect(data.hasBudget).toBe(false);
    await budgets.saveBudget(tenant.id, { year, lines: [{ accountId: roles.revenue.id, amounts: every(100.01) }] });
    await settle();
    const { rows } = await audit.getEvents(tenant.id, { type: 'budget' });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ label: `Budget for ${year}`, changes: { 'Cost of Goods Sold': { from: 480, to: 0 } } });
  });

  test('two people saving the same account at once does not fail', async () => {
    const save = (amount) => budgets.saveBudget(tenant.id, { year, lines: [{ accountId: roles.revenue.id, amounts: every(amount) }] });
    await Promise.all([save(1), save(2), save(3)]);
    expect(await m.BudgetLine.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  test('refuses what does not make sense, and another business\'s accounts', async () => {
    const bad = (line, message) => expect(budgets.saveBudget(tenant.id, { year, lines: [line] })).rejects.toThrow(message);
    await bad({ accountId: roles.cash.id, amounts: every(1) }, 'income and cost accounts');
    await bad({ accountId: roles.salesReturns.id, amounts: every(1) }, 'cannot have a budget');
    await bad({ accountId: roles.revenue.id, amounts: every(-1) }, 'zero or more');
    await bad({ accountId: roles.revenue.id, amounts: [1] }, 'zero or more');
    await bad({ accountId: roles.revenue.id, amounts: [...Array(11).fill(1), null] }, 'zero or more');
    await expect(budgets.saveBudget(tenant.id, { year, lines: [] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(budgets.getBudget(tenant.id, { year: '20x6' })).rejects.toMatchObject({ statusCode: 400 });
    const other = await m.Tenant.create({ name: 'Other', slug: `other-${Date.now()}-${(n += 1)}`, businessType: 'shop' });
    await expect(budgets.saveBudget(other.id, { year, lines: [{ accountId: roles.revenue.id, amounts: every(1) }] })).rejects.toMatchObject({ statusCode: 400 });
  });

  test('resetting a workspace removes its budgets', async () => {
    await budgets.saveBudget(tenant.id, { year, lines: [{ accountId: roles.revenue.id, amounts: every(1) }] });
    const { deleteTenantData } = require('../../utils/deleteTenantData');
    await m.BudgetLine.sequelize.transaction((transaction) => deleteTenantData(tenant.id, transaction, { preserveWorkspace: true }));
    expect(await m.BudgetLine.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});
