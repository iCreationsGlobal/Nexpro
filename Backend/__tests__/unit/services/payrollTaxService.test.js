/**
 * @jest-environment node
 */
const {
  computeEmployeePayroll,
  payeOnBands,
  GRA_MONTHLY_BANDS,
  summarizeRun,
  taxLines,
  payeTableLabel,
} = require('../../../services/payrollTaxService');

describe('payrollTaxService', () => {
  test('no PAYE up to the 588 tax-free band', () => {
    expect(payeOnBands(588, GRA_MONTHLY_BANDS)).toBe(0);
  });

  test('PAYE on GRA 2026 monthly bands for a 5,000 salary', () => {
    const p = computeEmployeePayroll({ salaryAmount: 5000, payFrequency: 'monthly' }, {}, '2026-09-30');
    // SSNIT 5.5% = 275; chargeable 4,725
    expect(p.ssnitEmployee).toBe(275);
    expect(p.chargeableIncome).toBe(4725);
    // 80*5% + 100*10% + 2900*17.5% + (4725-3668)*25% = 4 + 10 + 507.5 + 264.25
    expect(p.paye).toBe(785.75);
    expect(p.net).toBe(3939.25);
    expect(p.ssnitEmployer).toBe(650);
    expect(p.payeMethod).toBe('gra_bands');
  });

  test('top band is 35% above 50,000 chargeable', () => {
    // Tax on the first 50,000 = 4 + 10 + 507.5 + 4000 + 9099.6 = 13,621.10
    expect(payeOnBands(50000, GRA_MONTHLY_BANDS)).toBe(13621.1);
    expect(payeOnBands(60000, GRA_MONTHLY_BANDS)).toBe(17121.1);
  });

  test('weekly pay uses weekly-sized bands', () => {
    const monthly = computeEmployeePayroll({ salaryAmount: 5000, payFrequency: 'monthly' }, {}, '2026-09-30');
    const weekly = computeEmployeePayroll({ salaryAmount: (5000 * 12) / 52, payFrequency: 'weekly' }, {}, '2026-09-30');
    expect(Math.abs(weekly.paye * 52 - monthly.paye * 12)).toBeLessThan(1);
  });

  test('flat method keeps the old rate on gross', () => {
    const p = computeEmployeePayroll({ salaryAmount: 1000 }, { payeMethod: 'flat', incomeTaxRate: 0.15 });
    expect(p.paye).toBe(150);
    expect(p.net).toBe(795);
  });

  test('gross always equals net plus employee deductions', () => {
    [0, 300, 588, 1234.56, 9999.99, 75000].forEach((salary) => {
      const p = computeEmployeePayroll({ salaryAmount: salary });
      expect(Math.round((p.net + p.paye + p.ssnitEmployee) * 100)).toBe(Math.round(p.gross * 100));
    });
  });

  test('tax lines keep the types the ledger posting reads', () => {
    const lines = taxLines(computeEmployeePayroll({ salaryAmount: 2000 }));
    expect(lines.map((l) => l.type)).toEqual(['income_tax', 'ssnit_employee', 'ssnit_employer']);
    expect(lines[0].label).toBe('PAYE');
  });

  test('run totals split SSNIT into Tier 1 and Tier 2', () => {
    const totals = summarizeRun([
      computeEmployeePayroll({ salaryAmount: 5000 }),
      computeEmployeePayroll({ salaryAmount: 3000 }),
    ]);
    expect(totals.gross).toBe(8000);
    expect(totals.ssnitTotal).toBe(1480);
    expect(totals.ssnitTier1).toBe(1080);
    expect(totals.ssnitTier2).toBe(400);
    expect(totals.employerCost).toBe(9040);
    expect(totals.employeeDeductions).toBe(Math.round((totals.paye + totals.ssnitEmployee) * 100) / 100);
  });

  test('the period end picks the PAYE table', () => {
    const august = computeEmployeePayroll({ salaryAmount: 5000 }, {}, '2026-08-31');
    // 110*5% + 130*10% + 3166.67*17.5% + (4725-3896.67)*25%
    expect(august.paye).toBe(779.75);
    expect(computeEmployeePayroll({ salaryAmount: 5000 }, {}, '2026-09-01').paye).toBe(785.75);
    expect(computeEmployeePayroll({ salaryAmount: 5000 }, {}, new Date('2026-08-31T00:00:00Z')).paye).toBe(779.75);
    expect(payeTableLabel({}, '2026-08-31')).toContain('GRA 2024');
    expect(payeTableLabel({}, '2026-09-30')).toContain('GRA 2026');
    expect(payeTableLabel({ payeMethod: 'flat', incomeTaxRate: 0.15 }, '2026-09-30')).toBe('Flat 15% of gross');
  });

  test('SSNIT stops at the maximum insurable earnings for the year', () => {
    const p = computeEmployeePayroll({ salaryAmount: 100000 }, {}, '2026-12-31');
    expect(p.ssnitEmployee).toBe(3795); // 5.5% of 69,000
    expect(p.ssnitEmployer).toBe(8970); // 13% of 69,000
    expect(p.chargeableIncome).toBe(96205);
    expect(p.ssnitCapped).toBe(true);
    const totals = summarizeRun([p]);
    expect(totals.ssnitTier1).toBe(9315); // the maximum in SSNIT's 2026 notice
    expect(totals.ssnitTier2).toBe(3450);
    expect(totals.ssnitCappedEmployees).toBe(1);
    expect(computeEmployeePayroll({ salaryAmount: 100000 }, {}, '2025-12-31').ssnitEmployee).toBe(3355);
    expect(computeEmployeePayroll({ salaryAmount: 69000 }, {}, '2026-12-31').ssnitCapped).toBe(false);
  });

  test('the SSNIT maximum is scaled for weekly pay', () => {
    const p = computeEmployeePayroll({ salaryAmount: 20000, payFrequency: 'weekly' }, {}, '2026-12-31');
    expect(p.insurableEarnings).toBe(15923.08); // 69,000 * 12 / 52
  });
});
