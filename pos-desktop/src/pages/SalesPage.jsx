import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import { Ban, ChevronRight, Printer, ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { Empty, PageTitle, PeriodTabs, Spinner } from '@/components/simple/bits';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import { METHOD_LABELS, formatAmount, formatDateTime, receiptNumber } from '@/lib/format';
import { periodFor } from '@/lib/periods';
import { useLoad } from '@/lib/useLoad';

/**
 * Simple Mode's sales page: a big Sell button, the period's total and a plain list. Tapping a
 * sale shows its receipt, with Print and (owner only) Void. Cashiers see only their own sales.
 */
export default function SalesPage() {
  const navigate = useNavigate();
  const { isOwner } = useApp();
  const [period, setPeriod] = useState('today');
  const [openId, setOpenId] = useState(null);
  const range = periodFor(period).range();
  const { data, loading, reload } = useLoad('sales.list', range, `${range.fromDate}:${range.toDate}`);
  const sales = data?.sales || [];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <PageTitle>{isOwner ? 'Sales' : 'My sales'}</PageTitle>
      <Button type="button" variant="brand" onClick={() => navigate('/sell')} className="h-20 w-full rounded-2xl text-2xl font-bold">
        <ShoppingCart className="mr-3 h-7 w-7" />
        Sell
      </Button>
      <PeriodTabs value={period} onChange={setPeriod} />
      <div className="rounded-2xl border border-border bg-card p-5">
        <p className="text-base text-muted-foreground">
          {loading ? 'Loading…' : `${data?.count || 0} ${data?.count === 1 ? 'sale' : 'sales'} ${periodFor(period).summary}`}
        </p>
        <p className="mt-1 text-3xl font-bold tracking-tight">{formatAmount(data?.total || 0)}</p>
      </div>
      {loading && !data ? <Spinner /> : sales.length === 0 ? (
        <Empty>No sales {periodFor(period).summary} yet. Tap Sell to make one.</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {sales.map((sale) => (
            <li key={sale.id}>
              <button type="button" onClick={() => setOpenId(sale.id)} className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-medium">
                    {sale.customerName || 'Walk-in'}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">{receiptNumber(sale.number)}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {dayjs(sale.createdAt).format(period === 'today' ? 'h:mm A' : 'D MMM, h:mm A')}
                    {` · ${sale.itemCount} ${sale.itemCount === 1 ? 'item' : 'items'} · ${METHOD_LABELS[sale.paymentMethod]}`}
                    {isOwner ? ` · ${sale.staffName}` : ''}
                  </p>
                </div>
                <div className="text-right">
                  <p className={`text-lg font-bold ${sale.voided ? 'text-muted-foreground line-through' : ''}`}>{formatAmount(sale.total)}</p>
                  {sale.voided ? <p className="text-xs font-semibold uppercase text-red-700">Voided</p> : null}
                  {!sale.voided && sale.paymentMethod === 'pay_later' ? <p className="text-xs font-semibold text-amber-700">Pay later</p> : null}
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <SaleDialog saleId={openId} onClose={() => setOpenId(null)} onChanged={reload} />
    </div>
  );
}

/** One sale's receipt, with Print and, for the owner, Void. */
export function SaleDialog({ saleId, onClose, onChanged }) {
  const { isOwner } = useApp();
  const toast = useToast();
  const { data: sale, loading, error } = useLoad(saleId ? 'sales.get' : null, { id: saleId }, saleId || '');
  const [printing, setPrinting] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = saleId && sale?.id === saleId ? sale : null;

  const close = () => {
    setVoiding(false);
    setReason('');
    onClose();
  };

  const printIt = async () => {
    setPrinting(true);
    try {
      await call('sales.print', { id: saleId });
    } catch (e) {
      toast.error(e.message);
    } finally {
      setPrinting(false);
    }
  };

  const voidIt = async () => {
    setBusy(true);
    try {
      await call('sales.void', { id: saleId, reason });
      toast.success('Sale voided. The stock was put back.');
      onChanged?.();
      close();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(saleId)} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="w-[min(92vw,34rem)]">
        <DialogTitle>Receipt {shown ? receiptNumber(shown.number) : ''}</DialogTitle>
        <DialogDescription className="sr-only">The items and payment of this sale.</DialogDescription>
        {error && !shown ? <p className="text-lg text-red-700">{error.message}</p> : loading || !shown ? <Spinner /> : (
          <div className="space-y-4">
            <div className="text-base text-muted-foreground">
              <p>{formatDateTime(shown.createdAt)} · Served by {shown.staffName}</p>
              {shown.customerName ? <p>Customer: <span className="font-semibold text-foreground">{shown.customerName}</span></p> : null}
            </div>
            {shown.voided ? (
              <p className="rounded-2xl bg-red-50 p-3 text-base font-semibold text-red-800">
                Voided {formatDateTime(shown.voidedAt)}{shown.voidReason ? `: ${shown.voidReason}` : ''}
              </p>
            ) : null}
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {shown.items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block font-medium">{item.name}</span>
                    <span className="text-sm text-muted-foreground">{item.quantity} × {formatAmount(item.unitPrice)}</span>
                  </span>
                  <span className="font-semibold">{formatAmount(item.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 text-lg">
              <p className="flex justify-between text-2xl font-bold"><span>Total</span><span>{formatAmount(shown.total)}</span></p>
              <p className="flex justify-between"><span>Paid by</span><span>{METHOD_LABELS[shown.paymentMethod]}</span></p>
              {shown.cashGiven != null ? (
                <>
                  <p className="flex justify-between text-muted-foreground"><span>Cash given</span><span>{formatAmount(shown.cashGiven)}</span></p>
                  <p className="flex justify-between text-muted-foreground"><span>Change</span><span>{formatAmount(shown.change)}</span></p>
                </>
              ) : null}
            </div>
            {voiding ? (
              <div className="space-y-3 rounded-2xl border-2 border-red-200 bg-red-50 p-4">
                <p className="text-base font-semibold text-red-900">Void this sale? Its stock goes back, and it no longer counts in totals.</p>
                <input
                  autoFocus
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why? e.g. Customer returned it"
                  className="h-12 w-full rounded-xl border-2 border-red-200 bg-white px-4 text-base outline-none focus:border-red-400"
                />
                <div className="flex gap-3">
                  <Button variant="outline" onClick={() => setVoiding(false)} className="h-12 flex-1 rounded-xl">Keep it</Button>
                  <Button variant="destructive" loading={busy} onClick={voidIt} className="h-12 flex-1 rounded-xl">Void sale</Button>
                </div>
              </div>
            ) : (
              <div className="flex gap-3">
                <Button type="button" variant="outline" loading={printing} onClick={printIt} className="h-14 flex-1 rounded-2xl text-lg">
                  {printing ? null : <Printer className="mr-2 h-5 w-5" />}
                  Print
                </Button>
                {isOwner && !shown.voided ? (
                  <Button type="button" variant="outline" onClick={() => setVoiding(true)} className="h-14 flex-1 rounded-2xl border-red-200 text-lg text-red-700">
                    <Ban className="mr-2 h-5 w-5" />
                    Void
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
