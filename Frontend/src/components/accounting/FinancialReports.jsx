import { useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { AlertTriangle, Download, Loader2, Printer } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DateRangePicker, DATE_RANGE_PRESET_OPTIONS } from '@/components/ui/date-range-picker';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import TransactionsSheet from './TransactionsSheet';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { calculateDateRange } from '../../utils/dateRangePresets';
import { downloadReportCsv, printReport } from '../../utils/ledgerReportExport';
import { showError } from '../../utils/toast';

const DAY = 'YYYY-MM-DD';
const REPORTS = [
  { key: 'profit-loss', title: 'Profit and Loss', hint: 'What you earned and spent', compares: true },
  { key: 'balance-sheet', title: 'Balance Sheet', hint: 'What you have and owe', compares: true, asAt: true },
  { key: 'cash-flow', title: 'Cash Flow', hint: 'Where money came from and went', compares: true },
  { key: 'general-ledger', title: 'General Ledger', hint: 'Every account and its activity' },
  { key: 'trial-balance', title: 'Trial Balance', hint: 'For your accountant', asAt: true },
];
const COMPARISONS = [
  { key: 'none', label: 'Nothing' },
  { key: 'previous', label: 'Period before' },
  { key: 'lastYear', label: 'Same dates last year' },
  { key: 'months', label: 'Month by month' },
];

