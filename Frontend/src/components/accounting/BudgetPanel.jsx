import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Download, Loader2, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { downloadBudgetCsv } from '../../utils/ledgerReportExport';
import BudgetForm from './BudgetForm';
import TransactionsSheet from './TransactionsSheet';
import { errorText } from './bankingUi';
import { budgetRows, periodsOf, rangeOf } from './budgetUi';

/** How it went against the plan, in words, since more income is good and more cost is not. */
const describe = ({ kind, isIncome, budget, difference }, formatAmount) => {
  if (difference === 0) return 'On budget';
  const amount = formatAmount(Math.abs(difference));
  if (kind === 'account' && budget === 0 && (difference < 0 || !isIncome)) return difference < 0 ? `${amount} not planned` : `${amount} back`;
  if (difference > 0) return isIncome ? `${amount} above` : `${amount} left`;
  return isIncome ? `${amount} short` : `${amount} over`;
};

/** What was planned for a year next to what happened. */
const BudgetPanel = () => {
  const { activeTenantId, activeTenant } = useAuth();
  const { formatAmount } = useCurrency();
  const thisYear = dayjs().year();
  const [year, setYear] = useState(thisYear);
  const [periodKey, setPeriodKey] = useState('so-far');
  const [isEditing, setIsEditing] = useState(false);
  const [drill, setDrill] = useState(null);
  const query = useQuery({ queryKey: ['budget', activeTenantId, year], queryFn: () => accountingService.getBudget(year), staleTime: 0 });
  const data = query.data?.data;
  const periods = periodsOf(year);
  const period = periods.find((item) => item.value === periodKey) || periods.find((item) => item.value === 'year');
  const range = rangeOf(year, period);
  const rows = data ? budgetRows(data.accounts, period) : [];
  const money = (value) => (value < 0 ? `(${formatAmount(-value)})` : formatAmount(value));

  if (isEditing && data) return <BudgetForm key={year} data={data} onClose={() => setIsEditing(false)} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28 space-y-1">
          <Label htmlFor="budget-year">Year</Label>
          <Select value={String(year)} onValueChange={(value) => setYear(Number(value))}>
            <SelectTrigger id="budget-year"><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 0, -1, -2, -3].map((offset) => <SelectItem key={offset} value={String(thisYear + offset)}>{thisYear + offset}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="min-w-48 flex-1 space-y-1 sm:max-w-60">
          <Label htmlFor="budget-period">Period</Label>
          <Select value={period.value} onValueChange={setPeriodKey}>
            <SelectTrigger id="budget-period"><SelectValue /></SelectTrigger>
            <SelectContent>{periods.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <span className="hidden flex-1 sm:block" />
        <Button variant="outline" disabled={!rows.length} onClick={() => downloadBudgetCsv(rows, { businessName: activeTenant?.name, period: `${range.startDate} to ${range.endDate}` })}>
          <Download className="mr-2 h-4 w-4" />Excel (CSV)
        </Button>
        <Button disabled={!data} onClick={() => setIsEditing(true)}><Pencil className="mr-2 h-4 w-4" />{data?.hasBudget ? 'Change budget' : 'Set a budget'}</Button>
      </div>

      {query.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading the budget…</p>}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">{errorText(query.error, 'Could not load the budget.')}</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
        </div>
      )}
      {data && !data.hasBudget && (
        <p className="text-sm text-muted-foreground">No budget for {year} yet. Set what you plan to earn and spend, and this page will show how you are doing against it.</p>
      )}
      {data && rows.length > 0 && (
        <Card>
          <CardContent className="pt-6">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{period.label} {year}</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Budget</TableHead>
                  <TableHead className="text-right">Actual</TableHead>
                  <TableHead className="text-right">Compared</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (row.kind === 'heading' ? (
                  <TableRow key={`heading-${row.label}`}><TableCell colSpan={4} className="font-medium text-foreground">{row.label}</TableCell></TableRow>
                ) : (
                  <TableRow key={row.id || row.label} className={row.kind === 'total' ? 'font-semibold' : ''}>
                    <TableCell className={row.kind === 'account' ? 'pl-6' : ''}>
                      {row.kind === 'account' ? (
                        <button
                          type="button" className="rounded text-left text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => setDrill({ label: row.label, params: { accountId: row.id, ...range } })}
                        >{row.label}</button>
                      ) : row.label}
                      {data.hasBudget && <span className="block text-xs font-normal text-muted-foreground sm:hidden">Budget {money(row.budget)}</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{money(row.budget)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{money(row.actual)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${data.hasBudget && row.difference < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>{data.hasBudget ? describe(row, formatAmount) : ''}</TableCell>
                  </TableRow>
                )))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <TransactionsSheet drill={drill} onClose={() => setDrill(null)} businessName={activeTenant?.name} />
    </div>
  );
};

export default BudgetPanel;
