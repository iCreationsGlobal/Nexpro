import { useState } from 'react';
import { Loader2, Package } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatAmount } from '@/lib/format';
import { PERIODS } from '@/lib/periods';

/** Today / This week / This month (/ Last month) switch, as on every Simple Mode page. */
export function PeriodTabs({ value, onChange, withLastMonth = false }) {
  const list = withLastMonth ? PERIODS : PERIODS.slice(0, 3);
  return (
    <div className={cn('grid gap-2 rounded-xl bg-muted p-1', withLastMonth ? 'grid-cols-4' : 'grid-cols-3')} role="tablist" aria-label="Period">
      {list.map((p) => (
        <button
          key={p.key}
          type="button"
          role="tab"
          aria-selected={p.key === value}
          onClick={() => onChange(p.key)}
          className={cn(
            'rounded-lg px-3 py-2.5 text-base font-medium transition-colors',
            p.key === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** Revenue / Expenses / Profit card from Simple Mode's dashboard. */
export function StatCard({ label, value, icon: Icon, tone, loading, children }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <p className="text-base font-medium text-muted-foreground">{label}</p>
        <span className={cn('flex h-10 w-10 items-center justify-center rounded-full', tone.iconBg)}>
          <Icon className={cn('h-5 w-5', tone.icon)} />
        </span>
      </div>
      <p className={cn('mt-3 text-3xl font-bold tracking-tight', tone.value)}>
        {loading ? <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /> : formatAmount(value)}
      </p>
      {children}
    </div>
  );
}

export const TONES = {
  green: { iconBg: 'bg-emerald-100', icon: 'text-emerald-700', value: 'text-foreground' },
  amber: { iconBg: 'bg-amber-100', icon: 'text-amber-700', value: 'text-foreground' },
  profit: { iconBg: 'bg-emerald-100', icon: 'text-emerald-700', value: 'text-emerald-700' },
  loss: { iconBg: 'bg-red-100', icon: 'text-red-700', value: 'text-red-700' },
};

/** A product's photo, or a box icon. */
export function ProductPicture({ product, className = '', iconClass = 'h-8 w-8' }) {
  const [failed, setFailed] = useState(false);
  const url = product?.imageUrl;
  return (
    <span className={cn('flex items-center justify-center overflow-hidden bg-white', className)}>
      {url && !failed
        ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
        : <Package className={cn('text-slate-400', iconClass)} />}
    </span>
  );
}

export function PageTitle({ children, action = null }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-3xl font-semibold text-foreground">{children}</h1>
      {action}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-10 text-muted-foreground" role="status">
      <Loader2 className="h-6 w-6 animate-spin" />
    </div>
  );
}

export function Empty({ children }) {
  return <p className="rounded-2xl border border-dashed border-border p-8 text-center text-muted-foreground">{children}</p>;
}

/** Text box with an icon, Simple Mode's tall rounded style. */
export function Field({ label, icon: Icon, hint, children, className }) {
  return (
    <label className={cn('block', className)}>
      <span className="text-base font-semibold">{label}</span>
      <span className="mt-2 flex h-16 items-center gap-3 rounded-2xl border-2 border-border bg-card px-5 focus-within:ring-2 focus-within:ring-brand">
        {Icon ? <Icon className="h-6 w-6 shrink-0 text-muted-foreground" /> : null}
        {children}
      </span>
      {hint ? <span className="mt-1 block text-sm text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export const inputClass = 'h-full w-full min-w-0 bg-transparent text-lg outline-none';

/** Money box with the ₵ sign. */
export function MoneyField({ label, value, onChange, hint, autoFocus, onEnter }) {
  return (
    <label className="block">
      <span className="text-base font-semibold">{label}</span>
      <span className="mt-2 flex h-16 items-center gap-2 rounded-2xl border-2 border-border bg-card px-5 focus-within:ring-2 focus-within:ring-brand">
        <span className="text-2xl font-bold text-muted-foreground">₵</span>
        <input
          inputMode="decimal"
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }}
          placeholder="0.00"
          aria-label={label}
          className="h-full w-full min-w-0 bg-transparent text-2xl font-bold outline-none"
        />
      </span>
      {hint ? <span className="mt-1 block text-sm text-muted-foreground">{hint}</span> : null}
    </label>
  );
}
