import { useEffect, useMemo, useState } from 'react';
import { Loader2, Phone, Search, User, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field, inputClass } from '@/components/simple/bits';
import { call } from '@/lib/api';
import { formatAmount } from '@/lib/format';

const digits = (text) => String(text || '').replace(/\D/g, '');

/** Picks the customer for a sale, or adds a new one with just a name and phone. */
export default function CustomerPicker({ open, onOpenChange, onPick }) {
  const [list, setList] = useState(null);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setAdding(false);
    setError('');
    setList(null);
    call('customers.list').then(setList).catch((e) => setError(e.message));
  }, [open]);

  const shown = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const typedDigits = digits(search).replace(/^0+/, '');
    return (list || []).filter((c) => {
      const words = `${c.name} ${c.phone}`.toLowerCase();
      if (typedDigits.length >= 3 && digits(c.phone).includes(typedDigits)) return true;
      return terms.every((t) => words.includes(t));
    }).slice(0, 50);
  }, [list, search]);

  const startAdding = () => {
    const typed = search.trim();
    if (digits(typed).length >= 6) {
      setPhone(typed);
      setName('');
    } else {
      setName(typed);
      setPhone('');
    }
    setAdding(true);
    setError('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const customer = await call('customers.save', { name, phone });
      onPick(customer);
      onOpenChange(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(92vw,40rem)]">
        <DialogTitle>{adding ? 'Add customer' : 'Pick the customer'}</DialogTitle>
        <DialogDescription className="sr-only">Search for a customer or add a new one.</DialogDescription>
        {adding ? (
          <div className="space-y-4">
            <Field label="Name" icon={User}>
              <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="e.g. Ama Mensah" className={inputClass} />
            </Field>
            <Field label="Phone" icon={Phone}>
              <input value={phone} onChange={(e) => { setPhone(e.target.value); setError(''); }} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="e.g. 024 123 4567" className={inputClass} />
            </Field>
            {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
            <div className="flex gap-3">
              <Button type="button" variant="outline" onClick={() => setAdding(false)} className="h-14 flex-1 rounded-2xl text-lg">Back</Button>
              <Button type="button" variant="brand" loading={saving} onClick={save} className="h-14 flex-[2] rounded-2xl text-lg font-bold">Save and use</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <label className="flex h-14 items-center gap-3 rounded-2xl border-2 border-border bg-card px-4 focus-within:ring-2 focus-within:ring-brand">
              <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or phone" className={inputClass} />
            </label>
            <Button type="button" variant="outline" onClick={startAdding} className="h-14 w-full justify-start gap-3 rounded-2xl text-lg">
              <UserPlus className="h-6 w-6 text-brand" />
              Add new customer{search.trim() ? `: ${search.trim()}` : ''}
            </Button>
            {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
            {!list ? (
              <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : shown.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">{list.length ? 'No customer matches that.' : 'No customers yet.'}</p>
            ) : (
              <ul className="max-h-[45vh] divide-y divide-border overflow-y-auto rounded-2xl border border-border">
                {shown.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => { onPick(c); onOpenChange(false); }} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-base font-bold">{c.name.charAt(0).toUpperCase()}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-medium">{c.name}</span>
                        <span className="block truncate text-sm text-muted-foreground">{c.phone || 'No phone'}</span>
                      </span>
                      {c.balance > 0 ? (
                        <span className="text-right">
                          <span className="block text-xs font-semibold uppercase text-amber-700">Owes</span>
                          <span className="font-bold text-amber-800">{formatAmount(c.balance)}</span>
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
