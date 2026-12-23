import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import BankAccountDialog from './BankAccountDialog';
import BankAccountView from './BankAccountView';
import ReconcileView from './ReconcileView';
import RecordMoneyDialog from './RecordMoneyDialog';
import { PAYMENT_TYPES, errorText, kindLabel, refreshBanking } from './bankingUi';
import bankingService from '../../services/bankingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

/**
 * Bank, mobile money and cash accounts. The open account and reconciliation live in the page address.
 * @param {{ accountId?: string|null, reconciliationId?: string|null, onNavigate: (to: { account?: string, reconcile?: string }) => void }} props
 */
const BankingPanel = ({ accountId = null, reconciliationId = null, onNavigate }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState({ open: false, account: null });
  const [recording, setRecording] = useState(null);

  const accountsQuery = useQuery({ queryKey: ['banking', 'accounts', activeTenantId], queryFn: bankingService.getAccounts, staleTime: 0 });
  const recordedQuery = useQuery({ queryKey: ['banking', 'recorded', activeTenantId], queryFn: bankingService.getRecorded, enabled: !accountId, staleTime: 0 });
  const data = accountsQuery.data?.data;
  const accounts = data?.accounts || [];
  const recorded = recordedQuery.data?.data || [];
  const account = accounts.find((item) => item.id === accountId);
  const active = accounts.filter((item) => item.isActive);
  const money = (value) => (value < 0 ? `(${formatAmount(-value)})` : formatAmount(value));

  const setMethod = useMutation({
    mutationFn: ({ method, id }) => bankingService.setMethods({ [method]: id }),
    onSuccess: () => { showSuccess('Saved. New payments will go there.'); refreshBanking(queryClient); },
    onError: (error) => showError(error, errorText(error, 'Could not save that')),
  });
  const undo = useMutation({
    mutationFn: (id) => bankingService.undoMoney(id),
    onSuccess: () => { showSuccess('Taken out of your books'); refreshBanking(queryClient); },
    onError: (error) => showError(error, errorText(error, 'Could not undo that')),
  });

  if (accountsQuery.isLoading) return <p className="p-4 text-sm text-muted-foreground">Loading your accounts…</p>;
  if (!data) {
    return (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <p className="text-sm text-destructive">Could not load your accounts.</p>
        <Button variant="outline" size="sm" onClick={() => accountsQuery.refetch()}>Try again</Button>
      </div>
    );
  }

  let content;
  if (account && reconciliationId) {
    content = <ReconcileView key={reconciliationId} reconciliationId={reconciliationId} account={account} onBack={() => onNavigate({ account: account.id })} onRecord={setRecording} />;
  } else if (account) {
    content = (
      <BankAccountView
        key={account.id}
        account={account}
        onBack={() => onNavigate({})}
        onEdit={() => setDialog({ open: true, account })}
        onRecord={setRecording}
        onReconcile={(id) => onNavigate({ account: account.id, reconcile: id })}
      />
    );
  } else {
    content = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <p className="basis-full text-sm text-muted-foreground sm:flex-1 sm:basis-0">Where your business keeps its money, and whether your books agree with your statements.</p>
          <Button variant="outline" onClick={() => setRecording({ mode: 'transfer' })}><ArrowLeftRight className="mr-2 h-4 w-4" />Transfer</Button>
          <Button onClick={() => setDialog({ open: true, account: null })}><Plus className="mr-2 h-4 w-4" />Add account</Button>
        </div>

        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {accounts.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onNavigate({ account: item.id })}
                className="h-full w-full rounded-lg border border-border bg-card p-4 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block font-medium text-foreground">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{kindLabel(item.kind)}{!item.isActive && ' · closed'}</span>
                <span className="mt-2 block text-lg font-semibold tabular-nums text-foreground">{money(item.balance)}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {item.lastReconciled ? `Reconciled to ${dayjs(item.lastReconciled.date).format('D MMM YYYY')}` : 'Not reconciled yet'}
                </span>
                {item.toReview > 0 && <span className="mt-1 block text-xs font-medium text-foreground">{item.toReview} statement {item.toReview === 1 ? 'line' : 'lines'} to review</span>}
                {item.lastReconciled?.isChanged && <span className="mt-1 block text-xs font-medium text-destructive">Changed since it was reconciled</span>}
              </button>
            </li>
          ))}
        </ul>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Where payments go</CardTitle>
            <p className="text-sm text-muted-foreground">
              Choose the account for each kind of payment, received or made. Changes apply to new payments only.
              Undeposited Funds is for money that takes time to reach your bank, like card sales. Transfer it to your bank when it arrives.
            </p>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {PAYMENT_TYPES.map((type) => (
              <div key={type.value} className="space-y-1">
                <Label htmlFor={`method-${type.value}`}>{type.label}</Label>
                <Select value={data.methods[type.value]} disabled={setMethod.isPending} onValueChange={(id) => setMethod.mutate({ method: type.value, id })}>
                  <SelectTrigger id={`method-${type.value}`}><SelectValue /></SelectTrigger>
                  <SelectContent>{active.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex-1 text-base">Transfers and other money</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setRecording({ mode: 'in' })}>Money in</Button>
              <Button size="sm" variant="outline" onClick={() => setRecording({ mode: 'out' })}>Money out</Button>
            </div>
          </CardHeader>
          <CardContent>
            {recordedQuery.isError && <p className="text-sm text-destructive">Could not load these.</p>}
            {recordedQuery.isSuccess && !recorded.length && <p className="text-sm text-muted-foreground">Transfers between your accounts, owner&apos;s money, loans and other income you record will show here.</p>}
            <ul className="divide-y">
              {recorded.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-4 py-2">
                  <span className="min-w-0 text-sm text-foreground">
                    {item.description}
                    <span className="block text-xs text-muted-foreground">{[dayjs(item.date).format('D MMM YYYY'), item.reference, item.hasFee && 'with a fee'].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex items-center gap-2 whitespace-nowrap text-sm tabular-nums text-foreground">
                    {formatAmount(item.amount)}
                    <Button size="sm" variant="ghost" disabled={undo.isPending} aria-label={`Undo ${item.description}`} onClick={() => undo.mutate(item.id)}>Undo</Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {content}
      <BankAccountDialog open={dialog.open} account={dialog.account} couldAdd={data.couldAdd} onOpenChange={(open) => setDialog((current) => ({ ...current, open }))} />
      <RecordMoneyDialog target={recording} accounts={accounts} onClose={() => setRecording(null)} />
    </div>
  );
};

export default BankingPanel;
