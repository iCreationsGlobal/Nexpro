/**
 * Ghana payroll deductions: SSNIT and PAYE.
 *
 * PAYE uses the GRA graduated bands on chargeable income, which is the basic salary minus the
 * employee's SSNIT. The table is chosen by the last day of the pay period, so August 2026 payroll
 * stays on the old bands even when it is paid in September. SSNIT stops at the maximum insurable
 * earnings for that year. A workspace can still choose the old flat rate with payroll settings
 * `{ payeMethod: 'flat', incomeTaxRate }`, or its own bands with `payeBands`.
 *
 * Sources: https://gra.gov.gh/domestic-tax/tax-types/paye/ (from 1 Sep 2026, Act 1178);
 * https://www.commonlii.org/gh/legis/num_act/it2a2023a1111244.pdf (from 1 Jan 2024, Act 1111);
 * SSNIT public notices each January for the maximum insurable earnings.
 */

/** Monthly bands: the first 588 at 0%, the next 80 at 5%, ... and everything above 50,000 at 35%. */
const GRA_MONTHLY_BANDS = [
  { size: 588, rate: 0 },
  { size: 80, rate: 0.05 },
  { size: 100, rate: 0.1 },
  { size: 2900, rate: 0.175 },
  { size: 16000, rate: 0.25 },
  { size: 30332, rate: 0.3 },
  { size: null, rate: 0.35 },
];
const GRA_TABLE_LABEL = 'GRA 2026 monthly bands (from 1 Sep 2026)';

/** Act 1111 sets yearly bands; these are a twelfth of each. */
const GRA_MONTHLY_BANDS_2024 = [
  { size: 490, rate: 0 },
  { size: 110, rate: 0.05 },
  { size: 130, rate: 0.1 },
  { size: 38000 / 12, rate: 0.175 },
  { size: 16000, rate: 0.25 },
  { size: 30520, rate: 0.3 },
  { size: null, rate: 0.35 },
];

/** Newest first. Periods before the oldest table use the oldest one. */
const PAYE_TABLES = [
  { from: '2026-09-01', bands: GRA_MONTHLY_BANDS, label: GRA_TABLE_LABEL },
  { from: '2024-01-01', bands: GRA_MONTHLY_BANDS_2024, label: 'GRA 2024 monthly bands (1 Jan 2024 to 31 Aug 2026)' },
];

/** SSNIT maximum insurable earnings a month, newest first. Add a line when SSNIT announces a new one. */
const SSNIT_MONTHLY_CEILINGS = [
  { from: '2026-01-01', amount: 69000 },
  { from: '2025-01-01', amount: 61000 },
  { from: '2024-01-01', amount: 52000 },
  { from: '2023-01-01', amount: 42000 },
];

const DEFAULT_SSNIT_EMPLOYEE_RATE = 0.055;
const DEFAULT_SSNIT_EMPLOYER_RATE = 0.13;
/** Of the 18.5% total, 13.5% goes to SSNIT (Tier 1) and 5% to the occupational pension (Tier 2). */
const TIER_1_RATE = 0.135;
const TIER_2_RATE = 0.05;

const PERIODS_PER_YEAR = { monthly: 12, biweekly: 26, weekly: 52, daily: 260 };

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const rateOr = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
};

/** YYYY-MM-DD of a date string or Date; today when missing or unreadable. */
const dayKey = (date) => {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0, 10);
  const d = date ? new Date(date) : new Date();
  return (Number.isNaN(d.getTime()) ? new Date() : d).toISOString().slice(0, 10);
};

const inForceOn = (table, date) => {
  const day = dayKey(date);
  return table.find((row) => row.from <= day) || table[table.length - 1];
};

const payeTableFor = (periodEnd) => inForceOn(PAYE_TABLES, periodEnd);
const ssnitCeilingFor = (periodEnd) => inForceOn(SSNIT_MONTHLY_CEILINGS, periodEnd).amount;

/** Saved bands must be [{ size > 0, rate 0..1 }, ..., { size: null, rate }]; anything else uses GRA's. */
const validBands = (bands) => {
  if (!Array.isArray(bands) || bands.length < 2) return null;
  const last = bands[bands.length - 1];
  if (!last || last.size != null) return null;
  const ok = bands.every((band, i) => {
    const rate = Number(band?.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) return false;
    if (i === bands.length - 1) return true;
    const size = Number(band?.size);
    return Number.isFinite(size) && size > 0;
  });
  return ok ? bands.map((b) => ({ size: b.size == null ? null : Number(b.size), rate: Number(b.rate) })) : null;
};

/** Monthly bands scaled to the pay period (a weekly employee gets 12/52 of each band). */
const bandsForFrequency = (monthlyBands, payFrequency) => {
  const periods = PERIODS_PER_YEAR[payFrequency] || 12;
  const factor = 12 / periods;
  return monthlyBands.map((b) => ({ size: b.size == null ? null : b.size * factor, rate: b.rate }));
};

/** What PAYE was worked out with, for showing on the run. */
const payeTableLabel = (settings = {}, periodEnd) => {
  if (settings.payeMethod === 'flat') return `Flat ${round2(rateOr(settings.incomeTaxRate, 0) * 100)}% of gross`;
  return validBands(settings.payeBands) ? 'Custom PAYE bands' : payeTableFor(periodEnd).label;
};

