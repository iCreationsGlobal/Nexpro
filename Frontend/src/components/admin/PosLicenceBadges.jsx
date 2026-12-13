import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const TONES = {
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-red-200 bg-red-50 text-red-700',
  slate: 'border-slate-200 bg-slate-50 text-slate-600',
};

const LICENCE_STATUS = {
  active: { label: 'Active', tone: 'green' },
  expiring: { label: 'Ends soon', tone: 'amber' },
  expired: { label: 'Expired', tone: 'red' },
  none: { label: 'No licence', tone: 'slate' },
};

const PAYMENT_STATUS = {
  paid: { label: 'Paid', tone: 'green' },
  pending: { label: 'Pending', tone: 'amber' },
  failed: { label: 'Failed', tone: 'red' },
};

const ToneBadge = ({ meta, fallback, className }) => (
  <Badge variant="outline" className={cn('whitespace-nowrap', TONES[meta?.tone || 'slate'], className)}>
    {meta?.label || fallback || '—'}
  </Badge>
);

export const LicenceStatusBadge = ({ status, className }) => (
  <ToneBadge meta={LICENCE_STATUS[status]} fallback={status} className={className} />
);

export const PaymentStatusBadge = ({ status, className }) => (
  <ToneBadge meta={PAYMENT_STATUS[status]} fallback={status} className={className} />
);
