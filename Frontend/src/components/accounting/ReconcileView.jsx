import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ArrowLeft, CheckCircle2, Loader2, Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import MobileFormDialog from '../MobileFormDialog';
import { toAmount } from './supplierBillUi';
import { errorText, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { printReport } from '../../utils/ledgerReportExport';
import { showError, showSuccess } from '../../utils/toast';

const DAY = 'YYYY-MM-DD';
const show = (value) => dayjs(value).format('D MMM YYYY');

/** The statement's date and closing balance, to start with or to correct. */
export const StatementDetailsDialog = ({ open, onOpenChange, account, reconciliation = null, onStarted }) => {
  const queryClient = useQueryClient();
  const isFirst = !reconciliation && !account?.lastReconciled;
  const [date, setDate] = useState(null);
  const [closing, setClosing] = useState('');
  const [startFrom, setStartFrom] = useState(null);

  useEffect(() => {
    if (!open) return;
    const known = reconciliation ? { date: reconciliation.statementDate, balance: reconciliation.closing } : account?.statement;
    setDate(known ? dayjs(known.date).toDate() : dayjs().subtract(1, 'month').endOf('month').toDate());
    setClosing(known ? String(known.balance) : '');
    setStartFrom(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
  }, [open]);

  const save = useMutation({
    mutationFn: () => {
      const payload = { statementDate: dayjs(date).format(DAY), closingBalance: Number(closing) };
      if (reconciliation) return bankingService.updateReconciliation(reconciliation.id, payload);
      return bankingService.startReconciliation(account.id, { ...payload, startFrom: startFrom ? dayjs(startFrom).format(DAY) : undefined });
    },
    onSuccess: ({ data }) => {
      refreshBanking(queryClient);
      onOpenChange(false);
      onStarted?.(data.id);
    },
    onError: (error) => showError(error, errorText(error, 'Could not save this')),
  });

  return (
    <MobileFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={reconciliation ? 'Change the statement details' : `Reconcile ${account?.name || ''}`}
      description="Copy these from your statement."
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="statement-details-form" disabled={save.isPending || !date || closing === '' || !Number.isFinite(Number(closing))}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{reconciliation ? 'Save' : 'Start'}
          </Button>
        </>
      )}
    >
      <form id="statement-details-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Last date on the statement</Label>
            <DatePicker date={date} onDateChange={setDate} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="statement-closing">Closing balance</Label>
            <Input id="statement-closing" type="number" inputMode="decimal" step="0.01" placeholder="0.00" value={closing} onChange={(event) => setClosing(event.target.value)} />
          </div>
        </div>
        {isFirst && (
          <div className="space-y-2">
            <Label>First date to check (optional)</Label>
            <DatePicker date={startFrom} onDateChange={setStartFrom} />
            <p className="text-xs text-muted-foreground">
              This is the first time you are reconciling this account. Choose the first date on the statement to treat everything before it as already checked. Leave it empty to check every entry.
            </p>
          </div>
        )}
      </form>
    </MobileFormDialog>
  );
};

