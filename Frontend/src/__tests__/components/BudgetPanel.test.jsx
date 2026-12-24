import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import BudgetPanel from '../../components/accounting/BudgetPanel';
import { budgetRows, periodsOf, rangeOf } from '../../components/accounting/budgetUi';
import accountingService from '../../services/accountingService';

vi.mock('../../services/accountingService', () => ({ default: { getBudget: vi.fn(), saveBudget: vi.fn(), getLedgerTransactions: vi.fn() } }));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1', activeTenant: { name: 'Ama Stores' }, hasFeature: () => true }) }));

const year = dayjs().year();
const every = (amount) => Array(12).fill(amount);
const plan = { canPlan: true };
const accounts = [
  { id: 's', name: 'Sales', group: 'income', budget: every(100), actual: every(80), lastYear: every(50) },
  { id: 'r', name: 'Rent', group: 'expense', budget: every(30), actual: every(45), lastYear: every(20) },
  { id: 'f', name: 'Fuel', group: 'expense', budget: every(0), actual: every(5), lastYear: every(0) },
  { id: 'x', name: 'Unused', group: 'expense', budget: every(0), actual: every(0), lastYear: every(0) },
  { id: 'g', name: 'Asset losses', group: 'income', canPlan: false, budget: every(0), actual: every(-7), lastYear: every(9) },
].map((account) => ({ ...plan, ...account }));
const show = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BudgetPanel /></QueryClientProvider></MemoryRouter>);
const rowOf = (name) => within(screen.getByText(name).closest('tr'));
const pick = async (label, option) => {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
Element.prototype.scrollIntoView = vi.fn();

describe('budget figures', () => {
  it('adds up a period, and counts more income and less cost as better', () => {
    const rows = budgetRows(accounts, { from: 0, to: 1 });
    const find = (label) => rows.find((row) => row.label === label);
    expect(find('Sales')).toMatchObject({ budget: 200, actual: 160, difference: -40 });
    expect(find('Total expenses')).toMatchObject({ budget: 60, actual: 100, difference: -40 });
    expect(find('Profit')).toMatchObject({ budget: 140, actual: 46, difference: -94 });
    expect(find('Unused')).toBeUndefined();
    expect(budgetRows([accounts[3]], { from: 0, to: 11 })).toEqual([]);
  });

  it('covers whole months, and offers the year so far only for this year', () => {
    expect(rangeOf(2028, { from: 1, to: 1 })).toEqual({ startDate: '2028-02-01', endDate: '2028-02-29' });
    expect(periodsOf(2026, dayjs('2026-03-15'))[0]).toMatchObject({ label: 'January to March', from: 0, to: 2 });
    expect(periodsOf(2025, dayjs('2026-03-15'))[0].value).toBe('year');
  });
});

describe('BudgetPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountingService.getBudget.mockResolvedValue({ data: { year, hasBudget: true, accounts } });
    accountingService.saveBudget.mockResolvedValue({ data: {} });
    accountingService.getLedgerTransactions.mockResolvedValue({ data: { count: 0, rows: [], total: 0, opening: 0, closing: 0 } });
  });

  it('says in words how it went, and opens the transactions behind a figure', async () => {
    show();
    await screen.findByText('Sales');
    await pick('Period', 'January');
    expect(rowOf('Sales').getByText('GHS 20.00 short')).toBeInTheDocument();
    expect(rowOf('Rent').getByText('GHS 15.00 over')).toBeInTheDocument();
    expect(rowOf('Fuel').getByText('GHS 5.00 not planned')).toBeInTheDocument();
    expect(rowOf('Asset losses').getByText('GHS 7.00 not planned')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Rent'));
    await waitFor(() => expect(accountingService.getLedgerTransactions).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'r', startDate: `${year}-01-01`, endDate: `${year}-01-31` })));
  }, 20000);

  it('fills a year from one amount, changes a single month, and sends only what changed', async () => {
    show();
    fireEvent.click(await screen.findByText('Change budget'));
    fireEvent.change(screen.getByLabelText('Fuel each month'), { target: { value: '10' } });
    fireEvent.click(screen.getByLabelText('Fuel, month by month'));
    fireEvent.change(screen.getByLabelText('Fuel in March'), { target: { value: '25' } });
    expect(screen.getByText('GHS 135.00 a year')).toBeInTheDocument();
    expect(screen.getByLabelText('Fuel each month')).toHaveAttribute('placeholder', 'Varies');
    fireEvent.click(screen.getByText('Save budget'));
    await waitFor(() => expect(accountingService.saveBudget).toHaveBeenCalledWith({ year, lines: [{ accountId: 'f', amounts: [10, 10, 25, ...Array(9).fill(10)] }] }));
    expect(await screen.findByText('Change budget')).toBeInTheDocument();
  }, 20000);

  it('starts from last year with an increase, and asks before losing changes', async () => {
    show();
    fireEvent.click(await screen.findByText('Change budget'));
    fireEvent.change(screen.getByLabelText(/Start from what happened/), { target: { value: '10' } });
    fireEvent.click(screen.getByText('Fill in'));
    expect(screen.queryByLabelText('Asset losses each month')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Sales each month')).toHaveValue(55);
    expect(screen.getByLabelText('Rent each month')).toHaveValue(22);
    fireEvent.change(screen.getByLabelText('Rent each month'), { target: { value: '-4' } });
    expect(screen.getByText('Save budget').closest('button')).toBeDisabled();
    fireEvent.click(screen.getByText('Cancel'));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(accountingService.saveBudget).not.toHaveBeenCalled();
  }, 20000);

  it('invites a first budget without calling anything over or short', async () => {
    accountingService.getBudget.mockResolvedValue({ data: { year, hasBudget: false, accounts: accounts.map((account) => ({ ...account, budget: every(0) })) } });
    show();
    expect(await screen.findByText(`No budget for ${year} yet.`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Set a budget')).toBeInTheDocument();
    expect(screen.queryByText(/short|over|not planned|above/)).not.toBeInTheDocument();
  });
});
