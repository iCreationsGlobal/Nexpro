import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import { Calendar, Check, ChevronRight, Loader2, Plus, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { Empty, PageTitle, PeriodTabs, Spinner } from '@/components/simple/bits';
import { call } from '@/lib/api';
import { cleanMoney, formatAmount } from '@/lib/format';
import { periodFor } from '@/lib/periods';
import { useLoad } from '@/lib/useLoad';
import { cn } from '@/lib/utils';

/** Picture tiles for common shop expenses, from Simple Mode; "Other" asks what it was. */
const CATEGORIES = [
  { key: 'Stock', emoji: '📦', tile: 'bg-emerald-50 border-emerald-200', selected: 'ring-emerald-600' },
  { key: 'Transport', emoji: '🚐', tile: 'bg-sky-50 border-sky-200', selected: 'ring-sky-600' },
  { key: 'Electricity', emoji: '💡', tile: 'bg-amber-50 border-amber-200', selected: 'ring-amber-500' },
  { key: 'Rent', emoji: '🏠', tile: 'bg-rose-50 border-rose-200', selected: 'ring-rose-500' },
  { key: 'Food', emoji: '🍗', tile: 'bg-orange-50 border-orange-200', selected: 'ring-orange-500' },
  { key: 'Other', emoji: '•••', tile: 'bg-violet-50 border-violet-200', selected: 'ring-violet-600' },
];
const OTHER = 'Other';
const tileFor = (category) => {
  if (!category) return null;
  const match = CATEGORIES.find((c) => c.key !== OTHER && c.key.toLowerCase() === String(category).toLowerCase());
  return match ? match.key : OTHER;
};

/** Simple Mode's expenses page: Add expense, the period's total and the list. */
export default function ExpensesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [period, setPeriod] = useState('today');
  const [editing, setEditing] = useState(null);
  const range = periodFor(period).range();
  const { data, loading, reload } = useLoad('expenses.list', range, `${range.fromDate}:${range.toDate}`);
  const expenses = data?.expenses || [];

  // "Add expense" on the dashboard opens the form straight away.
  useEffect(() => {
    if (location.state?.add) {
      setEditing('new');
      navigate('.', { replace: true, state: null });
    }
  }, [location.state, navigate]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <PageTitle>Expenses</PageTitle>
      <Button type="button" variant="brand" onClick={() => setEditing('new')} className="h-20 w-full rounded-2xl text-2xl font-bold">
        <Plus className="mr-3 h-7 w-7" />
        Add expense
      </Button>
      <PeriodTabs value={period} onChange={setPeriod} />
      <div className="rounded-2xl border border-border bg-card p-5">
        <p className="text-base text-muted-foreground">
          {loading && !data ? 'Loading…' : `${data?.count || 0} ${data?.count === 1 ? 'expense' : 'expenses'} ${periodFor(period).summary}`}
        </p>
        <p className="mt-1 text-3xl font-bold tracking-tight">{formatAmount(data?.total || 0)}</p>
      </div>
      {loading && !data ? <Spinner /> : expenses.length === 0 ? (
        <Empty>No expenses {periodFor(period).summary} yet. Tap Add expense to record one.</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {expenses.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setEditing(e)} className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-muted/60">
                <span className="text-3xl" aria-hidden>{CATEGORIES.find((c) => c.key === tileFor(e.category))?.emoji}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-medium">{e.category}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{dayjs(e.expenseDate).format('D MMM YYYY')}</p>
                </div>
                <p className="text-lg font-bold">{formatAmount(e.amount)}</p>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ExpenseForm
        open={Boolean(editing)}
        expense={editing === 'new' ? null : editing}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); reload(); }}
      />
    </div>
  );
}

