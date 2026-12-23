import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import FinancialReports from '../../components/accounting/FinancialReports';
import { recordLink } from '../../components/accounting/TransactionsSheet';
import accountingService from '../../services/accountingService';
import { reportToCsvRows } from '../../utils/ledgerReportExport';

vi.mock('../../services/accountingService', () => ({
  default: { getLedgerReport: vi.fn(), getLedgerTransactions: vi.fn(), getJournalEntry: vi.fn() },
}));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../hooks/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ activeTenantId: 't1', activeTenant: { name: 'Ama Stores' }, hasFeature: () => true }),
}));

const range = { from: '2026-12-01', to: '2026-12-31' };
const profitLoss = {
  report: 'profit-loss', startDate: range.from, endDate: range.to, olderEntries: null, isEmpty: false,
  columns: [{ label: 'Dec 2026', range }],
  rows: [
    { kind: 'heading', label: 'Income' },
    { kind: 'account', label: 'Sales Revenue', code: '4110', amounts: [100], drill: { type: 'account', accountId: 'a1' } },
    { kind: 'total', label: 'Net profit', amounts: [-20], strong: true },
    { kind: 'percent', label: 'Net profit margin', amounts: [null] },
  ],
};
const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <FinancialReports />
      </QueryClientProvider>
    </MemoryRouter>
  );

describe('FinancialReports', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountingService.getLedgerReport.mockResolvedValue({ data: profitLoss });
  });

  it('opens the transactions and the entry behind a figure', async () => {
    accountingService.getLedgerTransactions.mockResolvedValue({
      data: {
        title: 'Sales Revenue', startDate: range.from, endDate: range.to, opening: 0, total: 100, closing: 100, count: 1,
        rows: [{ id: 'l1', entryId: 'e1', date: '2026-12-05', reference: 'SALE-1', description: 'Sale', source: 'sale_revenue', sourceId: 's1', amount: 100, balance: 100 }],
      },
    });
    accountingService.getJournalEntry.mockResolvedValue({ data: { lines: [{ id: 'x', debit: '100', credit: '0', account: { name: 'Cash and Bank' } }] } });
    show();
    expect(await screen.findByText('(GHS 20.00)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sales Revenue, Dec 2026/ }));
    fireEvent.click(await screen.findByText('SALE-1'));
    expect(accountingService.getLedgerTransactions).toHaveBeenCalledWith({ accountId: 'a1', startDate: range.from, endDate: range.to, page: 1, limit: 50 });
    expect(await screen.findByText('Debit GHS 100.00')).toBeInTheDocument();
    expect(screen.getByText('Open sale')).toBeInTheDocument();
  });

  it('warns about older entries and reports that do not balance', async () => {
    accountingService.getLedgerReport.mockResolvedValue({ data: { ...profitLoss, difference: [5], olderEntries: { before: '2026-12-23' } } });
    show();
    expect(await screen.findByText(/before 23 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText(/out by GHS 5.00/)).toBeInTheDocument();
  });

  it('opens profit and loss from the profit line of the balance sheet', async () => {
    accountingService.getLedgerReport.mockImplementation(async (key) => ({
      data: key === 'balance-sheet'
        ? { ...profitLoss, report: key, columns: [{ label: 'As at', range: { to: range.to } }], rows: [{ kind: 'account', label: 'Profit this year', amounts: [8], drill: { type: 'profit' }, ranges: [{ from: '2026-01-01', to: range.to }] }] }
        : profitLoss,
    }));
    show();
    fireEvent.click(screen.getByRole('button', { name: /Balance Sheet/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Profit this year/ }));
    await waitFor(() => expect(accountingService.getLedgerReport).toHaveBeenLastCalledWith('profit-loss', { startDate: '2026-01-01', endDate: range.to }));
  });

  it('exports plain numbers and keeps formulas as text', () => {
    const rows = reportToCsvRows({ ...profitLoss, rows: [...profitLoss.rows, { kind: 'account', label: '=1+1', amounts: [3] }] });
    expect(rows[1]).toEqual(['Sales Revenue', '4110', 100]);
    expect(rows[2]).toEqual(['Net profit', '', -20]);
    expect(rows[4][0]).toBe("'=1+1");
  });

  it('links entries to their records', () => {
    expect(recordLink({ source: 'invoice_payment', sourceId: 'i1' }).to).toBe('/invoices?openInvoiceId=i1');
    expect(recordLink({ source: 'expense_approval', sourceId: 'x1' }).to).toBe('/expenses?open=x1');
    expect(recordLink({ source: null, sourceId: null })).toBeNull();
  });
});
