import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BankingPanel from '../../components/accounting/BankingPanel';
import bankingService from '../../services/bankingService';
import expenseService from '../../services/expenseService';

vi.mock('../../services/bankingService', () => ({
  default: Object.fromEntries([
    'getAccounts', 'addAccount', 'updateAccount', 'setMethods', 'getCategories', 'getRecorded', 'recordMoney', 'undoMoney', 'getBookLines', 'getStatementLines', 'readStatement',
    'undoImport', 'match', 'addFromLine', 'undoLine', 'ignoreLine', 'getReconciliations', 'startReconciliation', 'getReconciliation', 'updateReconciliation', 'setCleared', 'finishReconciliation', 'undoReconciliation',
  ].map((name) => [name, vi.fn()])),
}));
vi.mock('../../services/expenseService', () => ({ default: { getCategories: vi.fn() } }));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../hooks/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1', activeTenant: { name: 'Ama Stores' }, hasFeature: () => true }) }));

const base = { isActive: true, accountNumber: null, statement: null, toReview: 0, lastReconciled: null, openReconciliationId: null };
const bank = { ...base, id: 'a1', name: 'GCB', kind: 'bank', balance: 700, statement: { date: '2026-12-20', balance: 690 }, toReview: 3 };
const cash = { ...base, id: 'a2', name: 'Cash and Bank', kind: 'cash', isBuiltIn: true, balance: -20 };
const lines = [
  { id: 's1', date: '2026-12-05', description: 'RENT', amount: -300, suggestion: { id: 'j1', description: 'Expense EXP-1', date: '2026-12-04', amount: -300, isSure: true } },
  { id: 's2', date: '2026-12-06', description: 'DEPOSIT', amount: 100, suggestion: { id: 'j2', description: 'Sale 1', date: '2026-12-06', amount: 100, isSure: true } },
  { id: 's3', date: '2026-12-07', description: 'SMS CHARGE', amount: -10, suggestion: null },
];
const reconciliation = {
  id: 'r1', status: 'open', statementDate: '2026-12-20', account: { id: 'a1', name: 'GCB' }, opening: 1000, closing: 700, canUndo: true,
  lines: [
    { id: 'j1', date: '2026-12-04', description: 'Rent paid', amount: -300, isCleared: false },
    { id: 'j3', date: '2026-12-19', description: 'Cheque 9', amount: -50, isCleared: false },
  ],
};
const Page = ({ start }) => {
  const [at, setAt] = useState(start);
  return <BankingPanel accountId={at.account} reconciliationId={at.reconcile} onNavigate={setAt} />;
};
const show = (start = {}) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page start={start} /></QueryClientProvider>
    </MemoryRouter>,
  );

// Radix selects scroll to the chosen item, which jsdom cannot do.
Element.prototype.scrollIntoView = vi.fn();

describe('BankingPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const ok = (data) => ({ data });
    bankingService.getAccounts.mockResolvedValue(ok({ accounts: [bank, cash], methods: { cash: 'a2', mobile_money: 'a2', card: 'a2', bank_transfer: 'a1', cheque: 'a2' }, couldAdd: [] }));
    bankingService.getRecorded.mockResolvedValue(ok([]));
    bankingService.getCategories.mockResolvedValue(ok([{ id: 'c1', name: 'Owner Capital', type: 'equity' }]));
    bankingService.getStatementLines.mockResolvedValue(ok({ rows: lines, count: 3, latestImport: { importId: 'i1', count: 3, importedAt: '2026-12-20' } }));
    bankingService.getReconciliations.mockResolvedValue(ok([]));
    bankingService.getReconciliation.mockResolvedValue(ok(reconciliation));
    ['match', 'addFromLine', 'setCleared', 'finishReconciliation', 'recordMoney', 'addAccount'].forEach((name) => bankingService[name].mockResolvedValue(ok({ id: 'a1' })));
    expenseService.getCategories.mockResolvedValue({ data: ['Rent', 'Inventory'] });
  });

  it('shows each account and accepts every clear match at once', async () => {
    show();
    expect(await screen.findByText('3 statement lines to review')).toBeInTheDocument();
    expect(screen.getByText('(GHS 20.00)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('GHS 700.00'));
    fireEvent.click(await screen.findByText('Accept all 2'));
    await waitFor(() => expect(bankingService.match).toHaveBeenCalledWith([{ lineId: 's1', bookLineIds: ['j1'] }, { lineId: 's2', bookLineIds: ['j2'] }]));
  });

  it('adds a statement line as a transfer with a fee', async () => {
    show({ account: 'a1' });
    const row = (await screen.findByText('SMS CHARGE')).closest('li');
    fireEvent.click(within(row).getByText('Add'));
    fireEvent.click(await screen.findByText('To my other account'));
    fireEvent.click(screen.getByLabelText('Where did it go?'));
    fireEvent.click(await screen.findByRole('option', { name: 'Cash and Bank' }));
    fireEvent.change(screen.getByLabelText('Fee taken'), { target: { value: '1' } });
    expect(screen.getByText(/GHS 10.00 leaves GCB, GHS 9.00 reaches Cash and Bank/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(bankingService.addFromLine).toHaveBeenCalledWith('s3', { type: 'transfer', otherAccountId: 'a2', fee: 1, description: 'SMS CHARGE' }));
  }, 20000);

  it('only finishes a reconciliation when the difference is zero', async () => {
    show({ account: 'a1', reconcile: 'r1' });
    expect(await screen.findByText('(GHS 300.00)')).toBeInTheDocument();
    const finish = screen.getByText('Finish').closest('button');
    expect(finish).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Rent paid, GHS 300.00'));
    expect(await screen.findByText('Your books agree with the statement.')).toBeInTheDocument();
    expect(bankingService.setCleared).toHaveBeenCalledWith('r1', ['j1'], true);
    await waitFor(() => expect(finish).toBeEnabled());
    fireEvent.click(finish);
    await waitFor(() => expect(bankingService.finishReconciliation).toHaveBeenCalledWith('r1'));
  });

  it('shows how a statement file was read before importing it', async () => {
    const preview = {
      headers: ['Date', 'Narration', 'Debit', 'Credit'], mapping: { headerRow: 0, dateOrder: 'dmy', columns: { date: 0, description: 1, reference: null, amount: null, moneyIn: 3, moneyOut: 2, direction: null, balance: null, balanceBefore: null } },
      warning: null, problems: [], problemCount: 0, count: 2, duplicates: 1, moneyIn: 5, moneyOut: 0, from: '2026-12-01', to: '2026-12-02', sample: [{ date: '2026-12-01', description: 'A', amount: 5 }],
    };
    bankingService.readStatement.mockResolvedValue({ data: preview });
    show({ account: 'a1' });
    fireEvent.click(await screen.findByText('Import a statement'));
    const file = new File(['x'], 'dec.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Statement file'), { target: { files: [file] } });
    expect(await screen.findByText(/1 already imported/)).toBeInTheDocument();
    bankingService.readStatement.mockResolvedValue({ data: { imported: 1, duplicates: 1 } });
    fireEvent.click(screen.getByText('Import 1 line'));
    await waitFor(() => expect(bankingService.readStatement).toHaveBeenLastCalledWith('a1', file, { mapping: preview.mapping, commit: true }));
  });
});
