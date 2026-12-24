import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MonthEndPanel from '../../components/accounting/MonthEndPanel';
import accountingService from '../../services/accountingService';

let isAdmin = true;
vi.mock('../../services/accountingService', () => ({ default: { getMonthClosing: vi.fn(), closeMonth: vi.fn(), reopenMonth: vi.fn() } }));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1', isAdmin }) }));

const data = {
  closedThrough: '2026-10-31', month: '2026-11', canClose: ['2026-11'], canReopen: ['2026-10', '2026-09'],
  figures: { income: 500, costs: 620, profit: -120 },
  checks: [{ key: 'unposted', count: 0, names: [] }, { key: 'drafts', count: 1, names: ['Rent accrual'] }],
  late: { count: 1, rows: [{ id: 'l1', description: 'Fuel', date: '2026-11-01', documentDate: '2026-10-20', amount: 30 }] },
  history: [{ at: '2026-11-03T10:00:00Z', month: '2026-10', action: 'closed', name: 'Efua' }],
};
const onOpenTab = vi.fn();
const show = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MonthEndPanel onOpenTab={onOpenTab} /></QueryClientProvider></MemoryRouter>);
Element.prototype.scrollIntoView = vi.fn();

describe('MonthEndPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin = true;
    accountingService.getMonthClosing.mockResolvedValue({ data });
    accountingService.closeMonth.mockResolvedValue({ data: { notPosted: 0 } });
    accountingService.reopenMonth.mockResolvedValue({ data: {} });
  });

  it('shows the month, what needs attention, and closes it after asking', async () => {
    show();
    expect(await screen.findByText('Books are closed up to 31 October 2026')).toBeInTheDocument();
    expect(screen.getByText('GHS 120.00').previousSibling).toHaveTextContent('Loss');
    expect(screen.getByText(/Dated 20 Oct 2026 · counts on 1 Nov 2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Open: 1 draft journal entry not posted'));
    expect(onOpenTab).toHaveBeenCalledWith('journal');
    fireEvent.click(screen.getByRole('button', { name: 'Close November 2026' }));
    fireEvent.click(await screen.findByText('Close anyway'));
    await waitFor(() => expect(accountingService.closeMonth).toHaveBeenCalledWith('2026-11'));
  });

  it('reopens only with a reason', async () => {
    show();
    fireEvent.click(await screen.findByText('Reopen'));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByRole('button', { name: 'Reopen' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Wrong rent ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(accountingService.reopenMonth).toHaveBeenCalledWith({ month: '2026-10', reason: 'Wrong rent' }));
  });

  it('does not offer reopening to managers', async () => {
    isAdmin = false;
    show();
    await screen.findByText('Books are closed up to 31 October 2026');
    expect(screen.queryByText('Reopen')).not.toBeInTheDocument();
  });
});
