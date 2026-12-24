import dayjs from 'dayjs';
import { toAmount } from './supplierBillUi';

export const GROUPS = [
  { key: 'income', label: 'Income', total: 'Total income' },
  { key: 'cogs', label: 'Cost of sales', total: 'Total cost of sales' },
  { key: 'expense', label: 'Expenses', total: 'Total expenses' },
];
export const MONTHS = Array.from({ length: 12 }, (_, i) => ({ index: i, name: dayjs(new Date(2026, i, 1)).format('MMMM'), short: dayjs(new Date(2026, i, 1)).format('MMM') }));

/** The periods to choose from in a year. `from` and `to` are month numbers, January being 0. */
export const periodsOf = (year, now = dayjs()) => [
  ...(year === now.year() ? [{ value: 'so-far', label: now.month() === 0 ? 'January so far' : `January to ${now.format('MMMM')}`, from: 0, to: now.month() }] : []),
  { value: 'year', label: 'Whole year', from: 0, to: 11 },
  ...MONTHS.map(({ index, name }) => ({ value: String(index), label: name, from: index, to: index })),
];
export const rangeOf = (year, { from, to }) => ({
  startDate: dayjs(new Date(year, from, 1)).format('YYYY-MM-DD'),
  endDate: dayjs(new Date(year, to, 1)).endOf('month').format('YYYY-MM-DD'),
});

export const sum = (amounts, from = 0, to = 11) => toAmount(amounts.slice(from, to + 1).reduce((total, amount) => total + toAmount(amount), 0));

/** Budget next to actual for a period. `difference` is above zero when it went better than planned. */
export const budgetRows = (accounts, { from, to }) => {
  const line = (label, isIncome, budget, actual, extra = {}) => ({ label, isIncome, budget, actual, difference: toAmount(isIncome ? actual - budget : budget - actual), ...extra });
  const totals = {};
  const rows = GROUPS.flatMap((group) => {
    const isIncome = group.key === 'income';
    const items = accounts
      .filter((account) => account.group === group.key)
      .map((account) => line(account.name, isIncome, sum(account.budget, from, to), sum(account.actual, from, to), { kind: 'account', id: account.id }))
      .filter((row) => row.budget !== 0 || row.actual !== 0);
    const add = (key) => toAmount(items.reduce((total, row) => total + row[key], 0));
    totals[group.key] = { budget: add('budget'), actual: add('actual') };
    if (!items.length) return [];
    return [{ kind: 'heading', label: group.label }, ...items, line(group.total, isIncome, totals[group.key].budget, totals[group.key].actual, { kind: 'total' })];
  });
  const profit = (key) => toAmount(totals.income[key] - totals.cogs[key] - totals.expense[key]);
  return rows.length ? [...rows, line('Profit', true, profit('budget'), profit('actual'), { kind: 'total', isStrong: true })] : [];
};
