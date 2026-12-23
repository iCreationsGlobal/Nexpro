import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BillsPanel from '../../components/accounting/BillsPanel';
import { recordLink } from '../../components/accounting/TransactionsSheet';
import { billStatus, spreadPayment } from '../../components/accounting/supplierBillUi';
import supplierBillService from '../../services/supplierBillService';
import expenseService from '../../services/expenseService';
import vendorService from '../../services/vendorService';

vi.mock('../../services/supplierBillService', () => ({
  default: Object.fromEntries(['list', 'getSummary', 'getDeliveries', 'getStatement', 'getById', 'create', 'update', 'cancel', 'pay', 'cancelPayment'].map((name) => [name, vi.fn()])),
}));
vi.mock('../../services/expenseService', () => ({ default: { getCategories: vi.fn() } }));
vi.mock('../../services/vendorService', () => ({ default: { getAll: vi.fn(), create: vi.fn() } }));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../hooks/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../../hooks/useWorkspaceScope', () => ({ useWorkspaceScope: () => ({ activeShopId: null, activeStudioLocationId: null }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1', activeTenant: { name: 'Ama Stores' }, hasFeature: () => true }) }));

const vendor = { id: 'v1', name: 'Kofi Wholesale' };
const bill = {
  id: 'b1', billNumber: 'BILL-0001', supplierReference: 'KW-9', vendorId: 'v1', vendor, billDate: '2026-12-01', dueDate: '2026-12-10', status: 'partial', isOverdue: true,
  total: 500, amountPaid: 200, balance: 300, notes: '',
  lines: [{ id: 'l1', kind: 'expense', category: 'Rent', description: '', amount: 500 }],
  payments: [{ id: 'p1', amount: 200, paymentMethod: 'cash', paymentDate: '2026-12-05', status: 'completed' }],
};
const second = { ...bill, id: 'b2', billNumber: 'BILL-0002', supplierReference: null, dueDate: '2026-12-30', isOverdue: false, status: 'open', total: 100, amountPaid: 0, balance: 100, payments: [] };
const summary = {
  owed: 400, overdue: 300, dueSoon: 100, totals: { notDue: 100, days1to30: 300, days31to60: 0, days61to90: 0, over90: 0, total: 400, bills: 2 },
  suppliers: [{ vendorId: 'v1', name: vendor.name, bills: 2, notDue: 100, days1to30: 300, days31to60: 0, days61to90: 0, over90: 0, total: 400 }],
  unpaidExpenses: { count: 1, total: 50 },
};
const Page = ({ start }) => {
  const [id, setId] = useState(start);
  return <BillsPanel openBillId={id} onOpenBill={setId} />;
};
const show = (start = null) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page start={start} />
    </QueryClientProvider>,
  );

describe('BillsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supplierBillService.getSummary.mockResolvedValue({ data: summary });
    supplierBillService.list.mockResolvedValue({ data: [bill, second], count: 2, pagination: { totalPages: 1 } });
    supplierBillService.getById.mockResolvedValue({ data: bill });
    supplierBillService.getDeliveries.mockResolvedValue({ data: [{ reference: 'grn-1', date: '2026-12-20', items: 2, value: 900 }] });
    supplierBillService.pay.mockResolvedValue({ data: {} });
    supplierBillService.cancelPayment.mockResolvedValue({ data: second });
    expenseService.getCategories.mockResolvedValue({ data: ['Rent', 'Inventory'], custom: [] });
    vendorService.getAll.mockResolvedValue({ data: [vendor] });
  });

  it('shows what is owed and only the late columns that have money in them', async () => {
    show();
    expect(await screen.findByText('Who you owe')).toBeInTheDocument();
    expect(screen.getByText('1–30 days late')).toBeInTheDocument();
    expect(screen.queryByText('Over 90 days')).toBeNull();
    expect(screen.getByText(/1 unpaid expense worth GHS 50.00/)).toBeInTheDocument();
  });

  it('spreads one payment over a supplier\'s bills, oldest first', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('Pay Kofi Wholesale'));
    fireEvent.change(await screen.findByLabelText('Amount paid'), { target: { value: '350' } });
    fireEvent.click(await screen.findByText('Record GHS 350.00'));
    await waitFor(() => expect(supplierBillService.pay).toHaveBeenCalledTimes(1));
    expect(supplierBillService.pay.mock.calls[0][0]).toMatchObject({ paymentMethod: 'cash', allocations: [{ billId: 'b1', amount: 300 }, { billId: 'b2', amount: 50 }] });
  });

  it('does not allow paying more than is owed', async () => {
    show('b1');
    fireEvent.click(await screen.findByText('Record payment'));
    fireEvent.change(await screen.findByLabelText(/GHS 300.00 owed/), { target: { value: '301' } });
    expect(await screen.findByText('BILL-0001 only has GHS 300.00 left to pay.')).toBeInTheDocument();
    expect(screen.getByText('Record GHS 301.00').closest('button')).toBeDisabled();
  });

  it('asks before removing a payment, and will not cancel a bill that has one', async () => {
    show('b1');
    fireEvent.click(await screen.findByLabelText('Remove the payment of GHS 200.00'));
    expect(screen.queryByText('Cancel bill')).toBeNull();
    expect(supplierBillService.cancelPayment).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('Remove payment'));
    await waitFor(() => expect(supplierBillService.cancelPayment).toHaveBeenCalledWith('p1'));
  });

  it('saves changes to a bill with its line ids', async () => {
    supplierBillService.update.mockResolvedValue({ data: bill });
    show('b1');
    fireEvent.click(await screen.findByText('Edit'));
    const dialog = (await screen.findByText('Change BILL-0001')).closest('[role=dialog]');
    fireEvent.change(within(dialog).getByLabelText('Line 1 amount'), { target: { value: '150' } });
    expect(await within(dialog).findByText(/GHS 200.00 has already been paid/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Line 1 amount'), { target: { value: '600' } });
    fireEvent.click(within(dialog).getByText('Save bill'));
    await waitFor(() => expect(supplierBillService.update).toHaveBeenCalledTimes(1));
    expect(supplierBillService.update.mock.calls[0]).toMatchObject(['b1', { vendorId: 'v1', billDate: '2026-12-01', dueDate: '2026-12-10', lines: [{ id: 'l1', kind: 'expense', category: 'Rent', amount: 600 }] }]);
  });
});

describe('supplier bill helpers', () => {
  it('names statuses and spreads payments', () => {
    expect([billStatus(bill), billStatus(second), billStatus({ status: 'void' })]).toEqual(['overdue', 'unpaid', 'cancelled']);
    expect(spreadPayment([second, bill], 320.1)).toEqual({ b1: '300', b2: '20.1' });
    expect(spreadPayment([bill], '')).toEqual({ b1: '' });
  });

  it('links entries to their bill', () => {
    expect(recordLink({ source: 'supplier_payment', sourceId: 'p1', metadata: { billId: 'b1' } }).to).toBe('/accounting?tab=bills&bill=b1');
    expect(recordLink({ source: 'supplier_payment', sourceId: 'p1' })).toBeNull();
  });
});
