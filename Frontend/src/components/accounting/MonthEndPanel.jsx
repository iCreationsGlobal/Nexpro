import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { AlertTriangle, CheckCircle2, Loader2, Lock } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const ALL_MONTHS = 'all';
const monthName = (month) => dayjs(`${month}-01`).format('MMMM YYYY');
const longDate = (date) => dayjs(date).format('D MMMM YYYY');
const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;
const errorText = (error, fallback) => error?.response?.data?.message || fallback;

/** How each check reads, and where to settle it. */
const CHECKS = {
  unposted: { ok: 'Everything is in the books', todo: (n) => `${count(n, 'item')} not in the books yet`, help: 'Closing adds them first.', tab: 'check' },
  statementLines: { ok: 'No bank lines waiting', todo: (n) => `${count(n, 'bank statement line')} to review`, tab: 'banking' },
  unreconciled: { ok: 'Bank accounts are reconciled', todo: (n) => `${count(n, 'account')} not reconciled to the end of the month`, tab: 'banking' },
  belowZero: { ok: 'No account is below zero', todo: (n) => `${count(n, 'money account')} below zero`, help: 'Money received may be missing, or in another account.', tab: 'banking' },
  drafts: { ok: 'No draft journal entries', todo: (n) => `${count(n, 'draft journal entry', 'draft journal entries')} not posted`, tab: 'journal' },
  expenses: { ok: 'No expenses waiting for approval', todo: (n) => `${count(n, 'expense')} waiting for approval`, to: '/expenses' },
  payroll: { ok: 'No payroll waiting to be posted', todo: (n) => `${count(n, 'payroll run')} not posted`, to: '/payroll' },
  recurring: { ok: 'Recurring entries are up to date', todo: (n) => `${count(n, 'recurring entry', 'recurring entries')} due`, tab: 'recurring' },
};

const CheckItem = ({ check, onOpen }) => {
  const text = CHECKS[check.key];
  if (!text) return null;
  const isOk = check.count === 0;
  const Icon = isOk ? CheckCircle2 : AlertTriangle;
  const more = check.key === 'statementLines' ? 0 : check.count - check.names.length;
  const details = [
    check.names.length > 0 && `${check.names.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`,
    text.help,
  ].filter(Boolean).join(' ');
  return (
    <li className="flex items-start gap-3 py-3">
      <Icon className={`h-5 w-5 shrink-0 ${isOk ? 'text-green-600' : 'text-orange-600'}`} aria-label={isOk ? 'OK' : 'Needs attention'} />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{isOk ? text.ok : text.todo(check.count)}</p>
        {!isOk && details && <p className="break-words text-sm text-muted-foreground">{details}</p>}
      </div>
      {!isOk && <Button variant="outline" size="sm" aria-label={`Open: ${text.todo(check.count)}`} onClick={() => onOpen(text)}>Open</Button>}
    </li>
  );
};

