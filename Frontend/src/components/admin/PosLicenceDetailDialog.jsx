import { useEffect, useState } from 'react';
import { CalendarClock, Eye, KeyRound, Mail, MessageSquare, Pencil, RotateCcw } from 'lucide-react';
import adminService from '../../services/adminService';
import { showError, showSuccess } from '../../utils/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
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
import { LicenceStatusBadge, PaymentStatusBadge } from './PosLicenceBadges';
import {
  codeKindLabel,
  formatDateTime,
  formatDay,
  formatGhs,
  formatMachineCode,
  formatYears,
  isValidEmail,
  paymentMethodLabel,
} from './posLicenceHelpers';

const Section = ({ title, action, children }) => (
  <section className="space-y-2">
    <div className="flex min-h-[36px] items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

const Detail = ({ label, children, wide = false }) => (
  <div className={wide ? 'sm:col-span-2' : undefined}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words text-sm text-foreground">{children || '—'}</dd>
  </div>
);

const formFrom = (licence) => ({
  name: licence?.name || '',
  businessName: licence?.businessName || '',
  phone: licence?.phone || '',
  email: licence?.email || '',
  notes: licence?.notes || '',
});

/**
 * One licence: customer details (editable), codes made for the machine, payments, and the actions
 * staff take. Remount it (new `key`) when a different licence opens.
 */
const PosLicenceDetailDialog = ({
  open,
  onOpenChange,
  licenceId,
  refreshKey = 0,
  canManage = false,
  onRenew,
  onSupportCode,
  onShowCode,
  onChanged,
}) => {
  const [licence, setLicence] = useState(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => formFrom(null));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!open || !licenceId) return undefined;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    adminService
      .getPosLicence(licenceId)
      .then((res) => {
        if (cancelled) return;
        if (res?.success && res.data) setLicence(res.data);
        else setLoadFailed(true);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadFailed(true);
        showError(error, 'Could not load this licence. Try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, licenceId, refreshKey, retryKey]);

  useEffect(() => {
    if (!open) setEditing(false);
  }, [open]);

  const codes = Array.isArray(licence?.codes) ? licence.codes : [];
  const payments = Array.isArray(licence?.payments) ? licence.payments : [];
  const hasLicenceCode = codes.some((code) => code.kind === 'licence');
  const hasLicence = Boolean(licence?.licensedUntil);

  const nameProblem = form.name.trim() ? null : "Enter the customer's name.";
  const emailProblem = form.email.trim() && !isValidEmail(form.email) ? 'Check the email address.' : null;

  const startEdit = () => {
    setForm(formFrom(licence));
    setShowErrors(false);
    setEditing(true);
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (nameProblem || emailProblem) {
      setShowErrors(true);
      return;
    }
    const payload = {
      name: form.name.trim(),
      businessName: form.businessName.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      notes: form.notes.trim() || null,
    };
    setSaving(true);
    try {
      const res = await adminService.updatePosLicence(licence.id, payload);
      setLicence((prev) => ({ ...prev, ...payload, ...(res?.data || {}) }));
      setEditing(false);
      showSuccess('Customer details saved');
      onChanged?.();
    } catch (error) {
      showError(error, 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const sendAgain = async (channel) => {
    if (!licence?.id) return;
    setSending(channel);
    try {
      const res = await adminService.sendPosLicenceCode(licence.id, channel);
      const to = res?.data?.to;
      showSuccess(to ? `Code sent to ${to}` : 'Code sent');
    } catch (error) {
      showError(error, 'Could not send the code. Try again.');
    } finally {
      setSending(null);
    }
  };

  const setField = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl [--modal-w:min(94vw,48rem)]">
        <DialogHeader>
          <DialogTitle className="truncate pr-10">
            {licence?.businessName || licence?.name || 'Licence'}
          </DialogTitle>
          <DialogDescription>ABS POS licence</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!licence && loadFailed && !loading ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <p className="text-sm text-muted-foreground">Could not load this licence.</p>
              <Button type="button" variant="outline" onClick={() => setRetryKey((key) => key + 1)}>
                Try again
              </Button>
            </div>
          ) : !licence ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs text-muted-foreground">Machine code</p>
                  <p translate="no" className="font-mono text-2xl font-semibold tracking-[0.15em]">
                    {formatMachineCode(licence.machineCode)}
                  </p>
                </div>
                <div className="space-y-1 sm:text-right">
                  <LicenceStatusBadge status={licence.status} />
                  <p className="text-sm font-medium text-foreground">
                    {!hasLicence
                      ? 'No licence yet'
                      : licence.status === 'expired'
                        ? `Ended ${formatDay(licence.licensedUntil)}`
                        : `Works until ${formatDay(licence.licensedUntil)}`}
                  </p>
                  <p className="text-xs text-muted-foreground">Paid {formatGhs(licence.totalPaidGhs)} in total</p>
                </div>
              </div>

              {canManage ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap">
                  <Button type="button" onClick={() => onRenew?.(licence)}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {hasLicence ? 'Renew' : 'Issue licence'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    loading={sending === 'sms'}
                    disabled={!hasLicenceCode || !licence.phone || Boolean(sending)}
                    title={!licence.phone ? 'Add a phone number first' : !hasLicenceCode ? 'No licence code yet' : undefined}
                    onClick={() => sendAgain('sms')}
                  >
                    <MessageSquare className="mr-2 h-4 w-4" />
                    Send again by SMS
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    loading={sending === 'email'}
                    disabled={!hasLicenceCode || !licence.email || Boolean(sending)}
                    title={!licence.email ? 'Add an email first' : !hasLicenceCode ? 'No licence code yet' : undefined}
                    onClick={() => sendAgain('email')}
                  >
                    <Mail className="mr-2 h-4 w-4" />
                    Send again by email
                  </Button>
                  <Button type="button" variant="outline" onClick={() => onSupportCode?.(licence, 'owner_reset')}>
                    <KeyRound className="mr-2 h-4 w-4" />
                    Owner PIN reset code
                  </Button>
                  <Button type="button" variant="outline" onClick={() => onSupportCode?.(licence, 'clock_reset')}>
                    <CalendarClock className="mr-2 h-4 w-4" />
                    Date reset code
                  </Button>
                  {hasLicenceCode && !licence.phone && !licence.email ? (
                    <p className="text-xs text-muted-foreground sm:col-span-2 lg:basis-full">
                      Add a phone number or email (Edit below) to send the code again.
                    </p>
                  ) : null}
                </div>
              ) : null}

              <Section
                title="Customer"
                action={
                  canManage && !editing ? (
                    <Button type="button" size="sm" variant="ghost" onClick={startEdit}>
                      <Pencil className="mr-1.5 h-3.5 w-3.5" />
                      Edit
                    </Button>
                  ) : null
                }
              >
                {editing ? (
                  <form onSubmit={saveEdit} className="space-y-3 rounded-lg border border-border p-3" noValidate>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="pos-edit-name">Name</Label>
                        <Input id="pos-edit-name" value={form.name} onChange={setField('name')} autoComplete="off" />
                        {showErrors && nameProblem ? <p className="text-sm text-destructive">{nameProblem}</p> : null}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="pos-edit-business">Business</Label>
                        <Input
                          id="pos-edit-business"
                          value={form.businessName}
                          onChange={setField('businessName')}
                          autoComplete="off"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="pos-edit-phone">Phone</Label>
                        <Input
                          id="pos-edit-phone"
                          type="tel"
                          inputMode="tel"
                          value={form.phone}
                          onChange={setField('phone')}
                          autoComplete="off"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="pos-edit-email">Email</Label>
                        <Input
                          id="pos-edit-email"
                          type="email"
                          inputMode="email"
                          value={form.email}
                          onChange={setField('email')}
                          autoComplete="off"
                        />
                        {showErrors && emailProblem ? <p className="text-sm text-destructive">{emailProblem}</p> : null}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pos-edit-notes">Notes</Label>
                      <Textarea id="pos-edit-notes" rows={2} value={form.notes} onChange={setField('notes')} />
                    </div>
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>
                        Cancel
                      </Button>
                      <Button type="submit" loading={saving}>
                        Save
                      </Button>
                    </div>
                  </form>
                ) : (
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-border p-3 sm:grid-cols-2">
                    <Detail label="Name">{licence.name}</Detail>
                    <Detail label="Business">{licence.businessName}</Detail>
                    <Detail label="Phone">{licence.phone}</Detail>
                    <Detail label="Email">{licence.email}</Detail>
                    <Detail label="Notes" wide>
                      {licence.notes}
                    </Detail>
                    <Detail label="First seen">{formatDay(licence.createdAt)}</Detail>
                    <Detail label="Last code made">{licence.lastCodeAt ? formatDateTime(licence.lastCodeAt) : null}</Detail>
                  </dl>
                )}
              </Section>

              <Section title={`Codes (${codes.length})`}>
                {codes.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                    No codes made yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {codes.map((code) => (
                      <li
                        key={code.id}
                        className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {codeKindLabel(code.kind)}
                            {code.kind === 'licence' ? ` · works until ${formatDay(code.date)}` : ''}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTime(code.createdAt)}
                            {code.issuedBy?.name
                              ? ` · by ${code.issuedBy.name}`
                              : code.source === 'paystack'
                                ? ' · paid online'
                                : ''}
                          </p>
                          {code.note ? <p className="mt-1 text-xs text-muted-foreground">{code.note}</p> : null}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="shrink-0"
                          onClick={() => onShowCode?.({ code, machineCode: licence.machineCode })}
                        >
                          <Eye className="mr-1.5 h-3.5 w-3.5" />
                          Show code
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title={`Payments (${payments.length})`}>
                {payments.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                    No payments yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {payments.map((payment) => (
                      <li
                        key={payment.id}
                        className="flex items-start justify-between gap-3 rounded-lg border border-border p-3"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {formatGhs(payment.amountGhs)}
                            {payment.years ? ` · ${formatYears(payment.years)}` : ''}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {paymentMethodLabel(payment.method)}
                            {payment.recordedBy?.name ? ` · by ${payment.recordedBy.name}` : ''}
                            {' · '}
                            {formatDateTime(payment.paidAt || payment.createdAt)}
                          </p>
                          {payment.reference ? (
                            <p className="break-all font-mono text-xs text-muted-foreground">{payment.reference}</p>
                          ) : null}
                        </div>
                        <PaymentStatusBadge status={payment.status} className="shrink-0" />
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {loading ? <p className="text-center text-xs text-muted-foreground">Updating…</p> : null}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PosLicenceDetailDialog;
