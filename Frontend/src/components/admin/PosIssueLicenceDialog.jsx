import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { AlertTriangle, CalendarClock } from 'lucide-react';
import adminService from '../../services/adminService';
import { showError } from '../../utils/toast';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import PosMachineCodeInput from './PosMachineCodeInput';
import {
  DEFAULT_POS_PRICE_GHS,
  formatDay,
  formatGhs,
  formatMachineCode,
  isValidEmail,
  licensedUntilAfter,
  machineCodeProblem,
  normaliseMachineCode,
} from './posLicenceHelpers';

const YEAR_OPTIONS = ['1', '2', '3', '4', '5'];

const METHOD_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'momo', label: 'MoMo' },
  { value: 'bank', label: 'Bank' },
  { value: 'free', label: 'Free (no payment)' },
];

const FieldError = ({ children }) =>
  children ? <p className="text-sm text-destructive">{children}</p> : null;

/** What this computer's licence is now and what it will be after issuing. */
function EndDatePreview({ lookup, duration, until }) {
  const today = dayjs().startOf('day');
  const current = lookup?.licensedUntil || null;
  const ended = current ? dayjs(current).isBefore(today) : false;

  let now = null;
  if (lookup) {
    if (!current) now = 'No licence on this computer yet.';
    else if (ended) now = `Its licence ended on ${formatDay(current)}.`;
    else now = `Works until ${formatDay(current)} now.`;
  }

  let after = null;
  let warning = null;
  if (duration === 'date') {
    if (until) after = `After this: works until ${formatDay(until)}.`;
    if (until && current && !ended && dayjs(until).isBefore(dayjs(current))) {
      warning = 'That is earlier than its end date now, so it would get shorter.';
    }
  } else if (lookup) {
    after = `After this: works until ${formatDay(licensedUntilAfter(current, duration))}.`;
  } else {
    after = 'Adds the years to its end date now, or to today if it has none or it has ended.';
  }

  if (!now && !after) return null;
  return (
    <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <p className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <span>
          {now ? <span className="font-medium">{now} </span> : null}
          {after}
        </span>
      </p>
      {warning ? (
        <p className="flex items-start gap-2 text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {warning}
        </p>
      ) : null}
    </div>
  );
}

const buildForm = (initial) => ({
  machineCode: normaliseMachineCode(initial?.machineCode),
  name: initial?.name || '',
  businessName: initial?.businessName || '',
  phone: initial?.phone || '',
  email: initial?.email || '',
  duration: '1',
  until: '',
  method: '',
  amount: '',
  amountTouched: false,
  note: '',
  sendSms: true,
  sendEmail: true,
});

/**
 * Issue (or renew) a licence by hand after taking cash, MoMo or bank payment, or for free.
 * Remount it (new `key`) each time it opens so the form starts fresh.
 *
 * `initial`: a Licence to renew (machine code is then fixed), or null for a new one.
 * `onIssued({ licence, code, sent, asked, machineCode })` runs after the API makes the code.
 */
