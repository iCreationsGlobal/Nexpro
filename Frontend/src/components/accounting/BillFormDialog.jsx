import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import MobileFormDialog from '../MobileFormDialog';
import SupplierPicker from './SupplierPicker';
import { refreshBills, toAmount } from './supplierBillUi';
import expenseService from '../../services/expenseService';
import supplierBillService from '../../services/supplierBillService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const DAY = 'YYYY-MM-DD';
const STOCK = 'stock';
const NO_DELIVERY = 'none';
const STOCK_CATEGORIES = /^(inventory|stock)( purchases?)?$/i;

/** `choice` is "stock", or "expense:<category>". */
const emptyLine = (key) => ({ key, id: null, choice: '', description: '', amount: '', delivery: null });
const lineFromBill = (line, key) => ({
  key,
  id: line.id,
  choice: line.kind === 'stock' ? STOCK : `expense:${line.category}`,
  description: line.description || '',
  amount: String(Number(line.amount)),
  delivery: line.deliveryReference ? { reference: line.deliveryReference, value: Number(line.deliveryValue) } : null,
});

/** Enter a supplier's bill, or change one. */
const BillFormDialog = ({ open, onOpenChange, bill = null, onSaved }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const nextKey = useRef(1);
  const [supplier, setSupplier] = useState(null);
  const [reference, setReference] = useState('');
  const [billDate, setBillDate] = useState(new Date());
  const [dueDate, setDueDate] = useState(new Date());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([]);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!open) return;
    const key = () => (nextKey.current += 1);
    setSupplier(bill?.vendor || null);
    setReference(bill?.supplierReference || '');
    setBillDate(bill ? dayjs(bill.billDate).toDate() : new Date());
    setDueDate(bill ? dayjs(bill.dueDate).toDate() : dayjs().add(30, 'day').toDate());
    setNotes(bill?.notes || '');
    setLines(bill ? bill.lines.map((line) => lineFromBill(line, key())) : [emptyLine(key())]);
    setIsDirty(false);
  }, [open, bill]);

  const categoriesQuery = useQuery({ queryKey: ['expenses', 'categories', 'bills'], queryFn: expenseService.getCategories, enabled: open });
  const deliveriesQuery = useQuery({ queryKey: ['supplierBills', 'deliveries'], queryFn: supplierBillService.getDeliveries, enabled: open, staleTime: 0 });
  const deliveries = deliveriesQuery.data?.data || [];
  const categories = useMemo(() => {
    const inUse = lines.filter((line) => line.choice.startsWith('expense:')).map((line) => line.choice.slice(8));
    return [...new Set([...(categoriesQuery.data?.data || []), ...inUse])].filter((name) => !STOCK_CATEGORIES.test(name));
  }, [categoriesQuery.data, lines]);

  const edit = (setter) => (value) => { setter(value); setIsDirty(true); };
  const changeLine = (key, values) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...values } : line)));
    setIsDirty(true);
  };
  const total = toAmount(lines.reduce((sum, line) => sum + toAmount(line.amount), 0));
  const paid = Number(bill?.amountPaid || 0);

  let problem = null;
  if (!supplier) problem = 'Choose a supplier.';
  else if (!billDate || !dueDate) problem = 'Choose the bill and due dates.';
  else if (dayjs(dueDate).isBefore(billDate, 'day')) problem = 'The due date is before the bill date.';
  else if (lines.some((line) => !line.choice)) problem = 'Choose what each line is for.';
  else if (lines.some((line) => toAmount(line.amount) <= 0)) problem = 'Enter an amount on each line.';
  else if (total < paid) problem = `${formatAmount(paid)} has already been paid on this bill, so it cannot be less.`;

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        vendorId: supplier.id,
        supplierReference: reference,
        billDate: dayjs(billDate).format(DAY),
        dueDate: dayjs(dueDate).format(DAY),
        notes,
        lines: lines.map((line) => ({
          id: line.id,
          kind: line.choice === STOCK ? 'stock' : 'expense',
          category: line.choice === STOCK ? null : line.choice.slice(8),
          description: line.description,
          amount: toAmount(line.amount),
          deliveryReference: line.choice === STOCK ? line.delivery?.reference || null : null,
        })),
      };
      return bill ? supplierBillService.update(bill.id, payload) : supplierBillService.create(payload);
    },
    onSuccess: (response) => {
      showSuccess(bill ? 'Bill updated' : `${response.data.billNumber} saved`);
      refreshBills(queryClient);
      onOpenChange(false);
      onSaved?.(response.data);
    },
    onError: (error) => showError(error, error?.response?.data?.message || 'Could not save this bill'),
  });

  const deliveryLabel = (item) => `${dayjs(item.date).format('D MMM YYYY')} · ${item.items} ${item.items === 1 ? 'item' : 'items'} · ${formatAmount(item.value)}`;

  return (
    <MobileFormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      title={bill ? `Change ${bill.billNumber}` : 'New supplier bill'}
      description="Record what a supplier has charged you, even if you will pay later."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="supplier-bill-form" disabled={save.isPending || !!problem}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save bill
          </Button>
        </>
      )}
    >
      <form id="supplier-bill-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (!problem) save.mutate(); }}>
        <div className="space-y-2">
          <Label htmlFor="bill-supplier">Supplier</Label>
          <SupplierPicker id="bill-supplier" value={supplier} onChange={edit(setSupplier)} disabled={paid > 0} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="bill-reference">Their invoice number</Label>
            <Input id="bill-reference" value={reference} maxLength={100} placeholder="Optional" onChange={(event) => edit(setReference)(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Bill date</Label>
            <DatePicker date={billDate} onDateChange={edit(setBillDate)} />
          </div>
          <div className="space-y-2">
            <Label>Pay by</Label>
            <DatePicker date={dueDate} onDateChange={edit(setDueDate)} />
          </div>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-foreground">What is it for?</legend>
          {lines.map((line, index) => {
            const taken = lines.filter((other) => other.key !== line.key).map((other) => other.delivery?.reference);
            const options = [
              ...(line.delivery && !deliveries.some((item) => item.reference === line.delivery.reference) ? [line.delivery] : []),
              ...deliveries.filter((item) => !taken.includes(item.reference)),
            ];
            const difference = line.delivery ? toAmount(toAmount(line.amount) - line.delivery.value) : 0;
            return (
              <div key={line.key} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_9rem]">
                    <Select value={line.choice || undefined} onValueChange={(choice) => changeLine(line.key, { choice, delivery: choice === STOCK ? line.delivery : null })}>
                      <SelectTrigger aria-label={`Line ${index + 1} is for`}><SelectValue placeholder="Stock, rent, fuel…" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={STOCK}>Stock (goods to sell)</SelectItem>
                        {categories.map((name) => <SelectItem key={name} value={`expense:${name}`}>{name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Input
                      type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" className="text-right"
                      aria-label={`Line ${index + 1} amount`} value={line.amount} onChange={(event) => changeLine(line.key, { amount: event.target.value })}
                    />
                  </div>
                  {lines.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${index + 1}`} onClick={() => { setLines(lines.filter((other) => other.key !== line.key)); setIsDirty(true); }}>
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <Input value={line.description} placeholder="Details (optional)" aria-label={`Line ${index + 1} details`} onChange={(event) => changeLine(line.key, { description: event.target.value })} />
                {line.choice === STOCK && (options.length > 0 || line.delivery) && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground" htmlFor={`delivery-${line.key}`}>Which delivery was this for?</Label>
                    <Select
                      value={line.delivery?.reference || NO_DELIVERY}
                      onValueChange={(value) => {
                        const delivery = options.find((item) => item.reference === value) || null;
                        changeLine(line.key, { delivery, ...(delivery && !line.amount ? { amount: String(delivery.value) } : {}) });
                      }}
                    >
                      <SelectTrigger id={`delivery-${line.key}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_DELIVERY}>Not received yet, or not sure</SelectItem>
                        {options.map((item) => <SelectItem key={item.reference} value={item.reference}>{item.date ? deliveryLabel(item) : `This bill's delivery · ${formatAmount(item.value)}`}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {difference !== 0 && toAmount(line.amount) > 0 && (
                      <p className="text-xs text-muted-foreground">
                        At your cost prices this delivery was worth {formatAmount(line.delivery.value)}. The {formatAmount(Math.abs(difference))} {difference > 0 ? 'extra' : 'saved'} will count in your cost of sales. Update your cost prices if the supplier&apos;s price has changed.
                      </p>
                    )}
                  </div>
                )}
                {line.choice === STOCK && !line.delivery && (
                  <p className="text-xs text-muted-foreground">This does not add to your stock count. Use Receive stock on the Products page for that.</p>
                )}
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" onClick={() => { setLines([...lines, emptyLine((nextKey.current += 1))]); setIsDirty(true); }}>
            <Plus className="mr-2 h-4 w-4" />Add a line
          </Button>
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="bill-notes">Notes</Label>
          <Textarea id="bill-notes" rows={2} maxLength={2000} value={notes} onChange={(event) => edit(setNotes)(event.target.value)} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <p className="font-semibold text-foreground">Total {formatAmount(total)}</p>
          {isDirty && problem && <p className="text-sm text-muted-foreground">{problem}</p>}
        </div>
      </form>
    </MobileFormDialog>
  );
};

export default BillFormDialog;
