import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import MobileFormDialog from '../MobileFormDialog';
import accountingService from '../../services/accountingService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const SECTIONS = [
  { type: 'asset', title: 'What the business has' },
  { type: 'liability', title: 'What the business owes' },
  { type: 'equity', title: "Owner's money in the business" },
];

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** Enter what the business had and owed on the day it started keeping books here. */
const OpeningBalancesDialog = ({ open, onOpenChange }) => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(new Date());
  const [amounts, setAmounts] = useState({});
  const [isDirty, setIsDirty] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['openingBalances'],
    queryFn: accountingService.getOpeningBalances,
    enabled: open,
  });
  const saved = data?.data;

  useEffect(() => {
    if (!open || !saved) return;
    setDate(saved.date ? dayjs(saved.date).toDate() : new Date());
    setAmounts(Object.fromEntries(saved.accounts.map((a) => [a.id, a.amount ? String(a.amount) : ''])));
    setIsDirty(false);
  }, [open, saved]);

  const totals = useMemo(() => {
    const sum = { asset: 0, liability: 0, equity: 0 };
    (saved?.accounts || []).forEach((a) => { sum[a.type] += toNumber(amounts[a.id]); });
    return sum;
  }, [saved, amounts]);

  const save = useMutation({
    mutationFn: () =>
      accountingService.saveOpeningBalances({
        date: dayjs(date).format('YYYY-MM-DD'),
        balances: Object.entries(amounts)
          .filter(([, amount]) => toNumber(amount) !== 0)
          .map(([accountId, amount]) => ({ accountId, amount: toNumber(amount) })),
      }),
    onSuccess: () => {
      showSuccess('Opening balances saved');
      ['openingBalances', 'booksCheck', 'journalEntries', 'trialBalance', 'accounts'].forEach((key) =>
        queryClient.invalidateQueries({ queryKey: [key] })
      );
      onOpenChange(false);
    },
    onError: (error) => showError(error, error?.response?.data?.message || 'Could not save the opening balances'),
  });

  return (
    <MobileFormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      title="Opening balances"
      description="Enter what the business had and owed on the day you started. Leave out anything already recorded in the app, such as sales made here."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="opening-balances-form" disabled={save.isPending || !saved || !date}>
            {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save
          </Button>
        </>
      )}
    >
      {isLoading && <p className="text-sm text-muted-foreground">Loading accounts…</p>}
      {isError && <p className="text-sm text-destructive">Could not load your accounts. Close this and try again.</p>}
      {saved && (
        <form
          id="opening-balances-form"
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-2">
            <Label>Balances as at</Label>
            <DatePicker date={date} onDateChange={(value) => { setDate(value); setIsDirty(true); }} />
          </div>
          {SECTIONS.map(({ type, title }) => {
            const accounts = saved.accounts.filter((a) => a.type === type);
            if (!accounts.length) return null;
            return (
              <fieldset key={type} className="space-y-2">
                <legend className="font-medium text-foreground mb-2">{title}</legend>
                {accounts.map((account) => (
                  <div key={account.id} className="flex items-center gap-3">
                    <Label htmlFor={`opening-${account.id}`} className="flex-1 font-normal">{account.name}</Label>
                    <Input
                      id={`opening-${account.id}`}
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      placeholder="0.00"
                      className="w-36 text-right"
                      value={amounts[account.id] ?? ''}
                      onChange={(event) => {
                        setAmounts((current) => ({ ...current, [account.id]: event.target.value }));
                        setIsDirty(true);
                      }}
                    />
                  </div>
                ))}
              </fieldset>
            );
          })}
          <p className="border-t pt-4 text-sm text-muted-foreground">
            The difference, {formatAmount(totals.asset - totals.liability - totals.equity)}, goes to Opening Balance Equity.
          </p>
        </form>
      )}
    </MobileFormDialog>
  );
};

export default OpeningBalancesDialog;
