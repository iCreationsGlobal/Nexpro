import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import StatusChip from '../StatusChip';
import BillFormDialog from './BillFormDialog';
import BillSheet from './BillSheet';
import PayBillsDialog from './PayBillsDialog';
import SupplierStatementSheet from './SupplierStatementSheet';
import { billStatus } from './supplierBillUi';
import supplierBillService from '../../services/supplierBillService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import useDebounce from '../../hooks/useDebounce';
import { useWorkspaceScope } from '../../hooks/useWorkspaceScope';

const PAGE_SIZE = 20;
const FILTERS = [
  { key: 'unpaid', label: 'Not fully paid', empty: 'You do not owe any supplier.' },
  { key: 'overdue', label: 'Overdue', empty: 'No bills are overdue.' },
  { key: 'paid', label: 'Paid', empty: 'No bills have been fully paid yet.' },
  { key: 'void', label: 'Cancelled', empty: 'No cancelled bills.' },
  { key: 'all', label: 'All bills', empty: 'No bills yet.' },
];
const AGES = [
  { key: 'notDue', label: 'Not due' },
  { key: 'days1to30', label: '1–30 days late' },
  { key: 'days31to60', label: '31–60 days' },
  { key: 'days61to90', label: '61–90 days' },
  { key: 'over90', label: 'Over 90 days' },
];
const linkClass = 'rounded text-left font-medium text-foreground underline decoration-dotted underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Supplier bills: what is owed, to whom, and how late it is.
 * @param {{ openBillId?: string|null, onOpenBill: (id: string|null) => void }} props The open bill lives in the page address, so it can be linked to.
 */