const payeOnBands = (chargeableIncome, bands) => {
  let remaining = Math.max(0, Number(chargeableIncome) || 0);
  let tax = 0;
  for (const band of bands) {
    if (remaining <= 0) break;
    const portion = band.size == null ? remaining : Math.min(remaining, band.size);
    tax += portion * band.rate;
    remaining -= portion;
  }
  return round2(tax);
};

/**
 * @param {{ salaryAmount?: number|string, payFrequency?: string }} employee
 * @param {object} [settings] payroll settings
 * @param {string|Date} [periodEnd] last day of the pay period; picks the PAYE table and SSNIT ceiling
 */
const computeEmployeePayroll = (employee, settings = {}, periodEnd) => {
  const gross = round2(Math.max(0, Number(employee?.salaryAmount) || 0));
  const ssnitEmployeeRate = rateOr(settings.ssnitEmployeeRate, DEFAULT_SSNIT_EMPLOYEE_RATE);
  const ssnitEmployerRate = rateOr(settings.ssnitEmployerRate, DEFAULT_SSNIT_EMPLOYER_RATE);

  const periods = PERIODS_PER_YEAR[employee?.payFrequency] || 12;
  const ssnitCeiling = round2((ssnitCeilingFor(periodEnd) * 12) / periods);
  const insurableEarnings = Math.min(gross, ssnitCeiling);
  const ssnitEmployee = round2(insurableEarnings * ssnitEmployeeRate);
  const ssnitEmployer = round2(insurableEarnings * ssnitEmployerRate);
  const chargeableIncome = round2(gross - ssnitEmployee);

  let paye;
  let payeMethod;
  if (settings.payeMethod === 'flat') {
    payeMethod = 'flat';
    paye = round2(gross * rateOr(settings.incomeTaxRate, 0));
  } else {
    payeMethod = 'gra_bands';
    const monthly = validBands(settings.payeBands) || payeTableFor(periodEnd).bands;
    paye = payeOnBands(chargeableIncome, bandsForFrequency(monthly, employee?.payFrequency));
  }

  const net = round2(gross - ssnitEmployee - paye);
  const effectivePayeRate = gross > 0 ? round2((paye / gross) * 100) : 0;

  return {
    gross,
    insurableEarnings,
    ssnitCapped: gross > ssnitCeiling,
    chargeableIncome,
    paye,
    // Kept for older callers.
    incomeTax: paye,
    ssnitEmployee,
    ssnitEmployer,
    net,
    payeMethod,
    effectivePayeRate,
    ssnitEmployeeRate,
    ssnitEmployerRate,
    allowances: [],
    deductions: [],
  };
};

/** Lines stored on a payroll entry. Types and labels match what posting to the ledger reads. */
const taxLines = (payroll) => [
  {
    type: 'income_tax',
    label: 'PAYE',
    amount: payroll.paye,
    base: payroll.chargeableIncome,
    method: payroll.payeMethod,
  },
  {
    type: 'ssnit_employee',
    label: 'SSNIT Employee',
    amount: payroll.ssnitEmployee,
    rate: payroll.ssnitEmployeeRate,
    base: payroll.insurableEarnings,
  },
  {
    type: 'ssnit_employer',
    label: 'SSNIT Employer',
    amount: payroll.ssnitEmployer,
    rate: payroll.ssnitEmployerRate,
    base: payroll.insurableEarnings,
  },
];

/** Run totals: what to pay GRA, SSNIT and the pension trustee, and the full cost to the business. */
const summarizeRun = (payrolls) => {
  const sum = (key) => round2(payrolls.reduce((s, p) => s + (Number(p[key]) || 0), 0));
  const gross = sum('gross');
  const paye = sum('paye');
  const ssnitEmployee = sum('ssnitEmployee');
  const ssnitEmployer = sum('ssnitEmployer');
  const net = sum('net');
  const ssnitTotal = round2(ssnitEmployee + ssnitEmployer);

  const totals = {
    gross,
    paye,
    ssnitEmployee,
    ssnitEmployer,
    ssnitTotal,
    employeeDeductions: round2(paye + ssnitEmployee),
    net,
    employerCost: round2(gross + ssnitEmployer),
    ssnitCappedEmployees: payrolls.filter((p) => p.ssnitCapped).length,
  };

  // The Tier 1 / Tier 2 split only holds for the standard 5.5% + 13%.
  const standardRates = payrolls.every(
    (p) => p.ssnitEmployeeRate === DEFAULT_SSNIT_EMPLOYEE_RATE && p.ssnitEmployerRate === DEFAULT_SSNIT_EMPLOYER_RATE
  );
  if (standardRates && payrolls.length) {
    totals.ssnitTier1 = round2(sum('insurableEarnings') * TIER_1_RATE);
    totals.ssnitTier2 = round2(ssnitTotal - totals.ssnitTier1);
  }
  return totals;
};

module.exports = {
  GRA_MONTHLY_BANDS,
  GRA_MONTHLY_BANDS_2024,
  payeTableFor,
  payeTableLabel,
  ssnitCeilingFor,
  TIER_1_RATE,
  TIER_2_RATE,
  computeEmployeePayroll,
  payeOnBands,
  bandsForFrequency,
  validBands,
  taxLines,
  summarizeRun,
  round2,
};
