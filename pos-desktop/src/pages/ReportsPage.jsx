import { useState } from 'react';
import { Banknote, FileSpreadsheet, Printer, TrendingDown, TrendingUp, Trophy, Users, Wallet, WalletCards } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { PageTitle, PeriodTabs, StatCard, TONES } from '@/components/simple/bits';
import { call } from '@/lib/api';
import { METHOD_LABELS, formatAmount } from '@/lib/format';
import { periodFor } from '@/lib/periods';
import { useLoad } from '@/lib/useLoad';

const Section = ({ title, icon: Icon, children }) => (
  <section className="rounded-2xl border border-border bg-card p-5">
    <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
      <Icon className="h-5 w-5 text-muted-foreground" />
      {title}
    </h2>
    {children}
  </section>
);

const Row = ({ label, value, strong = false }) => (
  <li className={`flex items-center justify-between gap-3 ${strong ? 'text-lg font-bold' : 'text-base'}`}>
    <span>{label}</span>
    <span className="font-semibold">{value}</span>
  </li>
);

/**
 * Simple Mode's reports: money in, money out and profit, the best sellers and what the money was
 * spent on. Plus how people paid, who sold what, Print end of day and Excel export.
 */
export default function ReportsPage() {
  const toast = useToast();
  const [period, setPeriod] = useState('today');
  const [printing, setPrinting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const range = periodFor(period).range();
  const { data, loading } = useLoad('reports.summary', range, `${range.fromDate}:${range.toDate}`);
  const profit = data?.profit || 0;
  const biggest = data?.byCategory?.[0]?.amount || 0;
  const debtTotal = data ? data.debtPaid.cash + data.debtPaid.mobile_money + data.debtPaid.card : 0;

  const printDay = async () => {
    setPrinting(true);
    try {
      await call('reports.printDay', range);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setPrinting(false);
    }
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const file = await call('reports.export', range);
      if (file) toast.success('Saved to Excel.');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <PageTitle>Reports</PageTitle>
      <PeriodTabs value={period} onChange={setPeriod} withLastMonth />
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="brand" loading={printing} onClick={printDay} className="h-14 flex-1 rounded-2xl text-lg font-bold">
          {printing ? null : <Printer className="mr-2 h-5 w-5" />}
          {period === 'today' ? 'Print end of day' : 'Print summary'}
        </Button>
        <Button type="button" variant="outline" loading={exporting} onClick={exportExcel} className="h-14 flex-1 rounded-2xl text-lg">
          {exporting ? null : <FileSpreadsheet className="mr-2 h-5 w-5" />}
          Save to Excel
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Money in (sales)" value={data?.revenue} icon={Wallet} loading={loading && !data} tone={TONES.green}>
          {data ? <p className="mt-1 text-sm text-muted-foreground">{data.salesCount} {data.salesCount === 1 ? 'sale' : 'sales'}</p> : null}
        </StatCard>
        <StatCard label="Money out (expenses)" value={data?.expenses} icon={Banknote} loading={loading && !data} tone={TONES.amber} />
        <StatCard
          label={profit < 0 ? 'Loss' : 'Profit'}
          value={Math.abs(profit)}
          icon={profit < 0 ? TrendingDown : TrendingUp}
          loading={loading && !data}
          tone={profit < 0 ? TONES.loss : TONES.profit}
        >
          {data?.costOfGoods ? <p className="mt-1 text-sm text-muted-foreground">After {formatAmount(data.costOfGoods)} cost of goods</p> : null}
        </StatCard>
      </div>

      {data ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="How people paid" icon={WalletCards}>
              <ul className="space-y-2">
                {['cash', 'mobile_money', 'card', 'pay_later'].map((key) => (
                  <Row key={key} label={`${METHOD_LABELS[key]} (${data.byMethod[key].count})`} value={formatAmount(data.byMethod[key].total)} />
                ))}
                {debtTotal > 0 ? <Row label="Debts paid back" value={formatAmount(debtTotal)} /> : null}
                <Row label="Cash taken" value={formatAmount(data.cashIn)} strong />
                {data.voidedCount ? <Row label={`Voided (${data.voidedCount})`} value={formatAmount(data.voidedTotal)} /> : null}
              </ul>
            </Section>

            <Section title="Best sellers" icon={Trophy}>
              {data.topProducts.length === 0 ? <p className="text-base text-muted-foreground">No sales in this period.</p> : (
                <ol className="space-y-3">
                  {data.topProducts.map((item, index) => (
                    <li key={item.productId} className="flex items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold">{index + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-base font-medium">{item.name}</span>
                      <span className="text-base font-semibold text-muted-foreground">{item.quantity} sold</span>
                    </li>
                  ))}
                </ol>
              )}
            </Section>

            <Section title="What you spent on" icon={Banknote}>
              {data.byCategory.length === 0 ? <p className="text-base text-muted-foreground">No expenses in this period.</p> : (
                <ul className="space-y-3">
                  {data.byCategory.slice(0, 6).map((row) => (
                    <li key={row.category}>
                      <div className="flex items-center justify-between gap-3 text-base">
                        <span className="truncate font-medium">{row.category}</span>
                        <span className="font-semibold">{formatAmount(row.amount)}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-amber-500" style={{ width: `${biggest ? Math.max(4, (row.amount / biggest) * 100) : 0}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Sales by staff" icon={Users}>
              {data.byStaff.length === 0 ? <p className="text-base text-muted-foreground">No sales in this period.</p> : (
                <ul className="space-y-2">
                  {data.byStaff.map((row) => <Row key={row.name} label={`${row.name} (${row.count})`} value={formatAmount(row.total)} />)}
                </ul>
              )}
            </Section>
          </div>
          {data.salesWithoutCost > 0 ? (
            <p className="text-sm text-muted-foreground">
              {formatAmount(data.salesWithoutCost)} of sales were products with no cost entered, so profit counts them as if they cost nothing.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