const PosIssueLicenceDialog = ({ open, onOpenChange, initial = null, priceGhs, onIssued }) => {
  // Opened from a licence: the machine code is fixed. Renewing when it has (or had) a licence.
  const fixedMachine = Boolean(initial?.machineCode);
  const renewing = fixedMachine && Boolean(initial?.licensedUntil);
  const price = Number(priceGhs) > 0 ? Number(priceGhs) : DEFAULT_POS_PRICE_GHS;
  const [form, setForm] = useState(() => buildForm(initial));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  // { machineCode, licensedUntil } for the code in the field, from the licence or the API.
  const [lookup, setLookup] = useState(() =>
    fixedMachine
      ? { machineCode: normaliseMachineCode(initial.machineCode), licensedUntil: initial.licensedUntil || null }
      : null,
  );

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const machineProblem = machineCodeProblem(form.machineCode);

  // Look up the computer's current end date so staff can see what the new one will be.
  useEffect(() => {
    if (!open || machineProblem || lookup?.machineCode === form.machineCode) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await adminService.getPosMachine(formatMachineCode(form.machineCode));
        if (!cancelled && res?.success) {
          setLookup({ machineCode: form.machineCode, licensedUntil: res.data?.licensedUntil || null });
        }
      } catch {
        // Only a hint: without it the form still works and the API works out the date.
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, machineProblem, form.machineCode, lookup?.machineCode]);

  const knownLookup = lookup && lookup.machineCode === form.machineCode && !machineProblem ? lookup : null;

  const years = form.duration === 'date' ? 1 : Number(form.duration);
  const isFree = form.method === 'free';
  const amountValue = isFree ? '0' : form.amountTouched ? form.amount : String(price * years);
  const amountNumber = Number(amountValue);
  const phone = form.phone.trim();
  const email = form.email.trim();
  const today = dayjs().startOf('day');

  const problems = {
    machineCode: machineProblem,
    name: form.name.trim() ? null : "Enter the customer's name.",
    email: email && !isValidEmail(email) ? 'Check the email address.' : null,
    until:
      form.duration !== 'date'
        ? null
        : !form.until
          ? 'Pick the last day it works.'
          : !dayjs(form.until).isAfter(today)
            ? 'Pick a day after today.'
            : null,
    method: form.method ? null : 'Choose how they paid.',
    amount:
      amountValue === '' || !Number.isFinite(amountNumber) || amountNumber < 0
        ? 'Enter the amount paid.'
        : null,
  };
  const hasProblems = Object.values(problems).some(Boolean);
  const errorFor = (key) => (showErrors ? problems[key] : null);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (hasProblems) {
      setShowErrors(true);
      return;
    }
    const payload = {
      machineCode: formatMachineCode(form.machineCode),
      name: form.name.trim(),
      businessName: form.businessName.trim() || undefined,
      phone: phone || undefined,
      email: email || undefined,
      ...(form.duration === 'date' ? { until: form.until } : { years }),
      method: form.method,
      amountGhs: amountNumber,
      note: form.note.trim() || undefined,
      sendSms: Boolean(form.sendSms && phone),
      sendEmail: Boolean(form.sendEmail && email),
    };
    setSaving(true);
    try {
      const res = await adminService.issuePosLicence(payload);
      const data = res?.data || {};
      if (!res?.success || !data.code) {
        showError(res?.message || 'Could not issue the licence. Try again.');
        return;
      }
      onIssued?.({
        licence: data.licence || null,
        code: data.code || null,
        sent: data.sent || null,
        asked: { sms: payload.sendSms, email: payload.sendEmail },
        machineCode: data.licence?.machineCode || payload.machineCode,
      });
    } catch (error) {
      showError(error, 'Could not issue the licence. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? null : onOpenChange(next))}>
      <DialogContent className="sm:max-w-2xl [--modal-w:min(92vw,42rem)]">
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle>{renewing ? 'Renew licence' : 'Issue licence'}</DialogTitle>
            <DialogDescription>
              After taking cash, MoMo or bank payment (or for free). Price: {formatGhs(price)} a year.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="pos-issue-machine">Machine code</Label>
                <PosMachineCodeInput
                  id="pos-issue-machine"
                  value={form.machineCode}
                  onChange={(value) => set('machineCode', value)}
                  readOnly={fixedMachine}
                  invalid={Boolean(errorFor('machineCode'))}
                  className={fixedMachine ? 'bg-muted' : undefined}
                />
                {errorFor('machineCode') ? (
                  <FieldError>{errorFor('machineCode')}</FieldError>
                ) : !fixedMachine ? (
                  <p className="text-xs text-muted-foreground">
                    The shop finds it in ABS POS on the Licence screen.
                  </p>
                ) : null}
              </div>

              {!machineProblem || form.duration === 'date' ? (
                <EndDatePreview
                  lookup={knownLookup}
                  duration={form.duration}
                  until={form.duration === 'date' ? form.until : null}
                />
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pos-issue-name">Name</Label>
                  <Input
                    id="pos-issue-name"
                    value={form.name}
                    onChange={(event) => set('name', event.target.value)}
                    autoComplete="off"
                    aria-invalid={errorFor('name') ? 'true' : undefined}
                  />
                  <FieldError>{errorFor('name')}</FieldError>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pos-issue-business">Business (optional)</Label>
                  <Input
                    id="pos-issue-business"
                    value={form.businessName}
                    onChange={(event) => set('businessName', event.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pos-issue-phone">Phone (optional)</Label>
                  <Input
                    id="pos-issue-phone"
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    onChange={(event) => set('phone', event.target.value)}
                    placeholder="e.g. 0244123456"
                    autoComplete="off"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pos-issue-email">Email (optional)</Label>
                  <Input
                    id="pos-issue-email"
                    type="email"
                    inputMode="email"
                    value={form.email}
                    onChange={(event) => set('email', event.target.value)}
                    autoComplete="off"
                    aria-invalid={errorFor('email') ? 'true' : undefined}
                  />
                  <FieldError>{errorFor('email')}</FieldError>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>How long</Label>
                  <Select value={form.duration} onValueChange={(value) => set('duration', value)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {YEAR_OPTIONS.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === '1' ? '1 year' : `${value} years`}
                        </SelectItem>
                      ))}
                      <SelectItem value="date">Until a date I choose</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.duration === 'date' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="pos-issue-until">Works until</Label>
                    <Input
                      id="pos-issue-until"
                      type="date"
                      min={today.add(1, 'day').format('YYYY-MM-DD')}
                      value={form.until}
                      onChange={(event) => set('until', event.target.value)}
                      aria-invalid={errorFor('until') ? 'true' : undefined}
                    />
                    <FieldError>{errorFor('until')}</FieldError>
                  </div>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Paid by</Label>
                  <Select value={form.method} onValueChange={(value) => set('method', value)}>
                    <SelectTrigger aria-invalid={errorFor('method') ? 'true' : undefined}>
                      <SelectValue placeholder="Choose how they paid" />
                    </SelectTrigger>
                    <SelectContent>
                      {METHOD_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError>{errorFor('method')}</FieldError>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pos-issue-amount">Amount (GH₵)</Label>
                  <Input
                    id="pos-issue-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={amountValue}
                    disabled={isFree}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, amount: event.target.value, amountTouched: true }))
                    }
                    aria-invalid={errorFor('amount') ? 'true' : undefined}
                  />
                  <FieldError>{errorFor('amount')}</FieldError>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pos-issue-note">Note (optional)</Label>
                <Textarea
                  id="pos-issue-note"
                  rows={2}
                  value={form.note}
                  onChange={(event) => set('note', event.target.value)}
                  placeholder="e.g. MoMo reference, or why it is free"
                />
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
                <label className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0">
                  <Checkbox
                    checked={Boolean(form.sendSms && phone)}
                    disabled={!phone}
                    onCheckedChange={(checked) => set('sendSms', checked === true)}
                  />
                  <span className={phone ? undefined : 'text-muted-foreground'}>
                    Send by SMS{phone ? '' : ' (add a phone number)'}
                  </span>
                </label>
                <label className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0">
                  <Checkbox
                    checked={Boolean(form.sendEmail && email)}
                    disabled={!email}
                    onCheckedChange={(checked) => set('sendEmail', checked === true)}
                  />
                  <span className={email ? undefined : 'text-muted-foreground'}>
                    Send by email{email ? '' : ' (add an email)'}
                  </span>
                </label>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {renewing ? 'Renew licence' : 'Issue licence'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default PosIssueLicenceDialog;