/** Closing a month, so its figures no longer change, and reopening it. */
const MonthEndPanel = ({ onOpenTab }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeTenantId, isAdmin } = useAuth();
  const { formatAmount } = useCurrency();
  const [chosen, setChosen] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [reopenFrom, setReopenFrom] = useState('');
  const [reason, setReason] = useState('');

  const query = useQuery({
    queryKey: ['monthClosing', activeTenantId, chosen],
    queryFn: () => accountingService.getMonthClosing(chosen),
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === activeTenantId ? previous : undefined),
    staleTime: 0,
  });
  const data = query.data?.data;

  const finish = (message) => {
    showSuccess(message);
    setDialog(null);
    setChosen(null);
    setReason('');
    queryClient.invalidateQueries();
  };
  const close = useMutation({
    mutationFn: (month) => accountingService.closeMonth(month),
    onSuccess: (response, month) => {
      finish(`${monthName(month)} is closed`);
      const notPosted = response?.data?.notPosted || 0;
      if (notPosted) showError(null, `${count(notPosted, 'item')} could not be added to the books. See Books Check.`);
    },
    onError: (error) => showError(error, errorText(error, 'Could not close the month')),
  });
  const reopen = useMutation({
    mutationFn: () => accountingService.reopenMonth({ month: reopenFrom === ALL_MONTHS ? null : reopenFrom, reason: reason.trim() }),
    onSuccess: () => finish(reopenFrom === ALL_MONTHS ? 'All months are open' : `${monthName(reopenFrom)} is open`),
    onError: (error) => showError(error, errorText(error, 'Could not reopen the month')),
  });

  if (query.isLoading) return <p className="p-4 text-sm text-muted-foreground">Checking the month…</p>;
  if (query.isError || !data) {
    return (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <p className="text-sm text-destructive">{errorText(query.error, 'Could not load month end.')}</p>
        <Button variant="outline" size="sm" onClick={() => { setChosen(null); query.refetch(); }}>Try again</Button>
      </div>
    );
  }

  const { closedThrough, month, checks, figures, late, history, canClose, canReopen } = data;
  const todo = checks.filter((check) => check.count > 0).length;
  const isBusy = query.isPlaceholderData || close.isPending;
  const openCheck = ({ tab, to }) => (tab ? onOpenTab(tab) : navigate(to));

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <Lock className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-medium text-foreground">
              {closedThrough ? `Books are closed up to ${longDate(closedThrough)}` : 'No month is closed yet'}
            </p>
            <p className="text-sm text-muted-foreground">
              Figures in a closed month stay as they are. Sales, expenses, bills and payments that come in late count on the first open day.
            </p>
          </div>
          {closedThrough && isAdmin && (
            <Button variant="outline" onClick={() => { setReopenFrom(canReopen[0] || ALL_MONTHS); setDialog('reopen'); }}>Reopen</Button>
          )}
        </CardContent>
      </Card>

      {month ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 space-y-1">
                <CardTitle className="text-base">Close {monthName(month)}</CardTitle>
                <p className="text-sm text-muted-foreground">Settle what you can first. You can still close with items left.</p>
              </div>
              {canClose.length > 1 && (
                <div className="w-full space-y-1 sm:w-52">
                  <Label htmlFor="month-to-close">Month</Label>
                  <Select value={month} onValueChange={setChosen} disabled={isBusy}>
                    <SelectTrigger id="month-to-close"><SelectValue /></SelectTrigger>
                    <SelectContent>{canClose.map((item) => <SelectItem key={item} value={item}>{monthName(item)}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-3">
              {[['Income', figures.income], ['Costs', figures.costs], [figures.profit < 0 ? 'Loss' : 'Profit', Math.abs(figures.profit)]].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">{formatAmount(value)}</dd>
                </div>
              ))}
            </dl>
            <ul className="divide-y">{checks.map((check) => <CheckItem key={check.key} check={check} onOpen={openCheck} />)}</ul>
            <Button disabled={isBusy} onClick={() => setDialog('close')}>Close {monthName(month)}</Button>
          </CardContent>
        </Card>
      ) : (
        <p className="px-1 text-sm text-muted-foreground">Every month that has ended is closed. You can close {dayjs().format('MMMM')} once it ends.</p>
      )}

      {late.count > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Came in after closing</CardTitle>
            <p className="text-sm text-muted-foreground">These belong to a closed month, so they count in the open one.</p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {late.rows.map((row) => (
                <li key={row.id} className="flex items-start justify-between gap-4 py-2 text-sm">
                  <span className="min-w-0 break-words text-foreground">
                    {row.description || row.reference || 'Journal entry'}
                    <span className="block text-xs text-muted-foreground">
                      Dated {dayjs(row.documentDate).format('D MMM YYYY')} · counts on {dayjs(row.date).format('D MMM YYYY')}
                    </span>
                  </span>
                  <span className="whitespace-nowrap tabular-nums text-foreground">{formatAmount(row.amount)}</span>
                </li>
              ))}
            </ul>
            {late.count > late.rows.length && <p className="pt-2 text-sm text-muted-foreground">Showing the latest {late.rows.length} of {late.count}.</p>}
          </CardContent>
        </Card>
      )}

      {history.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y">
              {history.map((event) => (
                <li key={event.at} className="py-2 text-sm text-foreground">
                  {event.month ? monthName(event.month) : 'All months'} {event.action === 'closed' ? 'closed' : 'reopened'}{event.name ? ` by ${event.name}` : ''}
                  <span className="block break-words text-xs text-muted-foreground">
                    {dayjs(event.at).format('D MMM YYYY, h:mm A')}{event.reason ? ` · ${event.reason}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <AlertDialog open={dialog === 'close' && !!month} onOpenChange={(open) => { if (!open && !close.isPending) setDialog(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close {month && monthName(month)}?</AlertDialogTitle>
            <AlertDialogDescription>
              {todo > 0 && `${count(todo, 'check')} still ${todo === 1 ? 'needs' : 'need'} attention. `}
              Its figures, and those of every month before it, will stop changing. An admin can reopen it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={close.isPending}>Cancel</AlertDialogCancel>
            <Button disabled={close.isPending} onClick={() => close.mutate(month)}>
              {close.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {todo > 0 ? 'Close anyway' : 'Close month'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog === 'reopen'} onOpenChange={(open) => { if (!open && !reopen.isPending) setDialog(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reopen a month</AlertDialogTitle>
            <AlertDialogDescription>
              The month you choose and every month after it will open. Entries that came in late stay where they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="reopen-from">Reopen from</Label>
              <Select value={reopenFrom} onValueChange={setReopenFrom}>
                <SelectTrigger id="reopen-from"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {canReopen.map((item) => <SelectItem key={item} value={item}>{monthName(item)}</SelectItem>)}
                  <SelectItem value={ALL_MONTHS}>All months</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reopen-reason">Reason</Label>
              <Textarea id="reopen-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reopen.isPending}>Cancel</AlertDialogCancel>
            <Button disabled={reopen.isPending || !reason.trim() || !reopenFrom} onClick={() => reopen.mutate()}>
              {reopen.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Reopen
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default MonthEndPanel;
