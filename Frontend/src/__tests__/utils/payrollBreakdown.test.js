import { describe, expect, it } from 'vitest';
import { entryBreakdown, payDestination, runBreakdown, ssnitRateLabels, taxKind } from '../../utils/payrollBreakdown';

const entry = (gross, paye, ssnitEe, ssnitEr, net, labels = 'new') => ({
  grossPay: String(gross),
  netPay: String(net),
  taxes:
    labels === 'new'
      ? [
          { type: 'income_tax', label: 'PAYE', amount: paye },
          { type: 'ssnit_employee', label: 'SSNIT Employee', amount: ssnitEe },
          { type: 'ssnit_employer', label: 'SSNIT Employer', amount: ssnitEr },
        ]
      : [
          { type: 'Income Tax', amount: paye },
          { label: 'SSNIT Employee', amount: ssnitEe },
          { label: 'SSNIT Employer', amount: ssnitEr },
        ],
});

describe('payrollBreakdown', () => {
  it('reads old and new tax line spellings', () => {
    expect(taxKind({ type: 'Income Tax' })).toBe('paye');
    expect(taxKind({ label: 'SSNIT Employer' })).toBe('ssnitEmployer');
    expect(taxKind({ type: 'other' })).toBeNull();
  });

  it('keeps employer SSNIT out of what is taken from pay', () => {
    const b = entryBreakdown(entry(5000, 785.75, 275, 650, 3939.25));
    expect(b.employeeDeductions).toBe(1060.75);
    expect(b.gross - b.employeeDeductions).toBeCloseTo(b.net, 2);
  });

  it('totals a run from its entries, including runs made before the breakdown', () => {
    const run = {
      totalGross: '8000',
      totalNet: '6550',
      totalTax: '1450',
      entries: [entry(5000, 785.75, 275, 650, 3939.25), entry(3000, 0, 165, 390, 2610.75, 'old')],
    };
    const b = runBreakdown(run);
    expect(b.paye).toBe(785.75);
    expect(b.ssnitEmployee).toBe(440);
    expect(b.ssnitEmployer).toBe(1040);
    expect(b.employerCost).toBe(9040);
    expect(b.hasBreakdown).toBe(true);
    expect(b.ssnitTier1).toBeUndefined();
  });

  it('uses saved totals when entries are not loaded', () => {
    const b = runBreakdown({
      totalGross: 8000,
      totalNet: 6550,
      metadata: { totals: { paye: 785.75, ssnitEmployee: 440, ssnitEmployer: 1040, ssnitTier1: 1080, ssnitTier2: 400 } },
    });
    expect(b.ssnitTier1).toBe(1080);
    expect(b.ssnitTier2).toBe(400);
    expect(b.employeeDeductions).toBe(1225.75);
  });

  it('falls back to the stored total tax with no breakdown at all', () => {
    const b = runBreakdown({ totalGross: 100, totalNet: 80, totalTax: 20 });
    expect(b.hasBreakdown).toBe(false);
    expect(b.employeeDeductions).toBe(20);
  });

  it('shows where net pay goes', () => {
    expect(payDestination({ bankName: 'Mobile Money', bankAccountNumber: '0241234567' })).toBe('Mobile Money · 0241234567');
    expect(payDestination({ bankName: 'Other', customBankName: 'Republic Bank', bankAccountNumber: '1' })).toBe('Republic Bank · 1');
    expect(payDestination(null)).toBe('');
  });

  it('labels SSNIT with the rates the run used', () => {
    const lines = [
      { type: 'ssnit_employee', rate: 0.06, amount: 1 },
      { type: 'ssnit_employer', rate: 0.125, amount: 1 },
    ];
    expect(ssnitRateLabels({ entries: [{ taxes: lines }] })).toEqual({ employee: ' 6%', employer: ' 12.5%' });
    expect(
      ssnitRateLabels({ metadata: { settingsUsed: { ssnitEmployeeRate: 0.055, ssnitEmployerRate: 0.13 } } })
    ).toEqual({ employee: ' 5.5%', employer: ' 13%' });
    expect(ssnitRateLabels({})).toEqual({ employee: '', employer: '' });
  });
});
