import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Barcode, ChevronRight, Download, FileSpreadsheet, PackagePlus, Plus, Search, Tag, Trash2, Upload, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import NumberPadModal from '@/components/simple/NumberPadModal';
import { Empty, Field, MoneyField, PageTitle, ProductPicture, Spinner, inputClass } from '@/components/simple/bits';
import { call } from '@/lib/api';
import { cleanMoney, cleanWhole, formatAmount } from '@/lib/format';
import { pictureForSaving } from '@/lib/image';
import { useLoad } from '@/lib/useLoad';
import { cn } from '@/lib/utils';

/** Stock label for a row, from Simple Mode; products that don't track stock show nothing. */
export function stockLabel(product) {
  if (!product.trackStock) return null;
  if (product.quantity <= 0) return { text: 'Out of stock', tone: 'text-red-700' };
  if (product.reorderLevel > 0 && product.quantity <= product.reorderLevel) return { text: `Low · ${product.quantity} left`, tone: 'text-amber-700' };
  return { text: `${product.quantity} in stock`, tone: 'text-muted-foreground' };
}

/**
 * Simple Mode's products page: Add product, search, a list with photo, price and stock. Plus
 * Excel import/export, which a new shop needs to bring its stock list in.
 */
export default function ProductsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { data, loading, reload } = useLoad('products.list');
  const [search, setSearch] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [open, setOpen] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const list = useMemo(() => data || [], [data]);

  // The dashboard's "Running low" opens a product straight away.
  useEffect(() => {
    if (location.state?.open) {
      setOpen(location.state.open);
      navigate('.', { replace: true, state: null });
    }
  }, [location.state, navigate]);

  const lowCount = list.filter((p) => p.trackStock && (p.quantity <= 0 || (p.reorderLevel > 0 && p.quantity <= p.reorderLevel))).length;
  const shown = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return list.filter((p) => {
      if (onlyLow && !(p.trackStock && (p.quantity <= 0 || (p.reorderLevel > 0 && p.quantity <= p.reorderLevel)))) return false;
      const words = `${p.name} ${p.barcode} ${p.sku} ${p.category}`.toLowerCase();
      return terms.every((t) => words.includes(t));
    });
  }, [list, search, onlyLow]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <PageTitle>Products</PageTitle>
      <Button type="button" variant="brand" onClick={() => setOpen('new')} className="h-20 w-full rounded-2xl text-2xl font-bold">
        <Plus className="mr-3 h-7 w-7" />
        Add product
      </Button>
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" onClick={() => setImportOpen(true)} className="h-14 rounded-2xl text-base">
          <FileSpreadsheet className="mr-2 h-5 w-5 text-brand" />
          Add from Excel
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => call('products.export').catch(() => {})}
          className="h-14 rounded-2xl text-base"
        >
          <Download className="mr-2 h-5 w-5 text-brand" />
          Save list to Excel
        </Button>
      </div>
      <label className="flex h-14 items-center gap-3 rounded-2xl border border-border bg-card px-4 focus-within:ring-2 focus-within:ring-brand">
        <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products or scan a barcode" aria-label="Search products" className={inputClass} />
      </label>
      <div className="flex items-center justify-between gap-3">
        <p className="text-base text-muted-foreground">
          {loading && !data ? 'Loading…' : `${shown.length} ${shown.length === 1 ? 'product' : 'products'}${search.trim() || onlyLow ? ' found' : ''}`}
        </p>
        {lowCount ? (
          <button
            type="button"
            onClick={() => setOnlyLow((v) => !v)}
            className={cn('flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold', onlyLow ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-900')}
          >
            <AlertTriangle className="h-4 w-4" />
            {onlyLow ? 'Showing low stock' : `${lowCount} running low`}
          </button>
        ) : null}
      </div>
      {loading && !data ? <Spinner /> : shown.length === 0 ? (
        <Empty>{search.trim() || onlyLow ? 'No product matches that.' : 'No products yet. Tap Add product, or add many at once from Excel.'}</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {shown.map((p) => {
            const stock = stockLabel(p);
            return (
              <li key={p.id}>
                <button type="button" onClick={() => setOpen(p.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60">
                  <ProductPicture product={p} className="h-14 w-14 shrink-0 rounded-xl border" iconClass="h-6 w-6" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-medium">{p.name}</p>
                    {stock ? <p className={`mt-0.5 text-sm font-medium ${stock.tone}`}>{stock.text}</p> : null}
                  </div>
                  <p className="text-lg font-bold">{formatAmount(p.sellingPrice)}</p>
                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ProductForm
        id={open}
        product={open && open !== 'new' ? list.find((p) => p.id === open) || null : null}
        onClose={() => setOpen(null)}
        onChanged={reload}
      />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} onDone={reload} />
    </div>
  );
}

/**
 * Simple Mode's product form: photo, name, price, what it cost, how many, barcode. Opening a
 * product also offers Add stock received and Remove.
 */
function ProductForm({ id, product, onClose, onChanged }) {
  const toast = useToast();
  const isNew = id === 'new';
  const [values, setValues] = useState({});
  const [picture, setPicture] = useState(undefined);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!id) return;
    setValues({
      name: product?.name || '',
      sellingPrice: product ? String(product.sellingPrice) : '',
      costPrice: product?.costPrice != null ? String(product.costPrice) : '',
      quantity: product ? String(product.quantity) : '',
      reorderLevel: product?.reorderLevel ? String(product.reorderLevel) : '',
      barcode: product?.barcode || '',
      category: product?.category || '',
      trackStock: product ? product.trackStock : true,
    });
    setPicture(undefined);
    setError('');
    setConfirmRemove(false);
    // Only when a different product opens: typing must not be reset by a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const set = (key, clean = (v) => v) => (e) => {
    setValues((v) => ({ ...v, [key]: clean(e.target.value) }));
    setError('');
  };

  const pick = async (file) => {
    if (!file) return;
    try {
      setPicture(await pictureForSaving(file));
    } catch (e) {
      setError(e.message);
    }
  };

  // Paste a picture (Ctrl+V) while the form is open, as in the web app.
  useEffect(() => {
    if (!id) return undefined;
    const onPaste = (e) => {
      const file = Array.from(e.clipboardData?.files || []).find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        pick(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [id]);

  const previewUrl = picture === null ? null : picture?.dataUrl || product?.imageUrl || null;

  const save = async () => {
    setSaving(true);
    try {
      const saved = await call('products.save', {
        id: isNew ? undefined : id,
        name: values.name,
        sellingPrice: values.sellingPrice === '' ? undefined : Number(values.sellingPrice),
        costPrice: values.costPrice,
        quantity: values.quantity,
        reorderLevel: values.reorderLevel,
        barcode: values.barcode,
        category: values.category,
        trackStock: values.trackStock,
      });
      if (picture !== undefined) {
        await call('products.setImage', { id: saved.id, image: picture ? { mime: picture.mime, base64: picture.base64 } : null });
      }
      toast.success(isNew ? 'Product added.' : 'Saved.');
      onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const addStock = async (quantity) => {
    setStockOpen(false);
    try {
      const updated = await call('products.addStock', { id, quantity });
      setValues((v) => ({ ...v, quantity: String(updated.quantity) }));
      toast.success(`Added ${quantity}. You now have ${updated.quantity}.`);
      onChanged();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const remove = async () => {
    try {
      await call('products.remove', { id });
      toast.success('Product removed.');
      onChanged();
      onClose();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <>
      <Dialog open={Boolean(id)} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="w-[min(92vw,40rem)] gap-5">
          <DialogTitle className="text-3xl">{isNew ? 'Add Product' : 'Edit Product'}</DialogTitle>
          <DialogDescription className="sr-only">Photo, name, price and stock.</DialogDescription>

          <div className="flex items-center gap-4">
            <span className="relative flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-border bg-muted">
              <ProductPicture product={{ imageUrl: previewUrl }} className="h-full w-full bg-muted" iconClass="h-10 w-10" />
            </span>
            <div className="space-y-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; pick(file); }}
              />
              <Button type="button" variant="outline" className="h-12 rounded-xl text-base" onClick={() => fileRef.current?.click()}>
                <Upload className="mr-2 h-5 w-5" />
                {previewUrl ? 'Change photo' : 'Add photo'}
              </Button>
              {previewUrl ? (
                <button type="button" onClick={() => setPicture(null)} className="flex items-center text-sm font-medium text-red-700">
                  <X className="mr-1 h-4 w-4" />
                  Remove photo
                </button>
              ) : null}
              <p className="text-sm text-muted-foreground">You can also paste a picture (Ctrl+V).</p>
            </div>
          </div>

          <Field label="Product name">
            <input autoFocus={isNew} value={values.name || ''} onChange={set('name')} placeholder="e.g. Bel Aqua 500ml" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <MoneyField label="Selling price" value={values.sellingPrice || ''} onChange={(v) => { setValues((s) => ({ ...s, sellingPrice: cleanMoney(v) })); setError(''); }} />
            <MoneyField label="What it cost you" value={values.costPrice || ''} onChange={(v) => setValues((s) => ({ ...s, costPrice: cleanMoney(v) }))} hint="Optional. Used to work out profit." />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="text-base font-semibold">How many do you have?</span>
              <input
                inputMode="numeric"
                value={values.quantity || ''}
                onChange={set('quantity', cleanWhole)}
                disabled={!values.trackStock}
                placeholder="0"
                aria-label="Quantity in stock"
                className="mt-2 h-16 w-full rounded-2xl border-2 border-border bg-card px-5 text-2xl font-bold outline-none focus:ring-2 focus:ring-brand disabled:opacity-50"
              />
            </label>
            <label className="block">
              <span className="text-base font-semibold">Warn me when it gets to</span>
              <input
                inputMode="numeric"
                value={values.reorderLevel || ''}
                onChange={set('reorderLevel', cleanWhole)}
                disabled={!values.trackStock}
                placeholder="e.g. 5"
                aria-label="Low stock level"
                className="mt-2 h-16 w-full rounded-2xl border-2 border-border bg-card px-5 text-2xl font-bold outline-none focus:ring-2 focus:ring-brand disabled:opacity-50"
              />
            </label>
          </div>
          <label className="flex items-center gap-3 text-base">
            <input
              type="checkbox"
              checked={!values.trackStock}
              onChange={(e) => setValues((v) => ({ ...v, trackStock: !e.target.checked }))}
              className="h-5 w-5 accent-[#166534]"
            />
            Don&apos;t count stock for this (a service, or sold loose)
          </label>
          {!isNew && values.trackStock ? (
            <Button type="button" variant="outline" onClick={() => setStockOpen(true)} className="h-14 rounded-2xl border-2 border-emerald-200 bg-emerald-50 text-lg font-semibold text-emerald-800">
              <PackagePlus className="mr-2 h-6 w-6" />
              Add stock received
            </Button>
          ) : null}

          <div className="grid grid-cols-2 gap-4">
            <Field label="Barcode (optional)" icon={Barcode} hint="Tap the box, then scan the product.">
              <input
                value={values.barcode || ''}
                onChange={set('barcode')}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                placeholder="Scan here"
                className={`${inputClass} tracking-wide`}
              />
            </Field>
            <Field label="Category (optional)" icon={Tag}>
              <input value={values.category || ''} onChange={set('category')} placeholder="e.g. Drinks" className={inputClass} />
            </Field>
          </div>

          {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
          <Button type="button" variant="brand" loading={saving} onClick={save} className="h-16 w-full rounded-2xl text-xl font-bold">
            {isNew ? 'Save product' : 'Save changes'}
          </Button>
          {!isNew ? (
            confirmRemove ? (
              <div className="flex items-center gap-3 rounded-2xl bg-red-50 p-3">
                <span className="flex-1 text-base font-semibold text-red-900">Remove {product?.name}? Old receipts keep it.</span>
                <Button variant="outline" onClick={() => setConfirmRemove(false)}>Keep</Button>
                <Button variant="destructive" onClick={remove}>Remove</Button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmRemove(true)} className="mx-auto flex items-center gap-2 py-2 text-base font-semibold text-red-700 underline-offset-4 hover:underline">
                <Trash2 className="h-4 w-4" />
                Remove this product
              </button>
            )
          ) : null}
        </DialogContent>
      </Dialog>
      <NumberPadModal open={stockOpen} title={`How many ${product?.name || ''} came in?`} onConfirm={addStock} onCancel={() => setStockOpen(false)} />
    </>
  );
}

/** Add many products from an Excel or CSV file: pick it, see what will change, then add. */
function ImportDialog({ open, onOpenChange, onDone }) {
  const toast = useToast();
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setPlan(null);
      setError('');
    }
  }, [open]);

  const pick = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await call('products.importPick');
      if (result) setPlan(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    try {
      const result = await call('products.importApply');
      toast.success(`Done: ${result.added} added, ${result.updated} updated.`);
      onDone();
      onOpenChange(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(92vw,40rem)]">
        <DialogTitle>Add products from Excel</DialogTitle>
        <DialogDescription>
          Use the ABS template, or any sheet with a &quot;Product Name&quot; column. Products already here (same barcode or name) get the sheet&apos;s prices and stock.
        </DialogDescription>
        {!plan ? (
          <div className="space-y-3">
            <Button type="button" variant="brand" loading={busy} onClick={pick} className="h-16 w-full rounded-2xl text-lg font-bold">
              {busy ? null : <FileSpreadsheet className="mr-2 h-6 w-6" />}
              Pick the Excel file
            </Button>
            <Button type="button" variant="outline" onClick={() => call('products.template').catch((e) => toast.error(e.message))} className="h-14 w-full rounded-2xl text-base">
              <Download className="mr-2 h-5 w-5" />
              Get the empty template
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-base text-muted-foreground">{plan.fileName}</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-emerald-50 p-4">
                <p className="text-3xl font-bold text-emerald-800">{plan.adds}</p>
                <p className="text-base text-emerald-900">new products</p>
              </div>
              <div className="rounded-2xl bg-sky-50 p-4">
                <p className="text-3xl font-bold text-sky-800">{plan.updates}</p>
                <p className="text-base text-sky-900">already here, will be updated</p>
              </div>
            </div>
            {plan.errorCount ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="mb-2 font-semibold text-amber-900">{plan.errorCount} {plan.errorCount === 1 ? 'row' : 'rows'} will be skipped:</p>
                <ul className="max-h-40 space-y-1 overflow-y-auto text-sm text-amber-900">
                  {plan.errors.map((e) => <li key={`${e.row}-${e.message}`}>Row {e.row}: {e.message}</li>)}
                </ul>
              </div>
            ) : null}
            <div className="flex gap-3">
              <Button type="button" variant="outline" onClick={() => setPlan(null)} className="h-14 flex-1 rounded-2xl text-base">Pick another file</Button>
              <Button type="button" variant="brand" loading={busy} disabled={!plan.adds && !plan.updates} onClick={apply} className="h-14 flex-[2] rounded-2xl text-lg font-bold">
                {`Add ${plan.adds + plan.updates} products`}
              </Button>
            </div>
          </div>
        )}
        {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
