import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Banknote, Plus, ShoppingCart, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PeriodTabs, ProductPicture, StatCard, TONES } from '@/components/simple/bits';
import { useApp } from '@/context/AppContext';
import { formatAmount } from '@/lib/format';
import { periodFor } from '@/lib/periods';
import { useLoad } from '@/lib/useLoad';

/**
 * Simple Mode's dashboard: a big Sell button, Revenue / Expenses / Profit for the period, and Add
 * expense. Below, what is running low so the owner knows what to buy.
 */
export default function DashboardPage() {
  const navigate = useNavigate();
  const { business } = useApp();
  const [period, setPeriod] = useState('today');
  const range = periodFor(period).range();
  const { data, loading } = useLoad('reports.dashboard', range, `${range.fromDate}:${range.toDate}`);
  const profit = data?.profit || 0;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <h1 className="text-3xl font-semibold">{business?.name}</h1>
      <Button type="button" variant="brand" onClick={() => navigate('/sell')} className="h-24 w-full rounded-2xl text-3xl font-bold">
        <ShoppingCart className="mr-3 h-9 w-9" />
        Sell
      </Button>
      <PeriodTabs value={period} onChange={setPeriod} />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Revenue" value={data?.revenue} icon={Wallet} loading={loading && !data} tone={TONES.green}>
          {data ? <p className="mt-1 text-sm text-muted-foreground">{data.salesCount} {data.salesCount === 1 ? 'sale' : 'sales'}</p> : null}
        </StatCard>
        <StatCard label="Expenses" value={data?.expenses} icon={Banknote} loading={loading && !data} tone={TONES.amber} />
        <StatCard
          label={profit < 0 ? 'Loss' : 'Profit'}
          value={Math.abs(profit)}
          icon={profit < 0 ? TrendingDown : TrendingUp}
          loading={loading && !data}
          tone={profit < 0 ? TONES.loss : TONES.profit}
        />
      </div>
      <Button type="button" variant="outline" onClick={() => navigate('/expenses', { state: { add: true } })} className="h-14 w-full rounded-2xl text-lg font-semibold">
        <Plus className="mr-2 h-5 w-5" />
        Add expense
      </Button>

      {data?.lowStock?.length ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-amber-900">
            <AlertTriangle className="h-5 w-5" />
            Running low
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.lowStock.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => navigate('/products', { state: { open: p.id } })} className="flex w-full items-center gap-3 rounded-xl bg-white p-2 text-left hover:ring-2 hover:ring-amber-300">
                  <ProductPicture product={p} className="h-12 w-12 shrink-0 rounded-lg border" iconClass="h-5 w-5" />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                  <span className={`shrink-0 text-sm font-bold ${p.quantity <= 0 ? 'text-red-700' : 'text-amber-800'}`}>
                    {p.quantity <= 0 ? 'Out of stock' : `${p.quantity} left`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data && data.salesWithoutCost > 0 ? (
        <p className="text-sm text-muted-foreground">
          Profit counts {formatAmount(data.salesWithoutCost)} of sales whose products have no cost entered. Add what they cost you in Products for a truer profit.
        </p>
      ) : null}
    </div>
  );
}
