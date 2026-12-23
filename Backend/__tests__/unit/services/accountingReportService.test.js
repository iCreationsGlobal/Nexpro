jest.mock('../../../models', () => ({
  AccountBalance: {
    count: jest.fn(),
    findAll: jest.fn()
  },
  Account: {
    findAll: jest.fn()
  },
  JournalEntry: {},
  JournalEntryLine: {
    findAll: jest.fn()
  }
}));

jest.mock('../../../utils/tenantUtils', () => ({
  applyTenantFilter: jest.fn((_tenantId, where) => where)
}));

jest.mock('../../../config/accountingAccountCodes', () => ({
  getAccountCodes: jest.fn()
}));

const { Op } = require('sequelize');
const { Account, JournalEntryLine } = require('../../../models');
const { getAccountCodes } = require('../../../config/accountingAccountCodes');
const accountingReportService = require('../../../services/accountingReportService');

describe('accountingReportService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getAccountCodes.mockResolvedValue({
      cash: '1000',
      undeposited: '1200'
    });
  });

  it('separates COGS, operating expenses, gross profit, and net profit', async () => {
    JournalEntryLine.findAll.mockResolvedValue([
      { debit: 0, credit: 1000, account: { type: 'revenue', category: 'Sales' } },
      { debit: 400, credit: 0, account: { type: 'cogs', category: 'Inventory COGS' } },
      { debit: 150, credit: 0, account: { type: 'expense', category: 'Rent' } }
    ]);

    const result = await accountingReportService.getProfitLossFromAccounting(
      'tenant-1',
      '2026-01-01',
      '2026-01-31'
    );

    expect(result).toMatchObject({
      revenue: 1000,
      cogs: 400,
      operatingExpenses: 150,
      expenses: 550,
      grossProfit: 600,
      netProfit: 450,
      grossProfitMargin: 60,
      netProfitMargin: 45,
      profitMargin: 45
    });
  });

  it('uses exact dates, not whole months', async () => {
    JournalEntryLine.findAll.mockResolvedValue([]);
    await accountingReportService.getProfitLossFromAccounting('tenant-1', '2026-12-10', '2026-12-20');
    const [{ include }] = JournalEntryLine.findAll.mock.calls[0];
    expect(include[0].where).toMatchObject({
      status: 'posted',
      entryDate: { [Op.gte]: '2026-12-10', [Op.lte]: '2026-12-20' }
    });
  });

  it('balances the balance sheet by including profit to date', async () => {
    getAccountCodes.mockResolvedValue({ accountsReceivable: '1100', inventory: '1300' });
    JournalEntryLine.findAll.mockResolvedValue([
      { debit: 900, credit: 100, account: { type: 'asset', code: '1000', name: 'Cash' } },
      { debit: 200, credit: 0, account: { type: 'asset', code: '1100', name: 'Accounts Receivable' } },
      { debit: 0, credit: 150, account: { type: 'liability', code: '2141', name: 'VAT Payable' } },
      { debit: 0, credit: 300, account: { type: 'equity', code: '3900', name: 'Opening Balance Equity' } },
      { debit: 0, credit: 1000, account: { type: 'income', code: '4110', name: 'Sales' } },
      { debit: 450, credit: 0, account: { type: 'expense', code: '5300', name: 'Rent' } }
    ]);
    const result = await accountingReportService.getFinancialPositionFromAccounting('tenant-1', '2026-12-31');
    expect(result.assets).toMatchObject({ receivables: 200, total: 1000 });
    expect(result.equity).toMatchObject({ retainedEarnings: 550, total: 850 });
    expect(result.totalAssets).toBe(result.totalLiabilitiesAndEquity);
  });

  it('derives cash flow from cash account journal debits and credits', async () => {
    Account.findAll.mockResolvedValue([{ id: 'cash-account-id' }]);
    JournalEntryLine.findAll.mockResolvedValue([
      { debit: 8458, credit: 0 },
      { debit: 0, credit: 3999 }
    ]);

    const result = await accountingReportService.getCashFlowFromAccounting(
      'tenant-1',
      '2026-06-01',
      '2026-06-30'
    );

    expect(result).toMatchObject({
      operating: {
        cashReceivedFromCustomers: 8458,
        cashPaidToSuppliersAndExpenses: 3999,
        netCashFromOperatingActivities: 4459
      },
      netChangeInCash: 4459
    });
  });
});
