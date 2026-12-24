import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuditTrailPanel from '../../components/accounting/AuditTrailPanel';
import accountingService from '../../services/accountingService';

vi.mock('../../services/accountingService', () => ({ default: { getAuditTrail: vi.fn() } }));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1', activeTenant: { name: 'Ama Stores' }, hasFeature: () => true }) }));

const base = { userId: 'u1', userName: 'Efua', isSupport: false, changes: null, note: null, amount: null, createdAt: '2026-12-20T10:00:00Z' };
const rows = [
  { ...base, id: '1', action: 'changed', entityType: 'expense', entityId: 'e1', label: 'EXP-1', amount: 80, changes: { amount: { from: 100, to: 80 }, status: { from: 'paid', to: null } } },
  { ...base, id: '2', action: 'reopened', entityType: 'month', label: 'October 2026', note: 'Wrong rent', userName: 'Kofi', isSupport: true },
  { ...base, id: '3', action: 'deleted', entityType: 'sale', entityId: 's1', label: 'SALE-9', userId: null, userName: null },
  { ...base, id: '4', action: 'changed', entityType: 'asset', entityId: 'v1', label: 'Van', amount: 1200, changes: { lifeMonths: { from: 60, to: 96 } } },
];
const show = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AuditTrailPanel /></QueryClientProvider></MemoryRouter>);
Element.prototype.scrollIntoView = vi.fn();

describe('AuditTrailPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accountingService.getAuditTrail.mockResolvedValue({ data: { count: 4, rows, people: [{ id: 'u1', name: 'Efua' }] } });
  });

  it('says who did what, with old and new values', async () => {
    show();
    expect(await screen.findByText('Amount: GHS 100.00 → GHS 80.00')).toBeInTheDocument();
    expect(screen.getByText('Status: paid → nothing')).toBeInTheDocument();
    expect(screen.getByText('Months it lasts: 60 → 96')).toBeInTheDocument();
    expect(screen.getByText('Reason: Wrong rent')).toBeInTheDocument();
    expect(screen.getByText(/Kofi \(ABS support\)/)).toBeInTheDocument();
    expect(screen.getByText(/^Automatic/)).toBeInTheDocument();
    expect(screen.getByLabelText('Open expense EXP-1')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Open sale/)).not.toBeInTheDocument();
  });

  it('filters by kind and clears when nothing matches', async () => {
    show();
    await screen.findByText('Reason: Wrong rent');
    accountingService.getAuditTrail.mockResolvedValue({ data: { count: 0, rows: [], people: [] } });
    fireEvent.click(screen.getByLabelText('Kind'));
    fireEvent.click(await screen.findByRole('option', { name: 'Fixed asset' }));
    await waitFor(() => expect(accountingService.getAuditTrail).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'asset' })));
    fireEvent.click(await screen.findByText('Clear filters'));
    await waitFor(() => expect(accountingService.getAuditTrail.mock.lastCall[0].type).toBeUndefined());
  });
});
