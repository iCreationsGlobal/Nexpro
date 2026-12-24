import { Fragment, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import UnsavedChangesDialog from '../UnsavedChangesDialog';
import accountingService from '../../services/accountingService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';
import { errorText } from './bankingUi';
import { toAmount } from './supplierBillUi';
import { GROUPS, MONTHS, sum } from './budgetUi';

const show = (amount) => (amount ? String(amount) : '');
const isSame = (amounts) => amounts.every((amount) => toAmount(amount) === toAmount(amounts[0]));
const isBad = (value) => value !== '' && !(Number(value) >= 0 && Number(value) <= 99999999.99);

/** Enter what each account should earn or cost: one amount for every month, or each month on its own. */
const BudgetForm = ({ data, onClose }) => {
  const { formatAmount } = useCurrency();
  const planned = data.accounts.filter((account) => account.canPlan);
  const queryClient = useQueryClient();
  // Kept from when it opened, so figures refreshing behind it do not count as changes.
  const [saved] = useState(() => Object.fromEntries(planned.map((account) => [account.id, account.budget.map(show)])));
  const [amounts, setAmounts] = useState(saved);
  const [open, setOpen] = useState({});
  const [percent, setPercent] = useState('');

  const changed = planned.filter((account) => amounts[account.id].some((value, i) => toAmount(value) !== toAmount(saved[account.id][i])));
  const hasBad = Object.values(amounts).some((values) => values.some(isBad));
  const hasLastYear = planned.some((account) => account.lastYear.some((amount) => amount > 0));
  const isPercentBad = percent !== '' && !(Number(percent) >= -100 && Number(percent) <= 1000);
  const guard = useUnsavedChangesGuard({ isDirty: changed.length > 0, onClose });

  const setMonth = (id, month, value) => setAmounts((current) => ({ ...current, [id]: current[id].map((old, i) => (i === month ? value : old)) }));
  const fillLastYear = () => setAmounts((current) => ({
    ...current,
    // Accounts with nothing last year keep what is typed in.
    ...Object.fromEntries(planned.filter((account) => account.lastYear.some((amount) => amount > 0)).map((account) => [
      account.id, account.lastYear.map((amount) => show(toAmount(Math.max(0, amount) * (1 + Number(percent || 0) / 100)))),
    ])),
  }));

  const save = useMutation({
    mutationFn: () => accountingService.saveBudget({ year: data.year, lines: changed.map((account) => ({ accountId: account.id, amounts: amounts[account.id].map(toAmount) })) }),
    onSuccess: () => {
      showSuccess(`Budget for ${data.year} saved`);
      queryClient.invalidateQueries({ queryKey: ['budget'] });
      queryClient.invalidateQueries({ queryKey: ['auditTrail'] });
      onClose();
    },
    onError: (error) => showError(error, errorText(error, 'Could not save the budget')),
  });

  const totalOf = (key) => planned.filter((account) => account.group === key).reduce((total, account) => total + sum(amounts[account.id]), 0);
  const profit = toAmount(totalOf('income') - totalOf('cogs') - totalOf('expense'));

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (changed.length && !hasBad && !save.isPending) save.mutate(); }}>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Budget for {data.year}</CardTitle>
          <p className="text-sm text-muted-foreground">Enter the amount for one month and it fills the whole year. Open an account to change single months.</p>
        </CardHeader>
        <CardContent className="space-y-6">
          {hasLastYear && (
            <div className="space-y-2 rounded-lg border border-border p-4">
              <Label htmlFor="budget-percent">Start from what happened in {data.year - 1}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="budget-percent" type="number" inputMode="decimal" step="any" placeholder="0" className="w-24" value={percent} onChange={(event) => setPercent(event.target.value)} />
                <span className="text-sm text-muted-foreground">% more (or less, with a minus)</span>
                <Button type="button" variant="outline" size="sm" disabled={isPercentBad} onClick={fillLastYear}>Fill in</Button>
              </div>
            </div>
          )}
          {GROUPS.map((group) => {
            const accounts = planned.filter((account) => account.group === group.key);
            return accounts.length > 0 && (
              <section key={group.key} className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">{group.label}</h3>
                <ul className="divide-y">
                  {accounts.map((account) => {
                    const values = amounts[account.id];
                    const isOpen = !!open[account.id];
                    const same = isSame(values);
                    const Chevron = isOpen ? ChevronDown : ChevronRight;
                    return (
                      <Fragment key={account.id}>
                        <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[1fr_9rem_9rem]">
                          <button
                            type="button" aria-expanded={isOpen} aria-label={`${account.name}, month by month`}
                            className="flex min-w-0 items-center gap-1 rounded text-left text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => setOpen((current) => ({ ...current, [account.id]: !isOpen }))}
                          >
                            <Chevron className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="break-words">{account.name}</span>
                          </button>
                          <Input
                            type="number" inputMode="decimal" min="0" step="0.01" className="w-32 text-right sm:w-full" aria-label={`${account.name} each month`}
                            placeholder={same ? '0.00' : 'Varies'} value={same ? values[0] : ''}
                            onChange={(event) => setAmounts((current) => ({ ...current, [account.id]: Array(12).fill(event.target.value) }))}
                          />
                          <span className="col-span-2 text-right text-xs tabular-nums text-muted-foreground sm:col-span-1 sm:text-sm">{formatAmount(sum(values))} a year</span>
                        </li>
                        {isOpen && (
                          <li className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-4 lg:grid-cols-6">
                            {MONTHS.map(({ index, short, name }) => (
                              <div key={short} className="space-y-1">
                                <Label htmlFor={`budget-${account.id}-${index}`} className="text-xs text-muted-foreground">{short}</Label>
                                <Input
                                  id={`budget-${account.id}-${index}`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" aria-label={`${account.name} in ${name}`}
                                  value={values[index]} onChange={(event) => setMonth(account.id, index, event.target.value)}
                                />
                              </div>
                            ))}
                          </li>
                        )}
                      </Fragment>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          <p className="text-xs text-muted-foreground">Missing a kind of cost? Add it in the Accounts tab, then come back.</p>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 basis-60 text-sm text-foreground">Planned {profit < 0 ? 'loss' : 'profit'} for the year: <strong className="tabular-nums">{formatAmount(Math.abs(profit))}</strong></p>
        {hasBad && <p className="w-full text-sm text-destructive">Some amounts are not valid. Use numbers, zero or more.</p>}
        <Button type="button" variant="outline" onClick={guard.requestClose}>Cancel</Button>
        <Button type="submit" disabled={!changed.length || hasBad || save.isPending}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save budget</Button>
      </div>
      <UnsavedChangesDialog {...guard.dialogProps} />
    </form>
  );
};

export default BudgetForm;
