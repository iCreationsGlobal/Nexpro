import { useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import {
  Archive, FolderOpen, HardDriveDownload, ImagePlus, KeyRound, Lock, MapPin, MessageSquareText, Phone, Printer,
  RotateCcw, ShieldCheck, Store, User, UserPlus, Users, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { Field, PageTitle, Spinner, inputClass } from '@/components/simple/bits';
import { LicencePanel } from '@/components/LicencePanel';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import { logoForSaving } from '@/lib/image';
import { useLoad } from '@/lib/useLoad';
import { cn } from '@/lib/utils';

const Section = ({ title, icon: Icon, children, description }) => (
  <section className="space-y-4 rounded-2xl border border-border bg-card p-6">
    <div>
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <Icon className="h-6 w-6 text-brand" />
        {title}
      </h2>
      {description ? <p className="mt-1 text-base text-muted-foreground">{description}</p> : null}
    </div>
    {children}
  </section>
);

/** Owner settings: shop, printer, staff, licence, backups, recovery code. */
export default function SettingsPage() {
  const { status } = useApp();
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 pb-10">
      <PageTitle>Settings</PageTitle>
      <ShopSection />
      <PrinterSection />
      <StaffSection />
      <Section title="Licence" icon={ShieldCheck}>
        <LicencePanel />
      </Section>
      <BackupSection />
      <RecoverySection />
      <p className="text-center text-sm text-muted-foreground">ABS POS version {status?.version}</p>
    </div>
  );
}

function ShopSection() {
  const toast = useToast();
  const { refresh } = useApp();
  const { data } = useLoad('settings.get');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (data && !form) setForm(data.business);
  }, [data, form]);

  if (!form) return <Section title="Your shop" icon={Store}><Spinner /></Section>;
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    setSaving(true);
    try {
      await call('settings.saveBusiness', form);
      toast.success('Shop details saved.');
      refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Your shop" icon={Store} description="Shown at the top of every receipt.">
      <Field label="Shop name" icon={Store}><input value={form.name} onChange={set('name')} className={inputClass} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Phone" icon={Phone}><input value={form.phone} onChange={set('phone')} className={inputClass} /></Field>
        <Field label="Address" icon={MapPin}><input value={form.address} onChange={set('address')} className={inputClass} /></Field>
      </div>
      <Field label="Message at the bottom of receipts" icon={MessageSquareText}>
        <input value={form.receiptFooter} onChange={set('receiptFooter')} placeholder="e.g. Thank you! No refund after 7 days." className={inputClass} />
      </Field>
      <div className="flex items-center gap-4">
        <span className="flex h-20 w-40 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-border bg-white">
          {form.logo ? <img src={form.logo} alt="Logo" className="max-h-full max-w-full object-contain" /> : <ImagePlus className="h-8 w-8 text-muted-foreground" />}
        </span>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const logo = await logoForSaving(file);
              setForm((f) => ({ ...f, logo }));
            } catch (err) {
              toast.error(err.message);
            }
          }}
        />
        <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} className="h-12 rounded-xl">{form.logo ? 'Change logo' : 'Add logo'}</Button>
        {form.logo ? (
          <Button type="button" variant="ghost" onClick={() => setForm((f) => ({ ...f, logo: null }))} className="h-12 text-red-700">
            <X className="mr-1 h-4 w-4" />
            Remove
          </Button>
        ) : null}
      </div>
      <Button type="button" variant="brand" loading={saving} onClick={save} className="h-14 w-full rounded-2xl text-lg font-bold">Save shop details</Button>
    </Section>
  );
}

const Toggle = ({ checked, onChange, label, hint }) => (
  <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border p-4">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 accent-[#166534]" />
    <span>
      <span className="block text-base font-semibold">{label}</span>
      {hint ? <span className="block text-sm text-muted-foreground">{hint}</span> : null}
    </span>
  </label>
);