/** Simple Mode's expense form: pick a picture, type the amount, save. */
function ExpenseForm({ open, expense, onClose, onSaved }) {
  const toast = useToast();
  const [tile, setTile] = useState(null);
  const [otherText, setOtherText] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const amountRef = useRef(null);
  const otherRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const key = tileFor(expense?.category);
    setTile(key);
    setOtherText(key === OTHER ? String(expense?.category || '') : '');
    setAmount(expense ? String(expense.amount) : '');
    setDate(expense?.expenseDate || dayjs().format('YYYY-MM-DD'));
    setError('');
  }, [open, expense]);

  const choose = (key) => {
    setTile(key);
    setError('');
    setTimeout(() => (key === OTHER ? otherRef.current : amountRef.current)?.focus(), 0);
  };

  const save = async () => {
    const category = tile === OTHER ? otherText.trim() : tile;
    if (!tile) return setError('Tap what you spent money on.');
    if (!category) return setError('Type what you spent money on.');
    if (!(Number(amount) > 0)) return setError('Enter the amount you spent.');
    setSaving(true);
    try {
      await call('expenses.save', { id: expense?.id, category, amount: Number(amount), expenseDate: date });
      toast.success(expense ? 'Expense saved.' : 'Expense added.');
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  const remove = async () => {
    try {
      await call('expenses.remove', { id: expense.id });
      toast.success('Expense removed.');
      onSaved();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[min(92vw,48rem)] gap-5">
        <div className="flex items-center gap-3 pr-8">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
            <Wallet className="h-7 w-7" />
          </span>
          <DialogTitle className="text-3xl">{expense ? 'Edit Expense' : 'Add Expense'}</DialogTitle>
        </div>
        <DialogDescription className="sr-only">Pick what you spent money on, enter the amount and save.</DialogDescription>
        <p className="text-xl font-semibold">What did you spend money on?</p>
        <div className="grid grid-cols-3 gap-4" role="radiogroup" aria-label="What did you spend money on?">
          {CATEGORIES.map((c) => {
            const active = tile === c.key;
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => choose(c.key)}
                className={cn('relative flex min-h-36 flex-col items-center justify-center gap-3 rounded-2xl border px-4 py-5 transition-shadow', c.tile, active ? `ring-4 ${c.selected}` : 'hover:shadow-md')}
              >
                <span aria-hidden className={cn('leading-none', c.key === OTHER ? 'text-4xl font-black tracking-widest text-violet-800' : 'text-6xl')}>{c.emoji}</span>
                <span className="text-xl font-bold">{c.key}</span>
                {active ? (
                  <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-4 w-4" /></span>
                ) : null}
              </button>
            );
          })}
        </div>
        {tile === OTHER ? (
          <label className="block">
            <span className="text-base font-semibold">What was it?</span>
            <input
              ref={otherRef}
              value={otherText}
              onChange={(e) => { setOtherText(e.target.value); setError(''); }}
              placeholder="e.g. Phone credit"
              maxLength={60}
              className="mt-2 h-14 w-full rounded-2xl border border-violet-200 bg-violet-50 px-5 text-lg outline-none focus:ring-2 focus:ring-violet-500"
            />
          </label>
        ) : null}
        <div className="grid grid-cols-2 gap-5">
          <label className="block">
            <span className="text-base font-semibold">Amount</span>
            <span className="mt-2 flex h-20 items-center gap-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-5 focus-within:ring-2 focus-within:ring-emerald-600">
              <span className="text-3xl font-bold text-emerald-800">₵</span>
              <input
                ref={amountRef}
                inputMode="decimal"
                value={amount}
                onChange={(e) => { setAmount(cleanMoney(e.target.value)); setError(''); }}
                onKeyDown={(e) => e.key === 'Enter' && save()}
                placeholder="0.00"
                aria-label="Amount"
                className="w-full min-w-0 bg-transparent text-4xl font-bold text-emerald-900 outline-none placeholder:text-emerald-800/40"
              />
            </span>
          </label>
          <label className="block">
            <span className="text-base font-semibold">Date</span>
            <span className="mt-2 flex h-20 items-center gap-3 rounded-2xl border-2 border-sky-200 bg-sky-50 px-5 focus-within:ring-2 focus-within:ring-sky-600">
              <Calendar className="h-7 w-7 shrink-0 text-sky-700" />
              <input
                type="date"
                value={date}
                max={dayjs().format('YYYY-MM-DD')}
                onChange={(e) => setDate(e.target.value || dayjs().format('YYYY-MM-DD'))}
                aria-label="Date"
                className="w-full min-w-0 bg-transparent text-xl font-semibold text-sky-900 outline-none"
              />
            </span>
          </label>
        </div>
        {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
        <Button type="button" onClick={save} disabled={saving} className="h-20 w-full rounded-2xl bg-emerald-700 text-2xl font-bold text-white hover:bg-emerald-800">
          {saving ? <Loader2 className="mr-3 h-8 w-8 animate-spin" /> : (
            <span className="mr-3 flex h-10 w-10 items-center justify-center rounded-full bg-white text-emerald-700"><Check className="h-6 w-6" /></span>
          )}
          Save Expense
        </Button>
        {expense ? (
          <button type="button" onClick={remove} disabled={saving} className="mx-auto block py-2 text-base font-semibold text-red-700 underline-offset-4 hover:underline">
            Remove this expense
          </button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
