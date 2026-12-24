import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ChevronDown, ChevronRight, Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { downloadTransactionsCsv } from '../../utils/ledgerReportExport';
import { showError } from '../../utils/toast';

const PAGE_SIZE = 50;
const EXPORT_LIMIT = 5000;

/** Where to open the record an entry came from. Entries typed in by hand have none. */
export const recordLink = ({ source, sourceId, metadata }) => {
  if (!source || !sourceId) return null;
  if (['supplier_bill', 'supplier_payment'].includes(source)) {
    return metadata?.billId ? { label: 'Open bill', to: `/accounting?tab=bills&bill=${metadata.billId}`, feature: 'accounting' } : null;
  }
  if (['bank_transfer', 'bank_entry'].includes(source)) return { label: 'Open Banking', to: '/accounting?tab=banking', feature: 'accounting' };
  if (['asset_purchase', 'depreciation', 'asset_disposal'].includes(source)) {
    return metadata?.assetId ? { label: 'Open asset', to: `/accounting?tab=assets&asset=${metadata.assetId}`, feature: 'accounting' } : null;
  }
  if (source.startsWith('invoice_')) return { label: 'Open invoice', to: `/invoices?openInvoiceId=${sourceId}`, feature: 'invoices' };
  if (['sale_revenue', 'sale_cogs'].includes(source)) return { label: 'Open sale', to: `/sales?open=${sourceId}`, feature: 'paymentsExpenses' };
  if (source === 'sale_return') return { label: 'Open returns', to: '/sales/returns', feature: 'paymentsExpenses' };
  if (source === 'expense_approval') return { label: 'Open expense', to: `/expenses?open=${sourceId}`, feature: 'expenses' };
  if (source === 'payroll') return { label: 'Open payroll', to: '/payroll', feature: 'payroll' };
  return null;
};

/** The full entry behind one line: every account it touched, and a link to the record. */
const EntryDetails = ({ row }) => {
  const navigate = useNavigate();
  const { hasFeature } = useAuth();
  const { formatAmount } = useCurrency();
  const entryQuery = useQuery({ queryKey: ['journalEntry', row.entryId], queryFn: () => accountingService.getJournalEntry(row.entryId) });
  const entry = entryQuery.data?.data;
  const link = recordLink({ ...row, metadata: entry?.metadata });

  if (entryQuery.isLoading) return <p className="text-sm text-muted-foreground">Loading the entry…</p>;
  if (!entry) return <p className="text-sm text-destructive">Could not load this entry.</p>;
  return (
    <div className="space-y-2 text-sm">
      <ul className="space-y-1">
        {(entry.lines || []).map((line) => {
          const debit = parseFloat(line.debit || 0);
          return (
            <li key={line.id} className="flex justify-between gap-4">
              <span>{line.account?.name || 'Account'}</span>
              <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                {debit > 0 ? `Debit ${formatAmount(debit)}` : `Credit ${formatAmount(parseFloat(line.credit || 0))}`}
              </span>
            </li>
          );
        })}
      </ul>
      {entry.metadata?.documentDate && (
        <p className="text-muted-foreground">
          Dated {dayjs(entry.metadata.documentDate).format('D MMM YYYY')}. That month was already closed, so it counts here.
        </p>
      )}
      {link && hasFeature(link.feature) && (
        <Button variant="outline" size="sm" onClick={() => navigate(link.to)}>{link.label}</Button>
      )}
    </div>
  );
};

/**
 * The transactions behind a report figure, with a running balance.
 * @param {{ drill: null | { label: string, isCash?: boolean, params: object }, onClose: () => void, businessName?: string }} props
 */
const TransactionsSheet = ({ drill, onClose, businessName }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const [page, setPage] = useState(1);
  const [openLine, setOpenLine] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setPage(1);
    setOpenLine(null);
  }, [drill]);

  const listQuery = useQuery({
    queryKey: ['ledgerTransactions', activeTenantId, drill?.params, page],
    queryFn: () => accountingService.getLedgerTransactions({ ...drill.params, page, limit: PAGE_SIZE }),
    enabled: !!drill,
    staleTime: 0,
  });
  const data = drill ? listQuery.data?.data : null;
  const pages = data ? Math.max(1, Math.ceil(data.count / PAGE_SIZE)) : 1;
  const money = (value) => (value < 0 ? `(${formatAmount(Math.abs(value))})` : formatAmount(value));

  const handleExport = async () => {
    try {
      setExporting(true);
      const response = await accountingService.getLedgerTransactions({ ...drill.params, page: 1, limit: EXPORT_LIMIT });
      downloadTransactionsCsv(response.data, { businessName });
      if (response.data.count > EXPORT_LIMIT) {
        showError(null, `Only the first ${EXPORT_LIMIT} of ${response.data.count} transactions were exported. Choose shorter dates to get the rest.`);
      }
    } catch (error) {
      showError(error, 'Could not export these transactions');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Sheet open={!!drill} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{drill?.label}</SheetTitle>
          <SheetDescription>
            {drill && `${drill.params.startDate ? `${dayjs(drill.params.startDate).format('D MMM YYYY')} to` : 'Everything up to'} ${dayjs(drill.params.endDate).format('D MMM YYYY')}`}
          </SheetDescription>
        </SheetHeader>

        {listQuery.isLoading && drill && (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading transactions…</p>
        )}
        {listQuery.isError && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <p className="text-sm text-destructive">{listQuery.error?.response?.data?.message || 'Could not load the transactions.'}</p>
            <Button variant="outline" size="sm" onClick={() => listQuery.refetch()}>Try again</Button>
          </div>
        )}

        {data && !listQuery.isError && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-foreground">
                {data.count} {data.count === 1 ? 'transaction' : 'transactions'} · total <strong>{money(data.total)}</strong>
                {data.opening !== 0 && <> · balance <strong>{money(data.closing)}</strong></>}
              </p>
              <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting || data.count === 0}>
                {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Excel (CSV)
              </Button>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Transaction</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">{drill.isCash ? 'Running total' : 'Balance'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page === 1 && data.opening !== 0 && (
                  <TableRow>
                    <TableCell />
                    <TableCell className="text-muted-foreground">Balance before these dates</TableCell>
                    <TableCell />
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{money(data.opening)}</TableCell>
                  </TableRow>
                )}
                {data.rows.map((row) => {
                  const isOpen = openLine === row.id;
                  const Chevron = isOpen ? ChevronDown : ChevronRight;
                  return (
                    <Fragment key={row.id}>
                      <TableRow>
                        <TableCell className="whitespace-nowrap align-top">{dayjs(row.date).format('D MMM YYYY')}</TableCell>
                        <TableCell className="align-top">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => setOpenLine(isOpen ? null : row.id)}
                            className="flex items-start gap-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Chevron className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                            <span>
                              <span className="block text-foreground">{row.reference || row.description || 'Journal entry'}</span>
                              {row.reference && row.description && row.description !== row.reference && (
                                <span className="block text-xs text-muted-foreground">{row.description}</span>
                              )}
                            </span>
                          </button>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right align-top tabular-nums">{money(row.amount)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right align-top tabular-nums">{money(row.balance)}</TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow>
                          <TableCell colSpan={4} className="bg-muted/50 px-8"><EntryDetails row={row} /></TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
            {pages > 1 && (
              <div className="flex items-center justify-between">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Earlier</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
                <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Later</Button>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
};

export default TransactionsSheet;
