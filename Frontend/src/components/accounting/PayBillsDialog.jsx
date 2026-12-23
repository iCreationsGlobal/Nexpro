import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import MobileFormDialog from '../MobileFormDialog';
import { PAYMENT_METHODS, refreshBills, spreadPayment, toAmount } from './supplierBillUi';
import supplierBillService from '../../services/supplierBillService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const MAX_BILLS = 100;

/**
 * Record money paid to one supplier, against one bill or all their unpaid bills.
 * @param {{ target: null | { vendorId: string, name: string, bill?: object }, onClose: () => void }} props
 */
const PayBillsDialog = ({ target, onClose }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(new Date());
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [amounts, setAmounts] = useState({});
  const [isDirty, setIsDirty] = useState(false);

  const billsQuery = useQuery({
    queryKey: ['supplierBills', 'toPay', target?.vendorId],
    queryFn: () => supplierBillService.list({ status: 'unpaid', vendorId: target.vendorId, limit: MAX_BILLS }),
    enabled: !!target && !target.bill,
    staleTime: 0,
  });
  const bills = target?.bill ? [target.bill] : billsQuery.data?.data || [];
  const billIds = bills.map((bill) => `${bill.id}:${bill.balance}`).join();

  useEffect(() => {
    if (!target) return;
    setDate(new Date());
    setMethod('cash');
    setReference('');
    setIsDirty(false);
  }, [target]);
  useEffect(() => {
    setAmounts(Object.fromEntries(bills.map((bill) => [bill.id, String(bill.balance)])));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the bills or what is owed change
  }, [target, billIds]);

  const total = toAmount(bills.reduce((sum, bill) => sum + toAmount(amounts[bill.id]), 0));
  const owed = toAmount(bills.reduce((sum, bill) => sum + bill.balance, 0));
  const tooMuch = bills.find((bill) => toAmount(amounts[bill.id]) > bill.balance);
  const negative = bills.some((bill) => toAmount(amounts[bill.id]) < 0);
  const isFuture = date && dayjs(date).isAfter(dayjs(), 'day');

  const pay = useMutation({
    mutationFn: () => supplierBillService.pay({
      paymentDate: dayjs(date).format('YYYY-MM-DD'),
      paymentMethod: method,
      reference,
      allocations: bills.filter((bill) => toAmount(amounts[bill.id]) > 0).map((bill) => ({ billId: bill.id, amount: toAmount(amounts[bill.id]) })),
    }),
    onSuccess: () => {
      showSuccess(`Payment of ${formatAmount(total)} to ${target.name} recorded`);
      refreshBills(queryClient);
      onClose();
    },
    onError: (error) => showError(error, error?.response?.data?.message || 'Could not record this payment'),
  });

  return (
    <MobileFormDialog
      open={!!target}
      onOpenChange={(open) => { if (!open) onClose(); }}
      isDirty={isDirty}
      title={target ? `Pay ${target.name}` : 'Pay supplier'}
      description="Record money you have already paid. This does not send any money."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="pay-bills-form" disabled={pay.isPending || total <= 0 || !!tooMuch || negative || !date || isFuture}>
            {pay.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record {formatAmount(total)}
          </Button>
        </>
      )}
    >
      {billsQuery.isLoading && !target?.bill && <p className="text-sm text-muted-foreground">Loading bills…</p>}
      {billsQuery.isError && <p className="text-sm text-destructive">Could not load the bills. Close this and try again.</p>}
      {target && bills.length > 0 && (
        <form id="pay-bills-form" className="space-y-5" onChange={() => setIsDirty(true)} onSubmit={(event) => { event.preventDefault(); pay.mutate(); }}>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label>Date paid</Label>
              <DatePicker date={date} onDateChange={setDate} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-method">Paid with</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger id="pay-method"><SelectValue /></SelectTrigger>
                <SelectContent>{PAYMENT_METHODS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-reference">Reference</Label>
              <Input id="pay-reference" value={reference} maxLength={100} placeholder="Optional" onChange={(event) => setReference(event.target.value)} />
            </div>
          </div>
          {bills.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="pay-total">Amount paid</Label>
              <Input
                id="pay-total" type="number" inputMode="decimal" min="0" step="0.01" placeholder={String(owed)}
                onChange={(event) => setAmounts(spreadPayment(bills, event.target.value))}
              />
              <p className="text-xs text-muted-foreground">Goes to the oldest bills first. You can change each one below.</p>
            </div>
          )}
          <ul className="space-y-2">
            {bills.map((bill) => (
              <li key={bill.id} className="flex items-center gap-3">
                <Label htmlFor={`pay-${bill.id}`} className="min-w-0 flex-1 font-normal">
                  <span className="block font-medium text-foreground">{bill.billNumber}{bill.supplierReference && ` · ${bill.supplierReference}`}</span>
                  <span className="block text-xs text-muted-foreground">{formatAmount(bill.balance)} owed, due {dayjs(bill.dueDate).format('D MMM YYYY')}</span>
                </Label>
                <Input
                  id={`pay-${bill.id}`} type="number" inputMode="decimal" min="0" step="0.01" className="w-32 text-right"
                  value={amounts[bill.id] ?? ''} onChange={(event) => setAmounts((current) => ({ ...current, [bill.id]: event.target.value }))}
                />
              </li>
            ))}
          </ul>
          {tooMuch && <p className="text-sm text-destructive">{tooMuch.billNumber} only has {formatAmount(tooMuch.balance)} left to pay.</p>}
          {isFuture && <p className="text-sm text-destructive">The payment date is in the future.</p>}
        </form>
      )}
    </MobileFormDialog>
  );
};

export default PayBillsDialog;
