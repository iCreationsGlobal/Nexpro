/**
 * @jest-environment node
 */
jest.mock('../../../models', () => ({
  Employee: { findAll: jest.fn() },
  PayrollRun: { create: jest.fn(), findOne: jest.fn() },
  PayrollEntry: { bulkCreate: jest.fn() },
  Setting: { findOne: jest.fn() },
}));
jest.mock('../../../services/accountingService', () => ({
  getAccountByCode: jest.fn(async (tenantId, code) => ({ id: code })),
  createJournalEntry: jest.fn(async () => ({ id: 'journal-1' })),
}));

const { Employee, PayrollRun, PayrollEntry, Setting } = require('../../../models');
const accountingService = require('../../../services/accountingService');
const { createPayrollRun, postPayrollRun } = require('../../../controllers/payrollController');

const makeRes = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};
const user = { id: 'u1', name: 'Ama', email: 'ama@example.com' };

const createRun = async (periodStart, periodEnd, payDate) => {
  const next = jest.fn();
  const res = makeRes();
  await createPayrollRun({ tenantId: 't1', user, body: { periodStart, periodEnd, payDate } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(201);
  return { run: PayrollRun.create.mock.calls[0][0], entries: PayrollEntry.bulkCreate.mock.calls[0][0] };
};

describe('payrollController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Setting.findOne.mockResolvedValue(null);
    PayrollRun.create.mockResolvedValue({ id: 'run-123456' });
    PayrollRun.findOne.mockResolvedValue({ id: 'run-123456' });
    Employee.findAll.mockResolvedValue([
      { id: 'e1', firstName: 'Kofi', lastName: 'A', salaryAmount: '5000', payFrequency: 'monthly' },
      { id: 'e2', firstName: 'Esi', lastName: 'B', salaryAmount: '100000', payFrequency: 'monthly' },
    ]);
  });

  test('August payroll paid in September stays on the 2024 bands', async () => {
    const { run, entries } = await createRun('2026-08-01', '2026-08-31', '2026-09-02');
    expect(run.metadata.payeTable).toContain('GRA 2024');
    expect(entries[0].taxes[0].amount).toBe(779.75);
  });

  test('a run caps SSNIT and posts a balanced journal', async () => {
    const { run, entries } = await createRun('2026-12-01', '2026-12-31', '2026-12-31');
    expect(run.metadata.payeTable).toContain('GRA 2026');
    expect(run.metadata.ssnitMonthlyCeiling).toBe(69000);
    expect(run.metadata.totals.ssnitCappedEmployees).toBe(1);
    expect(entries[1].taxes[1].amount).toBe(3795);

    const saved = { ...run, id: 'run-123456', entries, update: jest.fn() };
    PayrollRun.findOne.mockResolvedValue(saved);
    const next = jest.fn();
    const res = makeRes();
    await postPayrollRun({ tenantId: 't1', user, params: { id: saved.id } }, res, next);
    expect(next).not.toHaveBeenCalled();

    const { lines } = accountingService.createJournalEntry.mock.calls[0][0];
    const total = (side) => Math.round(lines.reduce((s, l) => s + l[side], 0) * 100) / 100;
    expect(total('debit')).toBe(total('credit'));
    expect(total('debit')).toBe(run.metadata.totals.employerCost);
    expect(saved.update.mock.calls[0][0]).toMatchObject({
      status: 'approved',
      metadata: { postedBy: { name: 'Ama' }, totals: run.metadata.totals },
    });
  });
});
