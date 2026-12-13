import { useState } from 'react';
import { Copy, Globe, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CodeInput, { CODE_CHARS } from '@/components/CodeInput';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import { formatDate } from '@/lib/format';

export const YEARLY_PRICE = 'GH₵ 1,000';
/** Where shops buy and renew; the page takes the machine code and shows the code straight away. */
export const BUY_URL = 'africanbusinesssuite.com/pos';

/** One line saying where the licence stands. */
export function licenceSummary(licence) {
  if (!licence) return '';
  if (licence.state === 'trial') return `Free trial: ${licence.daysLeft} ${licence.daysLeft === 1 ? 'day' : 'days'} left`;
  if (licence.state === 'active') return `Licence works until ${formatDate(licence.until)}`;
  if (licence.state === 'grace') return `Licence ended on ${formatDate(licence.until)}. ${licence.daysLeft} ${licence.daysLeft === 1 ? 'day' : 'days'} left to renew`;
  return licence.trialEnded ? 'Free trial has ended' : `Licence ended on ${formatDate(licence.until)}`;
}

/**
 * Machine code, how to pay, and the box for the code ABS sends back. Also takes the one-time
 * code ABS gives when the computer's date was wrong.
 */
export function LicencePanel({ onDone }) {
  const { licence, refresh } = useApp();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!licence) return null;
  const whatsappText = encodeURIComponent(`Hello ABS, I want to renew ABS POS. My machine code is ${licence.machineCode}.`);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (licence.clockProblem) {
        try {
          await call('support.useCode', { code });
          toast.success('Thank you. You can sell again.');
          await refresh();
          onDone?.();
          return;
        } catch (clockError) {
          if (!/licence code/i.test(clockError.message)) throw clockError;
        }
      }
      const next = await call('licence.activate', { code });
      toast.success(`Licence added. It works until ${formatDate(next.until)}.`);
      setCode('');
      await refresh();
      onDone?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-lg font-semibold">{licenceSummary(licence)}</p>
      {licence.movedMachine ? (
        <p className="rounded-2xl bg-amber-50 p-4 text-amber-900">
          These records came from another computer. Licences work on one computer, so ask ABS to move yours to this one.
        </p>
      ) : null}
      <div className="rounded-2xl border border-border bg-muted/40 p-5">
        <p className="text-sm font-medium text-muted-foreground">This computer&apos;s machine code</p>
        <div className="mt-1 flex items-center gap-3">
          <span className="font-mono text-4xl font-bold tracking-widest">{licence.machineCode}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Copy machine code"
            onClick={() => navigator.clipboard?.writeText(licence.machineCode).then(() => toast.success('Machine code copied'))}
          >
            <Copy className="h-5 w-5" />
          </Button>
        </div>
        <p className="mt-3 text-base">
          ABS POS costs <strong>{YEARLY_PRICE} a year</strong>. On your phone, go to
        </p>
        <p className="mt-1 flex items-center gap-2 text-xl font-bold text-brand">
          <Globe className="h-5 w-5" />
          {BUY_URL}
        </p>
        <p className="mt-1 text-base">
          Enter this machine code and pay with MoMo or card. You get your licence code on the page and by SMS.
        </p>
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <MessageCircle className="h-4 w-4 shrink-0" />
          Or WhatsApp ABS on {licence.supportPhone}: &quot;{decodeURIComponent(whatsappText)}&quot;
        </p>
      </div>
      <CodeInput
        value={code}
        onChange={(next) => { setCode(next); setError(''); }}
        onSubmit={submit}
        label={licence.clockProblem ? 'Code from ABS' : 'Licence code'}
      />
      {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
      <Button type="button" variant="brand" loading={busy} disabled={code.length < CODE_CHARS} onClick={submit} className="h-14 w-full rounded-2xl text-lg font-bold">
        Add code
      </Button>
    </div>
  );
}

export function LicenceDialog({ open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] w-[min(94vw,44rem)] overflow-y-auto">
        <DialogTitle>ABS POS licence</DialogTitle>
        <DialogDescription className="sr-only">Machine code and licence code.</DialogDescription>
        <LicencePanel onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The strip at the top of every screen when something about the licence or the date needs
 * attention. Nothing shows when all is well.
 */
export function LicenceBanner() {
  const { licence, refresh } = useApp();
  const [open, setOpen] = useState(false);
  if (!licence) return null;

  let tone = '';
  let message = '';
  let action = 'Renew';
  if (licence.clockProblem) {
    tone = 'bg-red-600 text-white';
    message = `This computer's date is wrong. It says ${formatDate(licence.today)}, but ABS POS was last used on ${formatDate(licence.lastSeen)}. Fix the date and time in Windows. Selling is stopped until then.`;
    action = 'I have a code';
  } else if (licence.state === 'expired') {
    tone = 'bg-red-600 text-white';
    message = `${licenceSummary(licence)}. Selling is stopped until you renew. Reports, export and backups still work.`;
  } else if (licence.state === 'grace') {
    tone = 'bg-amber-400 text-amber-950';
    message = `${licenceSummary(licence)}. Renew now to keep selling.`;
  } else if (licence.state === 'trial') {
    tone = 'bg-emerald-50 text-emerald-900 border-b border-emerald-200';
    message = `${licenceSummary(licence)}.`;
    action = 'Enter licence code';
  } else if (licence.state === 'active' && licence.daysLeft <= 30) {
    tone = 'bg-amber-100 text-amber-950';
    message = `Your licence ends in ${licence.daysLeft} ${licence.daysLeft === 1 ? 'day' : 'days'} (${formatDate(licence.until)}).`;
  } else {
    return null;
  }

  return (
    <>
      <div className={`flex items-center gap-3 px-4 py-2.5 text-base ${tone}`} role={licence.canSell ? 'status' : 'alert'}>
        <span className="flex-1 font-medium">{message}</span>
        {licence.clockProblem ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => refresh()}>Check again</Button>
        ) : null}
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>{action}</Button>
      </div>
      <LicenceDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