/** Profit and loss, balance sheet, cash flow, general ledger and trial balance. Every figure opens its transactions. */
const FinancialReports = () => {
  const { activeTenant, activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const printRef = useRef(null);
  const [reportKey, setReportKey] = useState('profit-loss');
  const [compare, setCompare] = useState('none');
  const [preset, setPreset] = useState('thisMonth');
  const [range, setRange] = useState(() => calculateDateRange('thisMonth').map((d) => d.format(DAY)));
  const [drill, setDrill] = useState(null);

  const report = REPORTS.find((item) => item.key === reportKey);
  const params = { startDate: range[0], endDate: range[1], ...(report.compares && compare !== 'none' ? { compare } : {}) };
  const reportQuery = useQuery({
    queryKey: ['ledgerReport', activeTenantId, reportKey, params],
    queryFn: () => accountingService.getLedgerReport(reportKey, params),
    enabled: !!activeTenantId,
    // These are read next to the books, so they should never be an old copy.
    staleTime: 0,
  });
  const data = reportQuery.data?.data;
  const businessName = activeTenant?.name || '';

  const money = useCallback((value) => (value < 0 ? `(${formatAmount(Math.abs(value))})` : formatAmount(value)), [formatAmount]);
  const cellText = (row, value) => {
    if (row.kind === 'percent') return value === null ? '–' : `${value.toFixed(1)}%`;
    return data.blankZeros && value === 0 ? '' : money(value);
  };

  const openFigure = (row, index) => {
    const dates = row.ranges?.[index] || data.columns[index].range;
    if (row.drill.type === 'profit') {
      setPreset('custom');
      setRange([dates.from, dates.to]);
      setCompare('none');
      setReportKey('profit-loss');
      return;
    }
    setDrill({
      label: row.label,
      isCash: row.drill.type === 'cash',
      params: {
        ...(row.drill.type === 'cash' ? { cashGroup: row.drill.group } : { accountId: row.drill.accountId }),
        ...(dates.from ? { startDate: dates.from } : {}),
        endDate: dates.to,
      },
    });
  };

  const handlePrint = () => {
    if (!printReport(printRef.current, { title: report.title, businessName })) {
      showError(null, 'Allow pop-ups for this site to print the report');
    }
  };

  const unbalanced = data?.difference?.some((value) => Math.abs(value) >= 0.01);
  const ready = data && !reportQuery.isError;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5" role="group" aria-label="Choose a report">
        {REPORTS.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.key === reportKey}
            onClick={() => setReportKey(item.key)}
            className={cn(
              'rounded-lg border border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              item.key === reportKey ? 'border-brand ring-1 ring-brand' : 'hover:bg-muted',
            )}
          >
            <span className="block text-sm font-medium text-foreground">{item.title}</span>
            <span className="block text-xs text-muted-foreground">{item.hint}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <DateRangePicker
          range={{ from: dayjs(range[0]).toDate(), to: dayjs(range[1]).toDate() }}
          onSelect={(next) => {
            if (!next?.from || !next?.to) return;
            setPreset('custom');
            setRange([dayjs(next.from).format(DAY), dayjs(next.to).format(DAY)]);
          }}
          presets={DATE_RANGE_PRESET_OPTIONS}
          activePreset={preset}
          onPresetSelect={(key) => {
            setPreset(key);
            if (key !== 'custom') setRange(calculateDateRange(key).map((d) => d.format(DAY)));
          }}
          className="w-full border-border bg-card md:w-auto md:min-w-[240px]"
        />
        {report.compares && (
          <div className="space-y-1 md:w-52">
            <Label htmlFor="report-compare" className="text-xs text-muted-foreground">Compare with</Label>
            <Select value={compare} onValueChange={setCompare}>
              <SelectTrigger id="report-compare"><SelectValue /></SelectTrigger>
              <SelectContent>
                {COMPARISONS.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex gap-2 md:ml-auto">
          <Button variant="outline" onClick={handlePrint} disabled={!ready || data.isEmpty}>
            <Printer className="mr-2 h-4 w-4" />Print or PDF
          </Button>
          <Button variant="outline" onClick={() => downloadReportCsv(data, { title: report.title, businessName })} disabled={!ready || data.isEmpty}>
            <Download className="mr-2 h-4 w-4" />Excel (CSV)
          </Button>
        </div>
      </div>

      {ready && data.olderEntries && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            This includes entries from before {dayjs(data.olderEntries.before).format('D MMM YYYY')}, when some sales were counted twice.
            Income and profit may look too high. Books Check shows what correcting them would change.
          </AlertDescription>
        </Alert>
      )}
      {ready && unbalanced && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            This report is out by {formatAmount(Math.abs(data.difference.find((value) => Math.abs(value) >= 0.01)))}. An entry&apos;s debits and credits do not match. Open Books Check to see more.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="p-4 md:p-6">
          {reportQuery.isLoading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Preparing the report…</p>
          )}
          {reportQuery.isError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">{reportQuery.error?.response?.data?.message || 'Could not load this report.'}</p>
              <Button variant="outline" size="sm" onClick={() => reportQuery.refetch()}>Try again</Button>
            </div>
          )}
          {ready && (
            <div ref={printRef}>
              <h2 className="text-base font-semibold text-foreground">{report.title}</h2>
              <p className="mb-4 text-sm text-muted-foreground">
                {report.asAt
                  ? `As at ${dayjs(data.endDate).format('D MMM YYYY')}`
                  : `${dayjs(data.startDate).format('D MMM YYYY')} to ${dayjs(data.endDate).format('D MMM YYYY')}`}
                {' · whole business, all branches'}
                <span data-no-print>{!data.isEmpty && ' · click a figure to see its transactions'}</span>
              </p>
              {data.isEmpty ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Nothing in the books for these dates. Try a wider date range.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account</TableHead>
                      {data.columns.map((column) => <TableHead key={column.label} className="whitespace-nowrap text-right">{column.label}</TableHead>)}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((row, rowIndex) => (
                      <TableRow
                        // eslint-disable-next-line react/no-array-index-key -- rows are only ever replaced together
                        key={`${row.label}-${rowIndex}`}
                        data-kind={row.kind}
                        className={cn(row.strong && 'bg-muted/50')}
                      >
                        <TableCell className={cn(row.kind === 'account' && 'pl-6', ['heading', 'total'].includes(row.kind) && 'font-semibold', row.kind === 'percent' && 'text-muted-foreground')}>
                          {row.label}
                        </TableCell>
                        {data.columns.map((column, index) => {
                          const value = row.amounts?.[index];
                          const text = row.kind === 'heading' ? '' : cellText(row, value);
                          return (
                            <TableCell key={column.label} className={cn('whitespace-nowrap text-right tabular-nums', row.kind === 'total' && 'font-semibold', row.kind === 'percent' && 'text-muted-foreground')}>
                              {row.drill && text && value !== 0 ? (
                                <button
                                  type="button"
                                  onClick={() => openFigure(row, index)}
                                  aria-label={`${row.label}, ${column.label}, ${text}. Show transactions`}
                                  className="rounded underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 hover:decoration-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {text}
                                </button>
                              ) : text}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {data.note && !data.isEmpty && <p className="mt-4 text-xs text-muted-foreground">{data.note}</p>}
            </div>
          )}
        </CardContent>
      </Card>

      <TransactionsSheet drill={drill} onClose={() => setDrill(null)} businessName={businessName} />
    </div>
  );
};

export default FinancialReports;
