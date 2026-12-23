import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ArrowLeft, Check, Loader2, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ImportStatementDialog from './ImportStatementDialog';
import MatchLineDialog from './MatchLineDialog';
import { StatementDetailsDialog } from './ReconcileView';
import TransactionsSheet from './TransactionsSheet';
import { errorText, kindLabel, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const PAGE_SIZE = 50;
const VIEWS = [
  { key: 'review', label: 'To review', empty: 'Nothing to review.' },
  { key: 'done', label: 'Done', empty: 'Nothing has been matched yet.' },
  { key: 'excluded', label: 'Ignored', empty: 'Nothing is ignored.' },
];
const show = (value) => dayjs(value).format('D MMM YYYY');

/** One account: its statement lines to work through, and its reconciliations. */
const BankAccountView = ({ account, onBack, onEdit, onRecord, onReconcile }) => {
  const { activeTenant } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [view, setView] = useState('review');
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [matching, setMatching] = useState(null);
  const [starting, setStarting] = useState(false);
  const [drill, setDrill] = useState(null);

  const linesQuery = useQuery({
    queryKey: ['banking', 'lines', account.id, view, page],
    queryFn: () => bankingService.getStatementLines(account.id, { status: view, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const historyQuery = useQuery({ queryKey: ['banking', 'reconciliations', account.id], queryFn: () => bankingService.getReconciliations(account.id), staleTime: 0 });
  const data = linesQuery.data?.data;
  // While the next view loads, the old one's rows would show the wrong buttons.
  const rows = linesQuery.isPlaceholderData ? [] : data?.rows || [];
  const pages = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;
  const history = historyQuery.data?.data || [];
  const sure = view === 'review' ? rows.filter((row) => row.suggestion?.isSure) : [];
  const latest = data?.latestImport;
  const money = (value) => `${formatAmount(Math.abs(value))} ${value < 0 ? 'out' : 'in'}`;

  const act = useMutation({
    mutationFn: ({ run }) => run(),
    onSuccess: (response, { message }) => { showSuccess(typeof message === 'function' ? message(response.data) : message); refreshBanking(queryClient); },
    onError: (error) => { showError(error, errorText(error, 'Could not do that. Try again.')); queryClient.invalidateQueries({ queryKey: ['banking'] }); },
  });
  const accept = (lines) => act.mutate({
    run: () => bankingService.match(lines.map((line) => ({ lineId: line.id, bookLineIds: [line.suggestion.id] }))),
    message: lines.length === 1 ? 'Matched' : `${lines.length} lines matched`,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-2 h-4 w-4" />All accounts</Button>
        <span className="flex-1" />
        {!account.isBuiltIn && <Button variant="outline" size="sm" onClick={onEdit}>Edit</Button>}
        <Button variant="outline" size="sm" onClick={() => setDrill({ label: account.name, params: { accountId: account.id, endDate: dayjs().format('YYYY-MM-DD') } })}>See all entries</Button>
        {account.openReconciliationId
          ? <Button size="sm" onClick={() => onReconcile(account.openReconciliationId)}>Continue reconciling</Button>
          : <Button size="sm" onClick={() => setStarting(true)}>Reconcile</Button>}
      </div>

      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{account.name}</h2>
          <p className="text-sm text-muted-foreground">{kindLabel(account.kind)}{account.accountNumber && ` · ${account.accountNumber}`}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">In your books</p>
          <p className="font-semibold tabular-nums text-foreground">{account.balance < 0 ? `(${formatAmount(-account.balance)})` : formatAmount(account.balance)}</p>
        </div>
        {account.statement && (
          <div>
            <p className="text-xs text-muted-foreground">On the statement, {show(account.statement.date)}</p>
            <p className="font-semibold tabular-nums text-foreground">{formatAmount(account.statement.balance)}</p>
          </div>
        )}
      </div>
      {account.lastReconciled?.isChanged && (
        <Alert variant="destructive">
          <AlertDescription>Something that was already reconciled has since been removed from your books. Reopen the last reconciliation to see what is missing.</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Statement</CardTitle>
            <Button variant={latest ? 'outline' : 'default'} size="sm" onClick={() => setImporting(true)}><Upload className="mr-2 h-4 w-4" />Import a statement</Button>
          </div>
          {latest && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Which statement lines to show">
              {VIEWS.map((item) => (
                <Button key={item.key} size="sm" variant={item.key === view ? 'default' : 'outline'} aria-pressed={item.key === view} onClick={() => { setView(item.key); setPage(1); }}>
                  {item.label}{item.key === 'review' && account.toReview > 0 && ` (${account.toReview})`}
                </Button>
              ))}
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {linesQuery.isError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">Could not load the statement.</p>
              <Button variant="outline" size="sm" onClick={() => linesQuery.refetch()}>Try again</Button>
            </div>
          )}
          {(linesQuery.isLoading || linesQuery.isPlaceholderData) && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>}
          {data && !latest && (
            <p className="text-sm text-muted-foreground">
              Import a statement to compare it with your books. Entries that agree are suggested for you, and anything missing, such as bank charges, can be added in one step.
            </p>
          )}
          {data && latest && !linesQuery.isPlaceholderData && rows.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{VIEWS.find((item) => item.key === view).empty}</p>}
          {sure.length > 1 && (
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted p-3">
              <p className="flex-1 text-sm text-foreground">{sure.length} lines have one clear match in your books.</p>
              <Button size="sm" disabled={act.isPending} onClick={() => accept(sure)}>Accept all {sure.length}</Button>
            </div>
          )}
          <ul className="divide-y">
            {rows.map((line) => (
              <li key={line.id} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:gap-4">
                <div className="flex min-w-0 flex-1 justify-between gap-4">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-foreground">{line.description || line.reference || 'No description'}</p>
                    <p className="text-xs text-muted-foreground">{[show(line.date), line.description && line.reference].filter(Boolean).join(' · ')}</p>
                    {line.suggestion && (
                      <p className="mt-1 text-xs text-foreground">
                        {line.suggestion.isSure ? 'Matches' : 'Could be'}: {line.suggestion.description || line.suggestion.reference}, {show(line.suggestion.date)}
                      </p>
                    )}
                    {line.matches?.map((match) => (
                      <p key={match.id} className="mt-1 text-xs text-foreground">
                        {line.isAdded ? 'Added' : 'Matched to'}: {match.description || match.reference}, {show(match.date)}{line.matches.length > 1 && `, ${money(match.amount)}`}
                      </p>
                    ))}
                  </div>
                  <p className="whitespace-nowrap text-sm font-medium tabular-nums text-foreground">{money(line.amount)}</p>
                </div>
                <div className="flex flex-wrap gap-2 md:w-80 md:shrink-0 md:justify-end">
                  {view === 'review' && (
                    <>
                      {line.suggestion && <Button size="sm" disabled={act.isPending} onClick={() => accept([line])}><Check className="mr-1 h-4 w-4" />Accept</Button>}
                      <Button size="sm" variant={line.suggestion ? 'outline' : 'default'} onClick={() => onRecord({ accountId: account.id, line, mode: line.amount > 0 ? 'in' : 'out' })}>Add</Button>
                      <Button size="sm" variant="outline" onClick={() => setMatching(line)}>Find</Button>
                      <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ run: () => bankingService.ignoreLine(line.id), message: 'Ignored. You can bring it back from Ignored.' })}>Ignore</Button>
                    </>
                  )}
                  {view !== 'review' && (
                    <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ run: () => bankingService.undoLine(line.id), message: line.isAdded ? 'Taken out of your books and back to review' : 'Back to review' })}>
                      {view === 'excluded' ? 'Bring back' : 'Undo'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-between">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
          {latest && view === 'review' && account.toReview > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 border-t pt-3 text-xs text-muted-foreground">
              Last import: {latest.count} lines on {show(latest.importedAt)}.
              <Button
                variant="ghost" size="sm" className="h-auto px-1 py-0.5 text-xs underline" disabled={act.isPending}
                onClick={() => act.mutate({ run: () => bankingService.undoImport(latest.importId), message: (result) => `${result.removed} lines removed` })}
              >
                Remove its lines still to review
              </Button>
            </p>
          )}
        </CardContent>
      </Card>

      {history.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Reconciliations</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y">
              {history.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-4 py-2">
                  <span className="text-sm text-foreground">
                    To {show(item.statementDate)}
                    <span className="block text-xs text-muted-foreground">{item.status === 'open' ? 'Not finished' : `Finished ${show(item.finishedAt)}${item.finishedBy ? ` by ${item.finishedBy}` : ''}`}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="text-sm tabular-nums text-foreground">{formatAmount(item.closingBalance)}</span>
                    <Button size="sm" variant="outline" aria-label={`Open the reconciliation to ${show(item.statementDate)}`} onClick={() => onReconcile(item.id)}>Open</Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <ImportStatementDialog account={account} open={importing} onOpenChange={setImporting} />
      <MatchLineDialog accountId={account.id} line={matching} onClose={() => setMatching(null)} />
      <StatementDetailsDialog account={account} open={starting} onOpenChange={setStarting} onStarted={onReconcile} />
      <TransactionsSheet drill={drill} onClose={() => setDrill(null)} businessName={activeTenant?.name} />
    </div>
  );
};

export default BankAccountView;
