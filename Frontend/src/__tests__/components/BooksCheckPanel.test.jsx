import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BooksCheckPanel from '../../components/accounting/BooksCheckPanel';
import accountingService from '../../services/accountingService';

vi.mock('../../services/accountingService', () => ({
  default: {
    getBooksCheck: vi.fn(),
    postMissingEntries: vi.fn(),
    previewPastCorrections: vi.fn(),
    getOpeningBalances: vi.fn(),
    saveOpeningBalances: vi.fn(),
  },
}));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../hooks/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));

const clean = {
  syncFrom: '2026-12-23T10:00:00Z',
  unposted: [],
  unpostedStockMovements: 0,
  productsWithoutCost: 0,
  ledger: { debit: 100, credit: 100, balanced: true },
  inventory: { ledger: 50, actual: 50, difference: 0 },
  receivable: { ledger: 0, actual: 0, difference: 0 },
  stockNotBilled: 0,
};
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BooksCheckPanel />
    </QueryClientProvider>
  );

describe('BooksCheckPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says when everything is in the books', async () => {
    accountingService.getBooksCheck.mockResolvedValue({ data: clean });
    show();
    expect(await screen.findByText('Everything is in the books')).toBeInTheDocument();
    expect(screen.queryByText('Add them now')).toBeNull();
  });

  it('says when what is owed to suppliers differs', async () => {
    accountingService.getBooksCheck.mockResolvedValue({ data: { ...clean, payable: { ledger: 100, actual: 80, difference: -20 } } });
    show();
    expect(await screen.findByText('What you owe suppliers differs from the books')).toBeInTheDocument();
  });

  it('lists what is missing and why it could not be added', async () => {
    accountingService.getBooksCheck.mockResolvedValue({
      data: { ...clean, unposted: [{ type: 'sale', id: 's1', label: 'SALE-1', amount: 115 }] },
    });
    accountingService.postMissingEntries.mockResolvedValue({
      data: { posted: 0, failed: [{ type: 'sale', id: 's1', label: 'SALE-1', reason: 'Debits must equal credits' }] },
    });
    show();
    expect(await screen.findByText('1 item not in the books yet')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add them now'));
    expect(await screen.findByText(/could not be added: Debits must equal credits/)).toBeInTheDocument();
  });

  it('previews older corrections only when asked', async () => {
    accountingService.getBooksCheck.mockResolvedValue({ data: clean });
    accountingService.previewPastCorrections.mockResolvedValue({
      data: { documents: { sales: 2, invoices: 0, expenses: 1 }, profitChange: -200, changes: [{ name: 'Sales Revenue', type: 'income', change: -200 }] },
    });
    show();
    const button = await screen.findByText('Preview corrections');
    expect(accountingService.previewPastCorrections).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByText(/Total profit would go down by GHS 200.00/)).toBeInTheDocument();
  });

  it('saves opening balances', async () => {
    accountingService.getBooksCheck.mockResolvedValue({ data: clean });
    accountingService.getOpeningBalances.mockResolvedValue({
      data: { date: '2026-12-01', accounts: [{ id: 'a1', code: '1000', name: 'Cash and Bank', type: 'asset', amount: 0 }] },
    });
    accountingService.saveOpeningBalances.mockResolvedValue({ data: {} });
    show();
    fireEvent.click(await screen.findByText('Enter opening balances'));
    fireEvent.change(await screen.findByLabelText('Cash and Bank'), { target: { value: '500' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(accountingService.saveOpeningBalances).toHaveBeenCalledWith({ date: '2026-12-01', balances: [{ accountId: 'a1', amount: 500 }] })
    );
  });
});