function PrinterSection() {
  const toast = useToast();
  const { data } = useLoad('settings.get');
  const printers = useLoad('settings.printers');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (data && !form) setForm(data.printer);
  }, [data, form]);

  if (!form) return <Section title="Receipt printer" icon={Printer}><Spinner /></Section>;

  const run = async (key, fn, message) => {
    setBusy(key);
    try {
      await fn();
      if (message) toast.success(message);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy('');
    }
  };
  const save = () => run('save', () => call('settings.savePrinter', form), 'Printer settings saved.');

  return (
    <Section title="Receipt printer" icon={Printer} description="Install the printer in Windows first (with the driver from its box), then pick it here.">
      <label className="block">
        <span className="text-base font-semibold">Printer</span>
        <select
          value={form.deviceName}
          onChange={(e) => setForm((f) => ({ ...f, deviceName: e.target.value }))}
          className="mt-2 h-14 w-full rounded-2xl border-2 border-border bg-card px-4 text-lg outline-none focus:ring-2 focus:ring-brand"
        >
          <option value="">Ask me each time</option>
          {(printers.data || []).map((p) => (
            <option key={p.name} value={p.name}>{p.displayName}{p.isDefault ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
      <div>
        <span className="text-base font-semibold">Paper width</span>
        <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
          {[80, 58].map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setForm((f) => ({ ...f, paperWidth: w }))}
              className={cn('rounded-lg py-3 text-base font-medium', form.paperWidth === w ? 'bg-card shadow-sm' : 'text-muted-foreground')}
            >
              {w} mm
            </button>
          ))}
        </div>
      </div>
      <Toggle
        checked={form.autoPrint}
        onChange={(v) => setForm((f) => ({ ...f, autoPrint: v }))}
        label="Print the receipt after every sale"
        hint="Otherwise, press Print receipt when the customer wants one."
      />
      <Toggle
        checked={form.openDrawer}
        onChange={(v) => setForm((f) => ({ ...f, openDrawer: v }))}
        label="Open the cash drawer after a cash sale"
        hint="For a cash drawer plugged into the receipt printer."
      />
      <div className="grid grid-cols-3 gap-3">
        <Button type="button" variant="brand" loading={busy === 'save'} onClick={save} className="h-14 rounded-2xl text-base font-bold">Save</Button>
        <Button
          type="button"
          variant="outline"
          loading={busy === 'test'}
          onClick={() => run('test', async () => { await call('settings.savePrinter', form); await call('settings.testPrint'); })}
          className="h-14 rounded-2xl text-base"
        >
          Print a test
        </Button>
        <Button
          type="button"
          variant="outline"
          loading={busy === 'drawer'}
          onClick={() => run('drawer', async () => { await call('settings.savePrinter', form); await call('drawer.open'); }, 'Drawer opened.')}
          className="h-14 rounded-2xl text-base"
        >
          Open drawer
        </Button>
      </div>
    </Section>
  );
}

