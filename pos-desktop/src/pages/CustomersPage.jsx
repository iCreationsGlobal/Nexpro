import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { Banknote, ChevronRight, CreditCard, Mail, Phone, Search, Smartphone, User, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { Empty, Field, PageTitle, Spinner, inputClass } from '@/components/simple/bits';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import { METHOD_LABELS, cleanMoney, formatAmount, receiptNumber } from '@/lib/format';
import { useLoad } from '@/lib/useLoad';
import { cn } from '@/lib/utils';
import { SaleDialog } from './SalesPage';

const digits = (text) => String(text || '').replace(/\D/g, '');

/**
 * Simple Mode's customers page: a big Add customer button, search, and a list where those who
 * owe show the amount. Opening one shows what they owe, Record payment, and what they bought.
 */
export default function CustomersPage() {
  const { data, loading, reload } = useLoad('customers.list', { owingFirst: true });
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null);
  const list = useMemo(() => data || [], [data]);
  const owingTotal = list.reduce((sum, c) => sum + (c.balance > 0 ? c.balance : 0), 0);

  const shown = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const typed = digits(search).replace(/^0+/, '');
    return list.filter((c) => (typed.length >= 3 && digits(c.phone).includes(typed))
      || terms.every((t) => `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(t)));
  }, [list, search]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <PageTitle>Customers</PageTitle>
      <Button type="button" variant="brand" onClick={() => setOpen('new')} className="h-20 w-full rounded-2xl text-2xl font-bold">
        <UserPlus className="mr-3 h-7 w-7" />
        Add customer
      </Button>
      {owingTotal > 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-base font-semibold text-amber-800">Customers owe you</p>
          <p className="text-3xl font-bold text-amber-950">{formatAmount(owingTotal)}</p>
        </div>
      ) : null}
      <label className="flex h-14 items-center gap-3 rounded-2xl border border-border bg-card px-4 focus-within:ring-2 focus-within:ring-brand">
        <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or phone" aria-label="Search customers" className={inputClass} />
      </label>
      <p className="text-base text-muted-foreground">
        {loading && !data ? 'Loading…' : `${shown.length} ${shown.length === 1 ? 'customer' : 'customers'}${search.trim() ? ' found' : ''}`}
      </p>
      {loading && !data ? <Spinner /> : shown.length === 0 ? (
        <Empty>{search.trim() ? 'No customer matches that search.' : 'No customers yet. Tap Add customer to add one.'}</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setOpen(c.id)} className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-muted/60">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-base font-bold" aria-hidden>
                  {c.name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-medium">{c.name}</p>
                  <p className="mt-0.5 truncate text-sm text-muted-foreground">{c.phone || c.email || 'No phone'}</p>
                </div>
                {c.balance > 0 ? (
                  <div className="text-right">
                    <p className="text-xs font-semibold uppercase text-amber-700">Owes</p>
                    <p className="font-bold text-amber-800">{formatAmount(c.balance)}</p>
                  </div>
                ) : null}
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <CustomerDialog id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}

const PAY_METHODS = [
  { id: 'cash', Icon: Banknote },
  { id: 'mobile_money', Icon: Smartphone },
  { id: 'card', Icon: CreditCard },
];

/** Add or open a customer: what they owe, Record payment, details, and their sales. */
function CustomerDialog({ id, onClose, onChanged }) {
  const { isOwner } = useApp();
  const toast = useToast();
  const isNew = id === 'new';
  const { data: customer, reload } = useLoad(id && !isNew ? 'customers.get' : null, { id }, id || '');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [paying, setPaying] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [saleId, setSaleId] = useState(null);
  const shown = customer?.id === id ? customer : null;

  useEffect(() => {
    if (!id) return;
    setError('');
    setPaying(false);
    setAmount('');
    setMethod('cash');
    if (isNew) {
      setName('');
      setPhone('');
      setEmail('');
    }
  }, [id, isNew]);

  useEffect(() => {
    if (!shown) return;
    setName(shown.name);
    setPhone(shown.phone);
    setEmail(shown.email);
  }, [shown]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await call('customers.save', { id: isNew ? undefined : id, name, phone, email });
      toast.success(isNew ? 'Customer added.' : 'Saved.');
      onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const recordPayment = async () => {
    setSaving(true);
    setError('');
    try {
      const result = await call('customers.recordPayment', { customerId: id, amount: Number(amount), method });
      toast.success(result.balance > 0 ? `Payment recorded. They still owe ${formatAmount(result.balance)}.` : 'Payment recorded. They owe nothing now.');
      setPaying(false);
      setAmount('');
      reload();
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await call('customers.remove', { id });
      toast.success('Customer removed.');
      onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    }
  };

  const owes = shown?.balance || 0;

  return (
    <>
      <Dialog open={Boolean(id)} onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="w-[min(92vw,40rem)]">
          <DialogTitle>{isNew ? 'Add Customer' : shown?.name || 'Customer'}</DialogTitle>
          <DialogDescription className="sr-only">Customer name, phone, what they owe and what they bought.</DialogDescription>
          {!isNew && !shown ? <Spinner /> : (
            <div className="space-y-5">
              {!isNew && owes > 0 ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold uppercase text-amber-700">Owes you</p>
                      <p className="text-3xl font-bold text-amber-900">{formatAmount(owes)}</p>
                    </div>
                    {!paying ? (
                      <Button type="button" variant="brand" onClick={() => { setPaying(true); setAmount(String(owes)); }} className="h-14 rounded-2xl px-5 text-lg font-bold">
                        Record payment
                      </Button>
                    ) : null}
                  </div>
                  {paying ? (
                    <div className="mt-4 space-y-3">
                      <label className="flex h-14 items-center gap-2 rounded-2xl border-2 border-amber-300 bg-white px-4 focus-within:border-brand">
                        <span className="text-2xl font-bold text-muted-foreground">₵</span>
                        <input
                          autoFocus
                          inputMode="decimal"
                          value={amount}
                          onChange={(e) => { setAmount(cleanMoney(e.target.value)); setError(''); }}
                          onKeyDown={(e) => e.key === 'Enter' && recordPayment()}
                          aria-label="Amount paid"
                          className="w-full bg-transparent text-2xl font-bold outline-none"
                        />
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {PAY_METHODS.map(({ id: key, Icon }) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setMethod(key)}
                            className={cn('flex h-16 flex-col items-center justify-center gap-1 rounded-xl text-sm font-semibold', method === key ? 'bg-brand text-white' : 'bg-white text-brand')}
                          >
                            <Icon className="h-6 w-6" />
                            {METHOD_LABELS[key]}
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-3">
                        <Button variant="outline" onClick={() => setPaying(false)} className="h-12 flex-1 rounded-xl">Cancel</Button>
                        <Button variant="brand" loading={saving} onClick={recordPayment} className="h-12 flex-[2] rounded-xl text-base font-bold">Save payment</Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!isNew && owes < 0 ? (
                <p className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-lg font-semibold text-sky-900">
                  You owe {shown.name} {formatAmount(-owes)} (a sale they paid for was voided).
                </p>
              ) : null}

              <Field label="Name" icon={User}>
                <input autoFocus={isNew} value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="e.g. Ama Mensah" className={inputClass} />
              </Field>
              <Field label="Phone" icon={Phone}>
                <input value={phone} onChange={(e) => { setPhone(e.target.value); setError(''); }} placeholder="e.g. 024 123 4567" className={inputClass} />
              </Field>
              <Field label="Email (optional)" icon={Mail}>
                <input value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} placeholder="e.g. ama@gmail.com" className={inputClass} />
              </Field>
              {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
              <Button type="button" variant="brand" loading={saving && !paying} onClick={save} className="h-16 w-full rounded-2xl text-xl font-bold">
                {isNew ? 'Save customer' : 'Save changes'}
              </Button>

              {!isNew && (shown.sales.length || shown.payments.length) ? (
                <div className="space-y-2">
                  <p className="text-lg font-semibold">History</p>
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
                    {[
                      ...shown.sales.map((s) => ({ ...s, type: 'sale' })),
                      ...shown.payments.map((p) => ({ ...p, type: 'payment' })),
                    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((row) => (row.type === 'sale' ? (
                      <li key={row.id}>
                        <button type="button" onClick={() => setSaleId(row.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/60">
                          <span>
                            <span className="block font-medium">Bought {receiptNumber(row.number)}</span>
                            <span className="text-sm text-muted-foreground">{dayjs(row.createdAt).format('D MMM YYYY')} · {METHOD_LABELS[row.paymentMethod]}</span>
                          </span>
                          <span className={cn('font-semibold', row.voided && 'text-muted-foreground line-through')}>{formatAmount(row.total)}</span>
                        </button>
                      </li>
                    ) : (
                      <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <span>
                          <span className="block font-medium text-emerald-800">Paid back</span>
                          <span className="text-sm text-muted-foreground">{dayjs(row.createdAt).format('D MMM YYYY')} · {METHOD_LABELS[row.method]}</span>
                        </span>
                        <span className="font-semibold text-emerald-800">−{formatAmount(row.amount)}</span>
                      </li>
                    )))}
                  </ul>
                </div>
              ) : null}

              {!isNew && isOwner ? (
                <button type="button" onClick={remove} className="mx-auto block py-2 text-base font-semibold text-red-700 underline-offset-4 hover:underline">
                  Remove this customer
                </button>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <SaleDialog saleId={saleId} onClose={() => setSaleId(null)} onChanged={() => { reload(); onChanged(); }} />
    </>
  );
}
