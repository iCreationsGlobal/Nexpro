import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import MobileFormDialog from '../MobileFormDialog';
import { toAmount } from './supplierBillUi';
import { errorText, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import expenseService from '../../services/expenseService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const CHARGES = 'Bank Charges';
const STOCK = /^(inventory|stock)( purchases?)?$/i;
const GROUPS = [
  { types: ['income'], label: 'Income' },
  { types: ['equity'], label: "Owner's money" },
  { types: ['liability'], label: 'Loans and money owed' },
  { types: ['asset'], label: 'Assets' },
  { types: ['expense', 'cogs'], label: 'Costs (a refund)', inOnly: true },
];

/**
 * Record a transfer, or money in or out. With `line`, the amount and date come from a bank statement line
 * and saving also matches it.
 * @param {{ target: null | { mode?: 'transfer'|'in'|'out', accountId?: string, line?: object }, accounts: object[], onClose: () => void }} props
 */
const RecordMoneyDialog = ({ target, accounts, onClose }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const line = target?.line;
  const [form, setForm] = useState({});
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!target) return;
    const first = target.accountId || accounts[0]?.id || '';
    setForm({
      mode: target.mode || 'transfer', accountId: first, otherId: '', purpose: '', fee: '',
      amount: line ? String(Math.abs(line.amount)) : '', date: line ? dayjs(line.date).toDate() : new Date(), description: line?.description || '', reference: '',
    });
    setIsDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens, not when balances refresh behind it
  }, [target]);
  const change = (values) => { setForm((current) => ({ ...current, ...values })); setIsDirty(true); };

  const direction = line ? (line.amount > 0 ? 'in' : 'out') : form.mode === 'in' ? 'in' : 'out';
  const isTransfer = form.mode === 'transfer';
  const expenseQuery = useQuery({ queryKey: ['expenses', 'categories', 'bills'], queryFn: expenseService.getCategories, enabled: !!target });
  const accountQuery = useQuery({ queryKey: ['banking', 'categories'], queryFn: bankingService.getCategories, enabled: !!target });
  const expenseCategories = [...new Set([CHARGES, ...(expenseQuery.data?.data || [])])].filter((name) => !STOCK.test(name));
  const others = accounts.filter((account) => account.isActive && account.id !== form.accountId);

  const amount = toAmount(form.amount);
  const fee = isTransfer ? toAmount(form.fee) : 0;
  // On a statement the money out already includes the fee, and the money in is what is left after it.
  const leaves = !line ? toAmount(amount + fee) : direction === 'in' ? toAmount(amount + fee) : amount;
  const arrives = toAmount(leaves - fee);
  const nameOf = (id) => accounts.find((account) => account.id === id)?.name || '';
  const [fromId, toId] = direction === 'in' ? [form.otherId, form.accountId] : [form.accountId, form.otherId];
  const isFuture = form.date && dayjs(form.date).isAfter(dayjs(), 'day');
  const ready = amount > 0 && form.date && !isFuture && fee >= 0 && arrives > 0 && form.accountId && (isTransfer ? form.otherId : form.purpose);

  const save = useMutation({
    mutationFn: () => {
      const [kind, ...rest] = String(form.purpose).split(':');
      const what = isTransfer
        ? { type: 'transfer', otherAccountId: form.otherId, fee: fee || undefined }
        : kind === 'expense' ? { type: 'expense', category: rest.join(':') } : { type: 'account', counterAccountId: rest.join(':') };
      const payload = { ...what, description: form.description };
      if (line) return bankingService.addFromLine(line.id, payload);
      return bankingService.recordMoney({
        ...payload, accountId: form.accountId, direction, amount: isTransfer ? leaves : amount, date: dayjs(form.date).format('YYYY-MM-DD'), reference: form.reference,
      });
    },
    onSuccess: () => {
      showSuccess(line ? 'Added to your books and matched' : 'Saved');
      refreshBanking(queryClient);
      onClose();
    },
    onError: (error) => showError(error, errorText(error, 'Could not save this')),
  });

  const accountSelect = (id, label, value, onValueChange, options) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || undefined} onValueChange={onValueChange}>
        <SelectTrigger id={id}><SelectValue placeholder="Choose an account" /></SelectTrigger>
        <SelectContent>{options.map((account) => <SelectItem key={account.id} value={account.id}>{account.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
  const title = line
    ? `Add ${formatAmount(Math.abs(line.amount))} ${line.amount > 0 ? 'in' : 'out'}`
    : { transfer: 'Transfer money', in: 'Record money in', out: 'Record money out' }[form.mode];

  return (
    <MobileFormDialog
      open={!!target}
      onOpenChange={(open) => { if (!open) onClose(); }}
      isDirty={isDirty}
      title={title || 'Record money'}
      description={line ? `${dayjs(line.date).format('D MMM YYYY')} · ${line.description || 'No description'}` : 'This updates your books. It does not send any money.'}
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="record-money-form" disabled={save.isPending || !ready}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </>
      )}
    >
      {target && (
        <form id="record-money-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (ready) save.mutate(); }}>
          {line && (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="What kind of money is this">
              <Button type="button" variant={isTransfer ? 'outline' : 'default'} aria-pressed={!isTransfer} onClick={() => change({ mode: direction })}>{direction === 'in' ? 'Money in' : 'A cost or payment'}</Button>
              <Button type="button" variant={isTransfer ? 'default' : 'outline'} aria-pressed={isTransfer} onClick={() => change({ mode: 'transfer' })}>{direction === 'in' ? 'From my other account' : 'To my other account'}</Button>
            </div>
          )}
          {isTransfer && !line && (
            <div className="grid gap-4 sm:grid-cols-2">
              {accountSelect('money-from', 'From', form.accountId, (accountId) => change({ accountId, ...(accountId === form.otherId ? { otherId: '' } : {}) }), accounts.filter((account) => account.isActive))}
              {accountSelect('money-to', 'To', form.otherId, (otherId) => change({ otherId }), others)}
            </div>
          )}
          {isTransfer && line && accountSelect('money-other', direction === 'in' ? 'Where did it come from?' : 'Where did it go?', form.otherId, (otherId) => change({ otherId }), others)}
          {!isTransfer && !line && accountSelect('money-account', direction === 'in' ? 'Into' : 'From', form.accountId, (accountId) => change({ accountId }), accounts.filter((account) => account.isActive))}
          {!isTransfer && (
            <div className="space-y-2">
              <Label htmlFor="money-purpose">What was it for?</Label>
              <Select value={form.purpose || undefined} onValueChange={(purpose) => change({ purpose })}>
                <SelectTrigger id="money-purpose"><SelectValue placeholder={direction === 'in' ? 'Other income, owner’s money, a loan…' : 'Bank charges, rent, a loan…'} /></SelectTrigger>
                <SelectContent>
                  {direction === 'out' && (
                    <SelectGroup>
                      <SelectLabel>Expenses</SelectLabel>
                      {expenseCategories.map((name) => <SelectItem key={name} value={`expense:${name}`}>{name}</SelectItem>)}
                    </SelectGroup>
                  )}
                  {GROUPS.filter((group) => direction === 'in' || !group.inOnly).map((group) => {
                    const options = (accountQuery.data?.data || []).filter((account) => group.types.includes(account.type));
                    return options.length > 0 && (
                      <SelectGroup key={group.label}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {options.map((account) => <SelectItem key={account.id} value={`account:${account.id}`}>{account.name}</SelectItem>)}
                      </SelectGroup>
                    );
                  })}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {direction === 'in'
                  ? 'If a customer paid you, record it on their invoice or sale instead, then match it.'
                  : 'If you paid a supplier’s bill, record it in the Bills tab instead, then match it. Costs also show on your Expenses page.'}
              </p>
            </div>
          )}
          {!line && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="money-amount">{isTransfer ? 'Amount that arrives' : 'Amount'}</Label>
                <Input id="money-amount" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={form.amount || ''} onChange={(event) => change({ amount: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Date</Label>
                <DatePicker date={form.date} onDateChange={(date) => change({ date })} />
              </div>
            </div>
          )}
          {isTransfer && (
            <div className="space-y-2">
              <Label htmlFor="money-fee">Fee taken</Label>
              <Input id="money-fee" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" className="sm:max-w-[50%]" value={form.fee || ''} onChange={(event) => change({ fee: event.target.value })} />
              {fee > 0 && arrives > 0 && fromId && toId && (
                <p className="text-xs text-muted-foreground">
                  {formatAmount(leaves)} leaves {nameOf(fromId)}, {formatAmount(arrives)} reaches {nameOf(toId)}, and {formatAmount(fee)} is recorded as bank charges.
                </p>
              )}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="money-description">Details</Label>
            <Input id="money-description" value={form.description || ''} maxLength={500} placeholder="Optional" onChange={(event) => change({ description: event.target.value })} />
          </div>
          {isFuture && <p className="text-sm text-destructive">The date is in the future.</p>}
        </form>
      )}
    </MobileFormDialog>
  );
};

export default RecordMoneyDialog;