function StaffSection() {
  const { session } = useApp();
  const toast = useToast();
  const { data, reload } = useLoad('staff.list');
  const [editing, setEditing] = useState(null);

  const remove = async (person) => {
    try {
      await call('staff.remove', { id: person.id });
      toast.success(`${person.name} removed.`);
      reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <Section title="Staff" icon={Users} description="Everyone signs in with their name and their own 4-digit PIN. Cashiers can sell, see their own sales and look up customers.">
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {(data || []).map((person) => (
          <li key={person.id} className="flex items-center gap-3 px-4 py-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-base font-bold">{person.name.charAt(0).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-lg font-medium">{person.name}{person.id === session?.id ? ' (you)' : ''}</span>
              <span className="text-sm text-muted-foreground">{person.role === 'owner' ? 'Owner' : 'Cashier'}</span>
            </span>
            <Button type="button" variant="outline" onClick={() => setEditing(person)} className="h-11 rounded-xl">Change</Button>
            {person.id !== session?.id ? (
              <Button type="button" variant="ghost" onClick={() => remove(person)} className="h-11 text-red-700">Remove</Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" onClick={() => setEditing('new')} className="h-14 w-full rounded-2xl text-lg">
        <UserPlus className="mr-2 h-5 w-5 text-brand" />
        Add a cashier
      </Button>
      <StaffDialog person={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
    </Section>
  );
}

function StaffDialog({ person, onClose, onSaved }) {
  const { refresh } = useApp();
  const toast = useToast();
  const isNew = person === 'new';
  const [name, setName] = useState('');
  const [role, setRole] = useState('cashier');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!person) return;
    setName(isNew ? '' : person.name);
    setRole(isNew ? 'cashier' : person.role);
    setPin('');
    setError('');
  }, [person, isNew]);

  const save = async () => {
    if (isNew && !/^\d{4}$/.test(pin)) return setError('Give them a 4-number PIN.');
    if (pin && !/^\d{4}$/.test(pin)) return setError('The PIN must be 4 numbers.');
    setSaving(true);
    try {
      await call('staff.save', { id: isNew ? undefined : person.id, name, role, pin: pin || undefined });
      toast.success(isNew ? `${name} added. They sign in with the PIN you gave.` : 'Saved.');
      refresh();
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Dialog open={Boolean(person)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogTitle>{isNew ? 'Add a cashier' : `Change ${person?.name}`}</DialogTitle>
        <DialogDescription className="sr-only">Name, role and PIN.</DialogDescription>
        <Field label="Name" icon={User}>
          <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="e.g. Kofi" className={inputClass} />
        </Field>
        <div>
          <span className="text-base font-semibold">Role</span>
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
            {[['cashier', 'Cashier'], ['owner', 'Owner']].map(([key, label]) => (
              <button key={key} type="button" onClick={() => setRole(key)} className={cn('rounded-lg py-3 text-base font-medium', role === key ? 'bg-card shadow-sm' : 'text-muted-foreground')}>
                {label}
              </button>
            ))}
          </div>
          {role === 'owner' ? <p className="mt-2 text-sm text-amber-800">Owners see everything: reports, expenses, settings and backups.</p> : null}
        </div>
        <Field label={isNew ? 'PIN (4 numbers)' : 'New PIN (leave empty to keep it)'} icon={Lock}>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin}
            onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            className={`${inputClass} tracking-[0.5em]`}
          />
        </Field>
        {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
        <Button type="button" variant="brand" loading={saving} onClick={save} className="h-14 w-full rounded-2xl text-lg font-bold">Save</Button>
      </DialogContent>
    </Dialog>
  );
}

const sizeText = (bytes) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function BackupSection() {
  const toast = useToast();
  const { data, reload } = useLoad('backup.list');
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState('');

  const saveToDrive = async () => {
    setBusy('save');
    try {
      const file = await call('backup.save');
      if (file) {
        toast.success('Backup saved.');
        reload();
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy('');
    }
  };

  const restore = async () => {
    setBusy('restore');
    try {
      await call('backup.restore', confirm === 'file' ? {} : { name: confirm });
    } catch (e) {
      toast.error(e.message);
      setBusy('');
      setConfirm(null);
    }
  };

  return (
    <Section
      title="Backups"
      icon={Archive}
      description="ABS POS backs up by itself every day, when it closes and after Print end of day. Copy a backup to a flash drive every week, so your records are safe if this computer breaks or is stolen."
    >
      <Button type="button" variant="brand" loading={busy === 'save'} onClick={saveToDrive} className="h-16 w-full rounded-2xl text-lg font-bold">
        {busy === 'save' ? null : <HardDriveDownload className="mr-2 h-6 w-6" />}
        Back up to a flash drive
      </Button>
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" onClick={() => setConfirm('file')} className="h-14 rounded-2xl text-base">
          <RotateCcw className="mr-2 h-5 w-5" />
          Restore from a file
        </Button>
        <Button type="button" variant="outline" onClick={() => call('backup.openFolder').catch((e) => toast.error(e.message))} className="h-14 rounded-2xl text-base">
          <FolderOpen className="mr-2 h-5 w-5" />
          Open backups folder
        </Button>
      </div>
      {data?.length ? (
        <div>
          <p className="mb-2 text-base font-semibold">Automatic backups on this computer</p>
          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
            {data.map((b) => (
              <li key={b.name} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium">{dayjs(b.modifiedAt).format('ddd D MMM YYYY, h:mm A')}</span>
                  <span className="text-sm text-muted-foreground">{sizeText(b.size)}</span>
                </span>
                <Button type="button" variant="ghost" onClick={() => setConfirm(b.name)} className="h-10">Restore</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Dialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <DialogContent className="w-[min(92vw,32rem)]">
          <DialogTitle>Restore a backup?</DialogTitle>
          <DialogDescription>
            Everything on this computer is replaced by the backup: sales, products, customers and expenses made after it was saved will be gone.
            ABS POS saves a copy of today&apos;s records first, then restarts.
          </DialogDescription>
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setConfirm(null)} className="h-14 flex-1 rounded-2xl text-lg">Cancel</Button>
            <Button variant="destructive" loading={busy === 'restore'} onClick={restore} className="h-14 flex-1 rounded-2xl text-lg">
              {confirm === 'file' ? 'Pick file and restore' : 'Restore'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function RecoverySection() {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState(false);

  const make = async () => {
    try {
      const result = await call('recovery.new');
      setCode(result.recoveryCode);
      setConfirming(false);
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <Section title="Owner recovery code" icon={KeyRound} description="The code from setup lets you set a new owner PIN if you forget it. Lost the paper? Make a new code; the old one stops working.">
      {code ? (
        <div className="space-y-3 text-center">
          <p className="rounded-3xl border-2 border-dashed border-brand bg-brand-soft py-6 font-mono text-4xl font-bold tracking-widest text-brand">{code}</p>
          <div className="flex gap-3">
            <Button type="button" variant="outline" onClick={() => call('recovery.print', { recoveryCode: code }).catch((e) => toast.error(e.message))} className="h-12 flex-1 rounded-xl">
              <Printer className="mr-2 h-5 w-5" />
              Print it
            </Button>
            <Button type="button" variant="brand" onClick={() => setCode('')} className="h-12 flex-1 rounded-xl">I have written it down</Button>
          </div>
        </div>
      ) : confirming ? (
        <div className="flex items-center gap-3 rounded-2xl bg-amber-50 p-4">
          <span className="flex-1 text-base text-amber-900">Make a new recovery code? The old one will stop working.</span>
          <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="brand" onClick={make}>Make new code</Button>
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirming(true)} className="h-14 w-full rounded-2xl text-base">Make a new recovery code</Button>
      )}
    </Section>
  );
}