/** Tick off what is on the statement until the difference is zero. Also shows finished reconciliations. */
const ReconcileView = ({ reconciliationId, account, onBack, onRecord }) => {
  const { activeTenant } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const printRef = useRef(null);
  const [editing, setEditing] = useState(false);
  const queryKey = ['banking', 'reconciliation', reconciliationId];
  const query = useQuery({ queryKey, queryFn: () => bankingService.getReconciliation(reconciliationId), staleTime: 0 });
  const data = query.data?.data;

  const tick = useMutation({
    mutationFn: ({ lineIds, isCleared }) => bankingService.setCleared(reconciliationId, lineIds, isCleared),
    onMutate: async ({ lineIds, isCleared }) => {
      await queryClient.cancelQueries({ queryKey });
      const ids = new Set(lineIds);
      queryClient.setQueryData(queryKey, (current) => current && ({
        ...current, data: { ...current.data, lines: current.data.lines.map((line) => (ids.has(line.id) ? { ...line, isCleared } : line)) },
      }));
    },
    onError: (error) => {
      showError(error, errorText(error, 'Could not save that. Try again.'));
      queryClient.invalidateQueries({ queryKey });
    },
  });
  const finish = useMutation({
    mutationFn: () => bankingService.finishReconciliation(reconciliationId),
    onSuccess: () => { showSuccess(`${data.account.name} is reconciled to ${show(data.statementDate)}`); refreshBanking(queryClient); },
    onError: (error) => { showError(error, errorText(error, 'Could not finish')); queryClient.invalidateQueries({ queryKey }); },
  });
  const undo = useMutation({
    mutationFn: () => bankingService.undoReconciliation(reconciliationId),
    onSuccess: ({ data: result }) => { refreshBanking(queryClient); if (result.removed) onBack(); },
    onError: (error) => showError(error, errorText(error, 'Could not undo this')),
  });

  const back = <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-2 h-4 w-4" />{account?.name || 'Back'}</Button>;
  if (query.isLoading) return <div className="space-y-4">{back}<p className="text-sm text-muted-foreground">Loading…</p></div>;
  if (!data) {
    return (
      <div className="space-y-4">{back}
        <p className="text-sm text-destructive">{errorText(query.error, 'Could not load this reconciliation.')}</p>
        <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
      </div>
    );
  }

  const isOpen = data.status === 'open';
  const cleared = data.lines.filter((line) => line.isCleared);
  const sum = (sign) => toAmount(cleared.filter((line) => line.amount * sign > 0).reduce((total, line) => total + Math.abs(line.amount), 0));
  const difference = toAmount(data.closing - data.opening - sum(1) + sum(-1));
  const allTicked = data.lines.length > 0 && cleared.length === data.lines.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {back}
        <span className="flex-1" />
        {isOpen && <Button variant="outline" size="sm" onClick={() => onRecord({ accountId: data.account.id, mode: 'out' })}><Plus className="mr-2 h-4 w-4" />Add a missing entry</Button>}
        {isOpen && <Button variant="outline" size="sm" onClick={() => setEditing(true)}>Change balance or date</Button>}
        {!isOpen && (
          <Button variant="outline" size="sm" onClick={() => { if (!printReport(printRef.current, { title: `Reconciliation: ${data.account.name}`, businessName: activeTenant?.name })) showError(null, 'Allow pop-ups for this site to print'); }}>
            <Printer className="mr-2 h-4 w-4" />Print or PDF
          </Button>
        )}
      </div>

      <div ref={printRef} className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{data.account.name}</h2>
          <p className="text-sm text-muted-foreground">
            {isOpen ? `Statement to ${show(data.statementDate)}. Tick each entry you can see on it.` : `Reconciled to ${show(data.statementDate)}${data.finishedBy ? ` by ${data.finishedBy}` : ''} on ${show(data.finishedAt)}`}
          </p>
        </div>

        <Card className={isOpen ? 'sticky top-2 z-10' : ''}>
          <CardContent className="p-4">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              {[
                ['Starting balance', data.opening], ['Money in', sum(1)], ['Money out', -sum(-1)], ['Statement balance', data.closing], ['Difference', difference],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={`font-semibold tabular-nums ${label === 'Difference' ? (difference === 0 ? 'text-green-700 dark:text-green-500' : 'text-destructive') : 'text-foreground'}`}>{value < 0 ? `(${formatAmount(-value)})` : formatAmount(value)}</dd>
                </div>
              ))}
            </dl>
            {isOpen && (
              <div className="mt-3 flex flex-wrap items-center gap-3 border-t pt-3">
                <p className="flex-1 text-sm text-muted-foreground" aria-live="polite">
                  {difference === 0 ? 'Your books agree with the statement.' : 'When the difference is zero, you can finish.'}
                </p>
                <Button size="sm" disabled={difference !== 0 || tick.isPending || finish.isPending} onClick={() => finish.mutate()}>
                  {finish.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}Finish
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {data.hasMore && <p className="text-sm text-destructive">This account has too many entries to show together, so the difference may be wrong. Cancel, then start again with a first date to check.</p>}
        <Card>
          <CardContent className="p-2 sm:p-4">
            {data.lines.length === 0 ? <p className="p-4 text-center text-sm text-muted-foreground">There are no entries in your books up to this date.</p> : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {isOpen && (
                      <TableHead className="w-10" data-no-print>
                        <Checkbox aria-label="Tick all" checked={allTicked} onCheckedChange={(checked) => tick.mutate({ lineIds: data.lines.filter((line) => line.isCleared !== !!checked).map((line) => line.id), isCleared: !!checked })} />
                      </TableHead>
                    )}
                    <TableHead>Entry</TableHead>
                    <TableHead className="text-right">In</TableHead>
                    <TableHead className="text-right">Out</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((line) => (
                    <TableRow key={line.id}>
                      {isOpen && (
                        <TableCell data-no-print>
                          <Checkbox
                            aria-label={`${line.description || line.reference || 'Entry'}, ${formatAmount(Math.abs(line.amount))}`}
                            checked={line.isCleared} onCheckedChange={(checked) => tick.mutate({ lineIds: [line.id], isCleared: !!checked })}
                          />
                        </TableCell>
                      )}
                      <TableCell>
                        <span className="block text-foreground">{line.description || line.reference || 'Journal entry'}</span>
                        <span className="block text-xs text-muted-foreground">{[show(line.date), line.reference, line.isMatched && 'matched to the statement'].filter(Boolean).join(' · ')}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{line.amount > 0 ? formatAmount(line.amount) : ''}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{line.amount < 0 ? formatAmount(-line.amount) : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      {data.canUndo && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" disabled={undo.isPending} onClick={() => undo.mutate()}>{isOpen ? 'Cancel this reconciliation' : 'Reopen to make changes'}</Button>
          <p className="text-xs text-muted-foreground">{isOpen ? 'Your ticks are saved as you go, so you can also leave and come back.' : 'Your books stay the same.'}</p>
        </div>
      )}
      <StatementDetailsDialog open={editing} onOpenChange={setEditing} account={account} reconciliation={data} />
    </div>
  );
};

export default ReconcileView;
