import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import OpeningBalancesDialog from './OpeningBalancesDialog';
import accountingService from '../../services/accountingService';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';

const TYPE_LABELS = {
  sale: 'Sale',
  invoice: 'Invoice',
  return: 'Return',
  expense: 'Expense',
  dealer_payment: 'Dealer payment',
  bill: 'Supplier bill',
  stock: 'Stock',
};
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const CheckRow = ({ ok, title, children }) => (
  <div className="flex gap-3 py-3">
    {ok ? (
      <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-label="OK" />
    ) : (
      <AlertTriangle className="h-5 w-5 shrink-0 text-orange-600" aria-label="Needs attention" />
    )}
    <div className="min-w-0 space-y-1">
      <p className="font-medium text-foreground">{title}</p>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
    </div>
  </div>
);

/** Whether everything reached the books, opening balances, and a preview of older corrections. */
const BooksCheckPanel = () => {
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [openingVisible, setOpeningVisible] = useState(false);
  const [failed, setFailed] = useState([]);

  const checkQuery = useQuery({ queryKey: ['booksCheck'], queryFn: accountingService.getBooksCheck });
  const check = checkQuery.data?.data;

  const postMissing = useMutation({
    mutationFn: accountingService.postMissingEntries,
    onSuccess: (response) => {
      const result = response?.data || {};
      setFailed(result.failed || []);
      if (!result.failed?.length) showSuccess(`${plural(result.posted || 0, 'item')} added to the books`);
      ['booksCheck', 'journalEntries', 'ledgerReport', 'accounts'].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
    },
    onError: (error) => showError(error, error?.response?.data?.message || 'Could not add the missing items'),
  });

  // Read only, and can take a while on a busy workspace, so it runs when asked.
  const preview = useMutation({
    mutationFn: accountingService.previewPastCorrections,
    onError: (error) => showError(error, error?.response?.data?.message || 'Could not work out the older corrections'),
  });
  const past = preview.data?.data;
  const pastCount = past ? past.documents.sales + past.documents.invoices + past.documents.expenses : 0;

  if (checkQuery.isLoading) return <p className="p-4 text-sm text-muted-foreground">Checking your books…</p>;
  if (checkQuery.isError || !check) {
    return (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <p className="text-sm text-destructive">Could not check your books.</p>
        <Button variant="outline" size="sm" onClick={() => checkQuery.refetch()}>Try again</Button>
      </div>
    );
  }

  const missing = check.unposted.length + check.unpostedStockMovements;
  const matches = (row) => Math.abs(row.difference) < 0.01;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Are the books complete?</CardTitle>
          <p className="text-sm text-muted-foreground">
            Covers everything since {dayjs(check.syncFrom).format('MMM DD, YYYY')}, when automatic bookkeeping took over.
          </p>
        </CardHeader>
        <CardContent className="divide-y">
          <CheckRow
            ok={missing === 0}
            title={missing === 0 ? 'Everything is in the books' : `${plural(missing, 'item')} not in the books yet`}
          >
            {missing > 0 && (
              <div className="space-y-2">
                <ul className="space-y-1">
                  {check.unposted.slice(0, 10).map((doc) => (
                    <li key={`${doc.type}-${doc.id}`}>
                      {TYPE_LABELS[doc.type]} {doc.label} · {formatAmount(doc.amount)}
                    </li>
                  ))}
                  {check.unposted.length > 10 && <li>and {check.unposted.length - 10} more</li>}
                  {check.unpostedStockMovements > 0 && <li>{plural(check.unpostedStockMovements, 'stock change')}</li>}
                </ul>
                <Button size="sm" onClick={() => postMissing.mutate()} disabled={postMissing.isPending}>
                  {postMissing.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Add them now
                </Button>
              </div>
            )}
            {failed.length > 0 && (
              <ul className="mt-2 space-y-1 text-destructive">
                {failed.map((item) => (
                  <li key={`${item.type}-${item.id}`}>{TYPE_LABELS[item.type]} {item.label} could not be added: {item.reason}</li>
                ))}
              </ul>
            )}
          </CheckRow>
          <CheckRow ok={check.ledger.balanced} title={check.ledger.balanced ? 'Debits equal credits' : 'Debits do not equal credits'}>
            {!check.ledger.balanced && `Debits ${formatAmount(check.ledger.debit)}, credits ${formatAmount(check.ledger.credit)}.`}
          </CheckRow>
          <CheckRow ok={matches(check.inventory)} title={matches(check.inventory) ? 'Stock value matches the books' : 'Stock value differs from the books'}>
            {!matches(check.inventory) && (
              <>
                Your stock is worth {formatAmount(check.inventory.actual)} at cost, and the books say {formatAmount(check.inventory.ledger)}.
                Stock you had before {dayjs(check.syncFrom).format('MMM DD, YYYY')} and changed cost prices cause this. Add {formatAmount(check.inventory.difference)} to
                Inventory in opening balances if it was never recorded.
              </>
            )}
          </CheckRow>
          <CheckRow ok={matches(check.receivable)} title={matches(check.receivable) ? 'What customers owe matches the books' : 'What customers owe differs from the books'}>
            {!matches(check.receivable) &&
              `Unpaid invoices and dealer accounts come to ${formatAmount(check.receivable.actual)}, and the books say ${formatAmount(check.receivable.ledger)}. Older entries usually cause this: see the preview below.`}
          </CheckRow>
          {check.payable && (
            <CheckRow ok={matches(check.payable)} title={matches(check.payable) ? 'What you owe suppliers matches the books' : 'What you owe suppliers differs from the books'}>
              {!matches(check.payable) &&
                `Unpaid bills and expenses come to ${formatAmount(check.payable.actual)}, and the books say ${formatAmount(check.payable.ledger)}. Opening balances, journal entries typed in by hand and older expenses can cause this.`}
            </CheckRow>
          )}
          {check.productsWithoutCost > 0 && (
            <CheckRow title={`${plural(check.productsWithoutCost, 'product')} received without a cost price`}>
              Their stock was not valued. Add cost prices before receiving more, or profit will look too high.
            </CheckRow>
          )}
          {Math.abs(check.stockNotBilled) >= 0.01 && (
            <CheckRow ok title={`Stock received without a supplier bill: ${formatAmount(check.stockNotBilled)}`}>
              Enter the supplier&apos;s bill in the Bills tab and choose the delivery to clear it.
            </CheckRow>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Opening balances</CardTitle>
          <p className="text-sm text-muted-foreground">What the business had and owed before it started keeping books here.</p>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => setOpeningVisible(true)}>Enter opening balances</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Older entries</CardTitle>
          <p className="text-sm text-muted-foreground">
            Entries before {dayjs(check.syncFrom).format('MMM DD, YYYY')} may count some sales twice. See what correcting them would change. This does not change anything.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button variant="outline" onClick={() => preview.mutate()} disabled={preview.isPending}>
            {preview.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Preview corrections
          </Button>
          {past && pastCount === 0 && <p className="text-sm text-muted-foreground">Older entries need no corrections.</p>}
          {past && pastCount > 0 && (
            <div className="space-y-3">
              <p className="text-sm text-foreground">
                {plural(past.documents.sales, 'sale')}, {plural(past.documents.invoices, 'invoice')} and {plural(past.documents.expenses, 'expense')} would be corrected.
                Total profit would {past.profitChange < 0 ? 'go down' : 'go up'} by {formatAmount(Math.abs(past.profitChange))}.
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Account</TableHead>
                    <TableHead className="text-right">Change</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {past.changes.map((row) => (
                    <TableRow key={`${row.type}-${row.name}`}>
                      <TableCell>{row.name}</TableCell>
                      <TableCell className="text-right">{row.change > 0 ? '+' : '−'}{formatAmount(Math.abs(row.change))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <OpeningBalancesDialog open={openingVisible} onOpenChange={setOpeningVisible} />
    </div>
  );
};

export default BooksCheckPanel;