const BillsPanel = ({ openBillId = null, onOpenBill }) => {
  const { activeTenantId } = useAuth();
  const { activeShopId, activeStudioLocationId } = useWorkspaceScope();
  const { formatAmount } = useCurrency();
  const [status, setStatus] = useState('unpaid');
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({ open: false, bill: null });
  const [payTarget, setPayTarget] = useState(null);
  const [statementFor, setStatementFor] = useState(null);
  const search = useDebounce(text.trim(), 300);
  const scope = [activeTenantId, activeShopId, activeStudioLocationId];
  const params = { status, search, page, limit: PAGE_SIZE };

  const summaryQuery = useQuery({ queryKey: ['supplierBills', 'summary', ...scope], queryFn: supplierBillService.getSummary, staleTime: 0 });
  const listQuery = useQuery({
    queryKey: ['supplierBills', 'list', ...scope, params],
    queryFn: () => supplierBillService.list(params),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const summary = summaryQuery.data?.data;
  const bills = listQuery.data?.data || [];
  const pages = Math.max(1, listQuery.data?.pagination?.totalPages || 1);
  const filter = FILTERS.find((item) => item.key === status);
  // Late columns with nothing in them only take up room.
  const ages = summary ? AGES.filter((age) => summary.totals[age.key] > 0) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-muted-foreground">Enter a bill when a supplier charges you. Record the payment when you pay.</p>
        <Button onClick={() => setForm({ open: true, bill: null })}><Plus className="mr-2 h-4 w-4" />New bill</Button>
      </div>

      {summaryQuery.isError && !summary && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">Could not work out what you owe.</p>
          <Button variant="outline" size="sm" onClick={() => summaryQuery.refetch()}>Try again</Button>
        </div>
      )}
      {summary && (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[
            { label: 'You owe suppliers', value: summary.owed, className: 'col-span-2 lg:col-span-1' },
            { label: 'Overdue', value: summary.overdue, tone: summary.overdue > 0 ? 'text-destructive' : '' },
            { label: 'Due in the next 7 days', value: summary.dueSoon },
          ].map((item) => (
            <div key={item.label} className={`rounded-lg border border-border bg-card p-4 ${item.className || ''}`}>
              <dt className="text-xs text-muted-foreground">{item.label}</dt>
              <dd className={`text-lg font-semibold tabular-nums ${item.tone || 'text-foreground'}`}>{formatAmount(item.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {summary?.unpaidExpenses.count > 0 && (
        <p className="text-sm text-muted-foreground">
          You also have {summary.unpaidExpenses.count} unpaid {summary.unpaidExpenses.count === 1 ? 'expense' : 'expenses'} worth {formatAmount(summary.unpaidExpenses.total)} on the Expenses page, not counted here. Do not enter them again as bills.
        </p>
      )}

      {summary?.suppliers.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Who you owe</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Supplier</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  {ages.map((age) => <TableHead key={age.key} className="hidden whitespace-nowrap sm:table-cell text-right">{age.label}</TableHead>)}
                  <TableHead><span className="sr-only">Pay</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.suppliers.map((supplier) => (
                  <TableRow key={supplier.vendorId}>
                    <TableCell>
                      <button type="button" className={linkClass} onClick={() => setStatementFor({ id: supplier.vendorId, name: supplier.name })}>{supplier.name}</button>
                      <span className="block text-xs text-muted-foreground">{supplier.bills} {supplier.bills === 1 ? 'bill' : 'bills'}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{formatAmount(supplier.total)}</TableCell>
                    {ages.map((age) => <TableCell key={age.key} className="hidden whitespace-nowrap sm:table-cell text-right tabular-nums">{supplier[age.key] ? formatAmount(supplier[age.key]) : ''}</TableCell>)}
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" aria-label={`Pay ${supplier.name}`} onClick={() => setPayTarget({ vendorId: supplier.vendorId, name: supplier.name })}>Pay</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="space-y-3">
          <CardTitle className="text-base">Bills</CardTitle>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={text} aria-label="Search bills" placeholder="Search supplier or bill number" className="sm:max-w-xs"
              onChange={(event) => { setText(event.target.value); setPage(1); }}
            />
            <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
              <SelectTrigger aria-label="Which bills to show" className="sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>{FILTERS.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {listQuery.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading bills…</p>}
          {listQuery.isError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">Could not load the bills.</p>
              <Button variant="outline" size="sm" onClick={() => listQuery.refetch()}>Try again</Button>
            </div>
          )}
          {listQuery.isSuccess && bills.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">{search ? `No bills match “${search}”.` : filter.empty}</p>
          )}
          {!listQuery.isError && bills.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill</TableHead>
                  <TableHead className="hidden sm:table-cell">Pay by</TableHead>
                  <TableHead className="hidden sm:table-cell">Status</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Total</TableHead>
                  <TableHead className="text-right">Still owed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bills.map((bill) => (
                  <TableRow key={bill.id}>
                    <TableCell>
                      <button type="button" className={linkClass} onClick={() => onOpenBill(bill.id)}>{bill.vendor?.name || 'Supplier'}</button>
                      <span className="block text-xs text-muted-foreground">{[bill.billNumber, bill.supplierReference].filter(Boolean).join(' · ')}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:hidden">
                        <StatusChip status={billStatus(bill)} />Pay by {dayjs(bill.dueDate).format('D MMM YYYY')}
                      </span>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{dayjs(bill.dueDate).format('D MMM YYYY')}</TableCell>
                    <TableCell className="hidden sm:table-cell"><StatusChip status={billStatus(bill)} /></TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{formatAmount(bill.total)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{formatAmount(bill.balance)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {(pages > 1 || page > 1) && (
            <div className="mt-4 flex items-center justify-between">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <BillSheet
        billId={openBillId}
        onClose={() => onOpenBill(null)}
        onEdit={(bill) => setForm({ open: true, bill })}
        onPay={(bill) => setPayTarget({ vendorId: bill.vendorId, name: bill.vendor?.name || 'supplier', bill })}
        onStatement={(supplier) => { onOpenBill(null); setStatementFor(supplier); }}
      />
      <SupplierStatementSheet supplier={statementFor} onClose={() => setStatementFor(null)} />
      <BillFormDialog open={form.open} bill={form.bill} onOpenChange={(open) => setForm((current) => ({ ...current, open }))} onSaved={(bill) => onOpenBill(bill.id)} />
      <PayBillsDialog target={payTarget} onClose={() => setPayTarget(null)} />
    </div>
  );
};

export default BillsPanel;
