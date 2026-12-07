import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Banknote, Calculator, CheckCircle2, Clock, CreditCard, Loader2, Minus, Plus, Printer,
  Search, ShoppingCart, Smartphone, Trash2, UserRound, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import NumberPadModal from '@/components/simple/NumberPadModal';
import { ProductPicture } from '@/components/simple/bits';
import CustomerPicker from '@/components/CustomerPicker';
import { useApp } from '@/context/AppContext';
import { useCart } from '@/context/CartContext';
import { call } from '@/lib/api';
import { cleanMoney, formatAmount, receiptNumber } from '@/lib/format';
import { useLoad } from '@/lib/useLoad';
import { cn } from '@/lib/utils';

const codesOf = (p) => [p.barcode, p.sku].filter(Boolean).map((c) => String(c).toLowerCase());
/** What a scanner sends: one word with a digit in it. */
const looksLikeCode = (text) => !/\s/.test(text) && /\d/.test(text);
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * A USB barcode scanner types the code fast and presses Enter. When the search box does not have
 * the keyboard (a button was just tapped), this catches the code anyway.
 */
function useBarcodeScanner(enabled, onCode) {
  useEffect(() => {
    if (!enabled) return undefined;
    let buffer = '';
    let last = 0;
    const onKey = (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable) return;
      const now = Date.now();
      if (now - last > 80) buffer = '';
      last = now;
      if (e.key === 'Enter') {
        if (buffer.length >= 3) {
          e.preventDefault();
          onCode(buffer);
        }
        buffer = '';
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, onCode]);
}

/**
 * Sell: Simple Mode's till. Pictures to tap, a search box the barcode scanner types into, the cart
 * on the right and one big Take Payment button. Then Charge (how they pay) and Done.
 */
export default function SellPage() {
  const { licence } = useApp();
  const toast = useToast();
  const cart = useCart();
  const products = useLoad('products.list');
  const settings = useLoad('settings.get');
  const [search, setSearch] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [stage, setStage] = useState('cart');
  const [doneSale, setDoneSale] = useState(null);
  const searchRef = useRef(null);
  const list = useMemo(() => products.data || [], [products.data]);
  const canSell = Boolean(licence?.canSell);

  const focusSearch = useCallback(() => setTimeout(() => searchRef.current?.focus(), 0), []);
  useEffect(() => { if (stage === 'cart') focusSearch(); }, [stage, focusSearch]);

  const text = search.trim();
  const shown = useMemo(() => {
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return list;
    return list.filter((p) => {
      const words = `${p.name} ${codesOf(p).join(' ')} ${p.category || ''}`.toLowerCase();
      return terms.every((t) => words.includes(t));
    });
  }, [list, text]);

  const quantities = useMemo(() => {
    const result = {};
    cart.items.forEach((item) => { if (item.productId) result[item.productId] = (result[item.productId] || 0) + item.quantity; });
    return result;
  }, [cart.items]);

  const add = useCallback((product) => {
    const problem = cart.addProduct(product);
    if (problem) toast.error(problem);
    focusSearch();
  }, [cart, toast, focusSearch]);

  const lookUpCode = useCallback(async (code) => {
    const wanted = String(code).trim().toLowerCase();
    const product = list.find((p) => codesOf(p).includes(wanted))
      || await call('products.findByCode', { code: String(code).trim() }).catch(() => null);
    setSearch('');
    if (product) add(product);
    else toast.error(`No product has the barcode ${code}.`);
  }, [list, add, toast]);

  useBarcodeScanner(stage === 'cart' && !quickOpen && !pickerOpen && !confirmClear, lookUpCode);

  const onSearchKey = (e) => {
    if (e.key !== 'Enter' || !text) return;
    e.preventDefault();
    const exact = list.filter((p) => codesOf(p).includes(text.toLowerCase()));
    if (exact.length === 1) {
      add(exact[0]);
      setSearch('');
    } else if (looksLikeCode(text)) {
      lookUpCode(text);
    } else if (shown.length === 1) {
      add(shown[0]);
      setSearch('');
    }
  };

  const takePayment = useCallback(() => {
    if (!cart.items.length || !canSell) return;
    setStage('charge');
  }, [cart.items.length, canSell]);

  // F9 takes payment from anywhere on the Sell screen.
  useEffect(() => {
    if (stage !== 'cart') return undefined;
    const onKey = (e) => {
      if (e.key === 'F9') { e.preventDefault(); takePayment(); }
      if (e.key === 'F2') { e.preventDefault(); focusSearch(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stage, takePayment, focusSearch]);

  const onSold = (sale) => {
    cart.clear();
    setDoneSale(sale);
    setStage('done');
    products.reload().then((fresh) => fresh && cart.refreshStock(fresh));
  };

  const newSale = () => {
    setDoneSale(null);
    setStage('cart');
  };

  if (stage === 'charge') return <ChargePanel onBack={() => setStage('cart')} onSold={onSold} />;
  if (stage === 'done' && doneSale) {
    return <DonePanel sale={doneSale} autoPrint={Boolean(settings.data?.printer?.autoPrint)} onNew={newSale} />;
  }

  return (
    <div className="flex min-h-0 flex-1 gap-4 bg-muted/30 p-4">
      <section aria-label="Products" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div className="flex gap-3">
          <label className="flex h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl border-2 border-border bg-card px-4 focus-within:border-brand">
            <Search className="h-6 w-6 shrink-0 text-muted-foreground" />
            <input
              ref={searchRef}
              aria-label="Find a product"
              placeholder="Find a product or scan a barcode"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={onSearchKey}
              className="h-full w-full bg-transparent text-lg outline-none"
            />
            {search ? (
              <button type="button" aria-label="Clear search" onClick={() => { setSearch(''); focusSearch(); }} className="text-muted-foreground hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            ) : null}
          </label>
          <Button type="button" variant="outline" onClick={() => setQuickOpen(true)} className="h-14 gap-2 rounded-2xl border-2 bg-brand-soft px-5 text-base font-semibold text-brand">
            <Calculator className="h-6 w-6" />
            Quick sale
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {products.loading && !list.length ? (
            <div role="status" className="flex justify-center gap-2 p-10 text-muted-foreground"><Loader2 className="animate-spin" />Loading products…</div>
          ) : products.error ? (
            <div role="alert" className="p-6 text-center">
              <p>Could not load products.</p>
              <Button onClick={() => products.reload()} variant="outline" className="mt-3">Try again</Button>
            </div>
          ) : shown.length === 0 ? (
            <p className="p-8 text-center text-lg text-muted-foreground">
              {list.length ? 'No product matches that.' : 'No products yet. The owner adds them in Products. Quick sale works without them.'}
            </p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
              {shown.map((p) => {
                const out = p.trackStock && p.quantity <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={out}
                    onClick={() => add(p)}
                    aria-label={`Add ${p.name} to the sale`}
                    className="relative flex flex-col overflow-hidden rounded-2xl border-2 border-transparent bg-card text-left shadow-sm transition hover:border-brand focus-visible:border-brand focus-visible:outline-none active:scale-[0.98] disabled:opacity-40"
                  >
                    <ProductPicture product={p} className="aspect-[4/3] w-full bg-gray-100" iconClass="h-10 w-10" />
                    <span className="flex flex-1 flex-col gap-1 p-3">
                      <span className="line-clamp-2 text-base font-semibold leading-snug">{p.name}</span>
                      <span className="mt-auto text-xl font-bold text-brand">{formatAmount(p.sellingPrice)}</span>
                      {out ? <span className="text-sm font-semibold text-red-700">Out of stock</span> : null}
                    </span>
                    {quantities[p.id] > 0 ? (
                      <span className="absolute right-2 top-2 rounded-full bg-brand px-2.5 py-0.5 text-base font-bold text-white shadow">{quantities[p.id]}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section aria-label="Cart" className="flex min-h-0 w-[min(40%,440px)] shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex shrink-0 items-center justify-between gap-2 bg-green-50 p-4 text-green-950">
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <ShoppingCart className="h-8 w-8" />
            Cart
            <span className="rounded-full bg-green-100 px-3 text-lg" aria-live="polite">{cart.count}</span>
          </h2>
          <Button variant="ghost" disabled={!cart.items.length} onClick={() => setConfirmClear(true)} className="h-12 gap-2 text-red-700">
            <Trash2 className="h-6 w-6" />
            Clear all
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          {!cart.items.length ? (
            <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
              <ShoppingCart className="h-16 w-16" />
              <p className="text-lg">Tap a product or scan a barcode</p>
            </div>
          ) : cart.items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 border-b py-3">
              <ProductPicture product={item} className="h-16 w-14 shrink-0 rounded-xl border bg-white" iconClass="h-6 w-6" />
              <div className="min-w-0 flex-1">
                <p className="break-words text-lg font-semibold leading-snug">{item.name}</p>
                <p className="text-sm text-muted-foreground">{formatAmount(item.unitPrice)} each</p>
                <div className="mt-2 flex items-center gap-2">
                  <Button
                    variant="outline"
                    className="h-11 w-11 border-red-200 p-0 text-red-700"
                    aria-label={`One less ${item.name}`}
                    onClick={() => { const p = cart.setQuantity(item.id, item.quantity - 1); if (p) toast.error(p); }}
                  >
                    {item.quantity === 1 ? <Trash2 className="h-5 w-5" /> : <Minus className="h-6 w-6" />}
                  </Button>
                  <span className="min-w-10 text-center text-xl font-bold">{item.quantity}</span>
                  <Button
                    className="h-11 w-11 bg-brand p-0 hover:bg-brand-dark"
                    aria-label={`One more ${item.name}`}
                    onClick={() => { const p = cart.setQuantity(item.id, item.quantity + 1); if (p) toast.error(p); }}
                  >
                    <Plus className="h-6 w-6" />
                  </Button>
                  <span className="ml-auto text-lg font-bold">{formatAmount(item.unitPrice * item.quantity)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="shrink-0 space-y-3 border-t bg-card p-3">
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setPickerOpen(true)} className="h-12 flex-1 justify-start gap-3 text-base">
              <UserRound className="h-6 w-6" />
              <span className="truncate">{cart.customer?.name || 'Customer (optional)'}</span>
            </Button>
            {cart.customer ? (
              <Button variant="ghost" aria-label="Remove customer" onClick={() => cart.setCustomer(null)} className="h-12 w-12 p-0">
                <X className="h-5 w-5" />
              </Button>
            ) : null}
          </div>
          <button
            type="button"
            disabled={!cart.items.length || !canSell}
            onClick={takePayment}
            className="flex w-full flex-col items-center rounded-2xl bg-brand py-4 transition hover:bg-brand-dark disabled:opacity-40"
          >
            <span className="text-sm font-semibold tracking-wide text-brand-lime">TAKE PAYMENT · F9</span>
            <span className="text-[34px] font-bold leading-tight text-white">{formatAmount(cart.total)}</span>
          </button>
          {!canSell ? (
            <p className="text-center text-sm font-semibold text-red-700">
              {licence?.clockProblem ? "Selling is stopped: fix this computer's date." : 'Selling is stopped: renew the licence.'}
            </p>
          ) : null}
        </div>
      </section>

      <NumberPadModal
        open={quickOpen}
        title="Quick sale amount"
        money
        onConfirm={(amount) => { cart.addQuickSale(amount); setQuickOpen(false); focusSearch(); }}
        onCancel={() => { setQuickOpen(false); focusSearch(); }}
      />
      <CustomerPicker open={pickerOpen} onOpenChange={(open) => { setPickerOpen(open); if (!open) focusSearch(); }} onPick={cart.setCustomer} />
      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent className="w-[min(92vw,28rem)]">
          <DialogTitle>Remove everything from this sale?</DialogTitle>
          <DialogDescription className="sr-only">Clears the cart.</DialogDescription>
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setConfirmClear(false)} className="h-14 flex-1 rounded-2xl text-lg">Keep items</Button>
            <Button variant="destructive" onClick={() => { cart.clear(); setConfirmClear(false); focusSearch(); }} className="h-14 flex-1 rounded-2xl text-lg">Clear all</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const METHODS = [
  { id: 'cash', label: 'Cash', Icon: Banknote },
  { id: 'mobile_money', label: 'Mobile Money', Icon: Smartphone },
  { id: 'card', label: 'Card', Icon: CreditCard },
  { id: 'pay_later', label: 'Pay later', Icon: Clock },
];

/** Notes a customer might hand over for this total: the exact amount, then round amounts above it. */
function cashSuggestions(total) {
  const result = [total];
  for (const step of [5, 10, 20, 50, 100, 200]) {
    const up = Math.ceil(total / step) * step;
    if (up > total && !result.includes(up)) result.push(up);
    if (result.length >= 5) break;
  }
  return result;
}

/**
 * Charge: Simple Mode's charge screen. Big total, how they pay as big icons, one giant CHARGE.
 * Cash can take what the customer gave and shows the change. Pay later needs a customer.
 */
function ChargePanel({ onBack, onSold }) {
  const cart = useCart();
  const [method, setMethod] = useState('cash');
  const [given, setGiven] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = cart.total;
  const givenNumber = given === '' ? null : Number(given);
  const change = method === 'cash' && givenNumber != null ? round2(givenNumber - total) : null;
  const tooLittle = change != null && change < 0;

  const charge = useCallback(async () => {
    if (busy) return;
    if (method === 'pay_later' && !cart.customer) {
      setPickerOpen(true);
      return;
    }
    if (tooLittle) {
      setError('The cash given is less than the total.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const sale = await call('sales.create', {
        items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice, name: i.name })),
        paymentMethod: method,
        customerId: cart.customer?.id || null,
        cashGiven: method === 'cash' && givenNumber != null ? givenNumber : null,
      });
      onSold(sale);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }, [busy, method, cart, tooLittle, givenNumber, onSold]);

  useEffect(() => {
    const onKey = (e) => {
      if (pickerOpen) return;
      if (e.key === 'Escape') onBack();
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        charge();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickerOpen, onBack, charge]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-white px-6 pb-8 pt-6">
      <Button type="button" variant="ghost" onClick={onBack} className="absolute left-4 top-4 h-12 gap-2 text-lg font-semibold text-brand">
        <ArrowLeft className="h-6 w-6" />
        Back to cart
      </Button>

      <p className="mt-10 text-lg font-medium text-muted-foreground">{cart.count} {cart.count === 1 ? 'item' : 'items'}</p>
      <p className="mb-8 text-[64px] font-bold leading-none text-black">{formatAmount(total)}</p>

      <div className="mb-8 flex gap-4">
        {METHODS.map(({ id, label, Icon }) => {
          const active = method === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => { setMethod(id); setError(''); if (id === 'pay_later' && !cart.customer) setPickerOpen(true); }}
              className={cn('flex h-28 w-32 flex-col items-center justify-center gap-2 rounded-2xl transition', active ? 'bg-brand' : 'bg-brand-soft hover:bg-green-100')}
            >
              <Icon size={36} color={active ? '#fff' : '#166534'} />
              <span className={cn('text-center text-base font-semibold', active ? 'text-white' : 'text-brand')}>{label}</span>
            </button>
          );
        })}
      </div>

      <div className="w-full max-w-xl space-y-4">
        {method === 'cash' ? (
          <div className="rounded-3xl border-2 border-border p-5">
            <label className="flex items-center gap-4">
              <span className="text-lg font-semibold">Customer gave</span>
              <span className="flex h-14 flex-1 items-center gap-2 rounded-2xl border-2 border-border px-4 focus-within:border-brand">
                <span className="text-2xl font-bold text-muted-foreground">₵</span>
                <input
                  autoFocus
                  inputMode="decimal"
                  value={given}
                  onChange={(e) => { setGiven(cleanMoney(e.target.value)); setError(''); }}
                  placeholder="optional"
                  aria-label="Cash the customer gave"
                  className="w-full bg-transparent text-2xl font-bold outline-none"
                />
              </span>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              {cashSuggestions(total).map((amount, i) => (
                <Button key={amount} type="button" variant="outline" onClick={() => setGiven(String(amount))} className="h-11 rounded-xl px-4 text-base font-semibold">
                  {i === 0 ? 'Exact' : formatAmount(amount)}
                </Button>
              ))}
            </div>
            {change != null ? (
              <p className={cn('mt-4 flex items-baseline justify-between text-2xl font-bold', tooLittle ? 'text-red-700' : 'text-brand')}>
                <span>{tooLittle ? 'Not enough' : 'Change'}</span>
                <span className="text-4xl">{formatAmount(Math.abs(change))}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        {method === 'pay_later' ? (
          <div className="rounded-3xl border-2 border-amber-200 bg-amber-50 p-5">
            {cart.customer ? (
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold uppercase text-amber-700">Pays later</p>
                  <p className="text-2xl font-bold text-amber-950">{cart.customer.name}</p>
                  <p className="text-base text-amber-900">
                    Will owe {formatAmount((cart.customer.balance || 0) + total)} after this sale
                  </p>
                </div>
                <Button type="button" variant="outline" onClick={() => setPickerOpen(true)} className="h-12 rounded-xl">Change</Button>
              </div>
            ) : (
              <Button type="button" variant="outline" onClick={() => setPickerOpen(true)} className="h-14 w-full rounded-2xl text-lg">
                <UserRound className="mr-2 h-6 w-6" />
                Pick who will pay later
              </Button>
            )}
          </div>
        ) : null}

        {method !== 'pay_later' && cart.customer ? (
          <p className="text-center text-base text-muted-foreground">Customer: <strong>{cart.customer.name}</strong></p>
        ) : null}

        {error ? <p role="alert" className="text-center text-lg font-semibold text-red-700">{error}</p> : null}
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={charge}
        className="mt-8 w-full max-w-xl rounded-3xl bg-brand py-6 text-3xl font-bold text-white transition hover:bg-brand-dark disabled:opacity-60"
      >
        {busy ? 'Charging…' : `CHARGE ${formatAmount(total)}`}
      </button>
      <p className="mt-2 text-sm text-muted-foreground">Press Enter to charge · Esc to go back</p>

      <CustomerPicker open={pickerOpen} onOpenChange={setPickerOpen} onPick={(c) => { cart.setCustomer(c); setError(''); }} />
    </div>
  );
}

/** Done: a big tick and the total, as in Simple Mode, plus the receipt and change. */
function DonePanel({ sale, autoPrint, onNew }) {
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  const [printed, setPrinted] = useState(autoPrint);
  const [owes, setOwes] = useState(null);
  const newRef = useRef(null);

  useEffect(() => {
    newRef.current?.focus();
    if (sale.paymentMethod === 'pay_later' && sale.customerId) {
      call('customers.get', { id: sale.customerId }).then((c) => setOwes(c.balance)).catch(() => {});
    }
  }, [sale]);

  const printReceipt = async () => {
    setPrinting(true);
    try {
      await call('sales.print', { id: sale.id });
      setPrinted(true);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setPrinting(false);
      newRef.current?.focus();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-white px-6">
      <CheckCircle2 size={120} color="#166534" strokeWidth={1.5} />
      <p className="mt-4 text-lg text-muted-foreground">Receipt {receiptNumber(sale.number)}</p>
      <p className="mt-2 text-6xl font-bold text-black">{formatAmount(sale.total)}</p>
      {sale.change != null && sale.change > 0 ? (
        <p className="mt-6 rounded-2xl bg-brand-soft px-8 py-4 text-center text-3xl font-bold text-brand">
          Give change: {formatAmount(sale.change)}
        </p>
      ) : null}
      {sale.paymentMethod === 'pay_later' ? (
        <p className="mt-6 rounded-2xl bg-amber-50 px-8 py-4 text-center text-2xl font-bold text-amber-900">
          {sale.customerName} {owes != null ? `now owes ${formatAmount(owes)}` : 'will pay later'}
        </p>
      ) : null}
      <div className="mt-10 flex w-full max-w-xl flex-col gap-3">
        <Button type="button" variant="outline" loading={printing} onClick={printReceipt} className="h-16 rounded-2xl text-xl font-semibold">
          {printing ? null : <Printer className="mr-2 h-6 w-6" />}
          {printed ? 'Print again' : 'Print receipt'}
        </Button>
        <Button ref={newRef} type="button" variant="brand" onClick={onNew} className="h-20 rounded-3xl text-2xl font-bold">
          New sale
        </Button>
      </div>
    </div>
  );
}
