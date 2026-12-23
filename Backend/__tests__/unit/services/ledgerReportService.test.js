jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ Account: {}, Setting: {} }));
jest.mock('../../../services/accountingReportService', () => ({ sumByAccount: jest.fn() }));
jest.mock('../../../config/accountingAccountCodes', () => ({ getAccountCodes: jest.fn() }));

const { buildPeriods, getReport, getTransactions } = require('../../../services/ledgerReportService');

const dates = (periods) => periods.map(({ from, to }) => `${from}..${to}`);

describe('ledgerReportService periods', () => {
  it('compares whole months with whole months', () => {
    expect(dates(buildPeriods('2026-03-01', '2026-03-31', 'previous'))).toEqual(['2026-03-01..2026-03-31', '2026-02-01..2026-02-28']);
    expect(dates(buildPeriods('2026-01-01', '2026-03-31', 'previous'))[1]).toBe('2025-10-01..2025-12-31');
  });

  it('compares other ranges with the same number of days', () => {
    expect(dates(buildPeriods('2026-03-10', '2026-03-16', 'previous'))[1]).toBe('2026-03-03..2026-03-09');
  });

  it('uses the whole of February when comparing with a leap year', () => {
    expect(dates(buildPeriods('2025-02-01', '2025-02-28', 'lastYear'))[1]).toBe('2024-02-01..2024-02-29');
  });

  it('splits by month and keeps part months', () => {
    const periods = buildPeriods('2026-01-15', '2026-03-10', 'months');
    expect(dates(periods)).toEqual(['2026-01-15..2026-01-31', '2026-02-01..2026-02-28', '2026-03-01..2026-03-10']);
    expect(periods.map((p) => p.label)).toEqual(['15 Jan – 31 Jan 2026', 'Feb 2026', '1 Mar – 10 Mar 2026']);
  });

  it('rejects bad input', async () => {
    expect(() => buildPeriods('2026-02-30', '2026-03-01')).toThrow('startDate must be a date');
    expect(() => buildPeriods('2026-03-02', '2026-03-01')).toThrow('before the start date');
    expect(() => buildPeriods('2025-01-01', '2026-01-31', 'months')).toThrow('12 months or less');
    await expect(getReport('t', 'nope', {})).rejects.toMatchObject({ statusCode: 400 });
    await expect(getTransactions('t', { endDate: '2026-01-01', accountId: "x' OR 1=1" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(getTransactions('t', { endDate: '2026-01-01', cashGroup: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
  });
});
