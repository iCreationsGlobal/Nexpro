/**
 * Tax breakdown of a payroll run or entry: PAYE, employee SSNIT, employer SSNIT.
 * Reads the tax lines stored on each entry, so runs made before the breakdown existed show it too.
 */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (n) => Math.round((num(n) + Number.EPSILON) * 100) / 100;

/** 'paye' | 'ssnitEmployee' | 'ssnitEmployer' | null, also for older label spellings. */
export const taxKind = (line) => {
  const type = String(line?.type || '');
  const label = String(line?.label || '');
  if (type === 'income_tax' || type === 'Income Tax' || label === 'PAYE') return 'paye';
  if (type === 'ssnit_employee' || type === 'SSNIT Employee' || label === 'SSNIT Employee') return 'ssnitEmployee';
  if (type === 'ssnit_employer' || type === 'SSNIT Employer' || label === 'SSNIT Employer') return 'ssnitEmployer';
  return null;
};

export const entryBreakdown = (entry) => {
  const out = { gross: num(entry?.grossPay), paye: 0, ssnitEmployee: 0, ssnitEmployer: 0, net: num(entry?.netPay) };
  (Array.isArray(entry?.taxes) ? entry.taxes : []).forEach((line) => {
    const kind = taxKind(line);
    if (kind) out[kind] += num(line.amount);
  });
  out.paye = round2(out.paye);
  out.ssnitEmployee = round2(out.ssnitEmployee);
  out.ssnitEmployer = round2(out.ssnitEmployer);
  out.employeeDeductions = round2(out.paye + out.ssnitEmployee);
  return out;
};

export const sumEntries = (entries) => {
  const list = Array.isArray(entries) ? entries : [];
  const total = { gross: 0, paye: 0, ssnitEmployee: 0, ssnitEmployer: 0, net: 0 };
  list.forEach((entry) => {
    const b = entryBreakdown(entry);
    Object.keys(total).forEach((key) => {
      total[key] += b[key];
    });
  });
  Object.keys(total).forEach((key) => {
    total[key] = round2(total[key]);
  });
  return total;
};

/**
 * SSNIT rates the run was worked out with, as " 5.5%" / " 13%" to put after a label. Read from the
 * entries' tax lines, then the settings saved on the run; empty when neither has them.
 */
export const ssnitRateLabels = (run) => {
  const lines = (Array.isArray(run?.entries) ? run.entries : []).flatMap((e) => (Array.isArray(e?.taxes) ? e.taxes : []));
  const used = run?.metadata?.settingsUsed;
  const label = (kind, settingKey) => {
    const rate = lines.find((l) => taxKind(l) === kind && l.rate != null)?.rate ?? used?.[settingKey];
    const n = Number(rate);
    return rate == null || rate === '' || !Number.isFinite(n) ? '' : ` ${round2(n * 100)}%`;
  };
  return {
    employee: label('ssnitEmployee', 'ssnitEmployeeRate'),
    employer: label('ssnitEmployer', 'ssnitEmployerRate'),
  };
};

/**
 * @returns {{ gross, paye, ssnitEmployee, ssnitEmployer, ssnitTotal, employeeDeductions, net,
 *   employerCost, ssnitTier1?: number, ssnitTier2?: number, hasBreakdown: boolean }}
 */
export const runBreakdown = (run) => {
  const saved = run?.metadata?.totals && typeof run.metadata.totals === 'object' ? run.metadata.totals : null;
  const entries = Array.isArray(run?.entries) ? run.entries : [];
  const gross = num(run?.totalGross);
  const net = num(run?.totalNet);

  let paye;
  let ssnitEmployee;
  let ssnitEmployer;
  if (entries.length) {
    ({ paye, ssnitEmployee, ssnitEmployer } = sumEntries(entries));
  } else if (saved) {
    paye = num(saved.paye);
    ssnitEmployee = num(saved.ssnitEmployee);
    ssnitEmployer = num(saved.ssnitEmployer);
  } else {
    paye = 0;
    ssnitEmployee = 0;
    ssnitEmployer = 0;
  }
  const hasBreakdown = entries.length > 0 || !!saved;
  const ssnitTotal = round2(ssnitEmployee + ssnitEmployer);
  const result = {
    gross,
    paye,
    ssnitEmployee,
    ssnitEmployer,
    ssnitTotal,
    employeeDeductions: hasBreakdown ? round2(paye + ssnitEmployee) : num(run?.totalTax),
    net,
    employerCost: round2(gross + ssnitEmployer),
    hasBreakdown,
  };
  if (saved && saved.ssnitTier1 != null && saved.ssnitTier2 != null) {
    result.ssnitTier1 = num(saved.ssnitTier1);
    result.ssnitTier2 = num(saved.ssnitTier2);
  }
  return result;
};

/** Where an employee's net pay goes, e.g. "MTN Mobile Money · 0241234567". */
export const payDestination = (employee) => {
  if (!employee) return '';
  const bank = employee.bankName === 'Other' ? employee.customBankName : employee.bankName;
  return [bank, employee.bankAccountNumber].filter(Boolean).join(' · ');
};
