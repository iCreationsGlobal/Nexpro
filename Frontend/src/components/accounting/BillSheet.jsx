import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import StatusChip from '../StatusChip';
import { billStatus, methodLabel, refreshBills } from './supplierBillUi';
import supplierBillService from '../../services/supplierBillService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const day = (value) => dayjs(value).format('D MMM YYYY');

const Row = ({ label, children, strong }) => (
  <div className={`flex justify-between gap-4 ${strong ? 'font-semibold text-foreground' : ''}`}>
    <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
    <dd className="text-right tabular-nums text-foreground">{children}</dd>
  </div>
);

/** One bill: what it was for, what has been paid, and everything that can be done with it. */
const BillSheet = ({ billId, onClose, onEdit, onPay, onStatement }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  // null, { type: 'bill' } or { type: 'payment', payment }
  const [confirm, setConfirm] = useState(null);

  const billQuery = useQuery({
    queryKey: ['supplierBills', 'bill', activeTenantId, billId],
    queryFn: () => supplierBillService.getById(billId),
    enabled: !!billId,
    staleTime: 0,
    retry: (count, error) => count < 2 && !(error?.response?.status < 500),
  });
  const bill = billId ? billQuery.data?.data : null;

  const undo = useMutation({
    mutationFn: () => (confirm.type === 'bill' ? supplierBillService.cancel(bill.id) : supplierBillService.cancelPayment(confirm.payment.id)),
    onSuccess: () => {
      showSuccess(confirm.type === 'bill' ? `${bill.billNumber} cancelled` : 'Payment removed');
      setConfirm(null);
      refreshBills(queryClient);
    },
    onError: (error) => {
      setConfirm(null);
      showError(error, 'Could not do that. Try again.');
    },
  });

  const payments = (bill?.payments || []).filter((payment) => payment.status === 'completed');
  const isLive = bill && bill.status !== 'void';

  return (
    <>
      <Sheet open={!!billId} onOpenChange={(open) => { if (!open) onClose(); }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{bill ? bill.billNumber : 'Supplier bill'}</SheetTitle>
            <SheetDescription>{bill?.vendor?.name || ' '}</SheetDescription>
          </SheetHeader>
          {billQuery.isLoading && <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading the bill…</p>}
          {billQuery.isError && !bill && (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">{billQuery.error?.response?.data?.message || 'Could not load this bill.'}</p>
              <Button variant="outline" size="sm" onClick={() => billQuery.refetch()}>Try again</Button>
            </div>
          )}
          {bill && (
            <div className="mt-4 space-y-6 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={billStatus(bill)} />
                <span className="flex-1" />
                {isLive && bill.balance > 0 && <Button size="sm" onClick={() => onPay(bill)}>Record payment</Button>}
                {isLive && <Button size="sm" variant="outline" onClick={() => onEdit(bill)}>Edit</Button>}
              </div>
              <dl className="space-y-2">
                {bill.supplierReference && <Row label="Their invoice number">{bill.supplierReference}</Row>}
                <Row label="Bill date">{day(bill.billDate)}</Row>
                <Row label="Pay by">{day(bill.dueDate)}</Row>
                {bill.creator?.name && <Row label="Entered by">{bill.creator.name}</Row>}
              </dl>
              <section className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">What it is for</h3>
                <dl className="space-y-2">
                  {bill.lines.map((line) => (
                    <Row key={line.id} label={<>{line.kind === 'stock' ? 'Stock' : line.category}{line.description && ` · ${line.description}`}</>}>{formatAmount(line.amount)}</Row>
                  ))}
                  <div className="space-y-2 border-t pt-2">
                    <Row label="Total" strong>{formatAmount(bill.total)}</Row>
                    {isLive && <Row label="Paid">{formatAmount(bill.amountPaid)}</Row>}
                    {isLive && <Row label="Still owed" strong>{formatAmount(bill.balance)}</Row>}
                  </div>
                </dl>
              </section>
              {payments.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium text-foreground">Payments</h3>
                  <ul className="divide-y">
                    {payments.map((payment) => (
                      <li key={payment.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0">
                          <span className="block text-foreground">{formatAmount(payment.amount)} · {methodLabel(payment.paymentMethod)}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[day(payment.paymentDate), payment.reference, payment.creator?.name].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <Button size="sm" variant="ghost" aria-label={`Remove the payment of ${formatAmount(payment.amount)}`} onClick={() => setConfirm({ type: 'payment', payment })}>Remove</Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {bill.notes && <p className="whitespace-pre-wrap text-foreground">{bill.notes}</p>}
              <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                <Button size="sm" variant="outline" onClick={() => onStatement(bill.vendor)}>Supplier statement</Button>
                {isLive && payments.length === 0 && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm({ type: 'bill' })}>Cancel bill</Button>}
                {isLive && payments.length > 0 && <p className="text-xs text-muted-foreground">To cancel this bill, remove its payments first.</p>}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.type === 'bill' ? `Cancel ${bill?.billNumber}?` : 'Remove this payment?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.type === 'bill'
                ? 'It will no longer count as money you owe or as a cost. It stays in your list of cancelled bills.'
                : `The bill will show ${formatAmount(confirm?.payment?.amount || 0)} more owed. Do this only if the payment was entered by mistake.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction loading={undo.isPending} onClick={(event) => { event.preventDefault(); undo.mutate(); }}>
              {confirm?.type === 'bill' ? 'Cancel bill' : 'Remove payment'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default BillSheet;
