import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import MobileFormDialog from '../MobileFormDialog';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';
import { errorText } from './bankingUi';
import { toAmount } from './supplierBillUi';
import { refreshAssets, today } from './fixedAssetUi';

/** Record that an asset was sold or thrown away. */
const DisposeAssetDialog = ({ asset, onClose }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({});
  const [isDirty, setIsDirty] = useState(false);
  useEffect(() => {
    if (!asset) return;
    setForm({ type: 'sold', date: today(), proceeds: '', accountId: '' });
    setIsDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens, not when the asset refreshes
  }, [asset?.id]);
  const change = (values) => { setForm((current) => ({ ...current, ...values })); setIsDirty(true); };

  const optionsQuery = useQuery({ queryKey: ['fixedAssets', 'options', activeTenantId], queryFn: accountingService.getFixedAssetOptions, enabled: !!asset, staleTime: 0 });
  const isSold = form.type === 'sold';
  const isDateWrong = !!form.date && !!asset && (form.date > today() || form.date < asset.booksDate);
  const ready = form.date && !isDateWrong && (!isSold || (toAmount(form.proceeds) > 0 && form.accountId));

  const save = useMutation({
    mutationFn: () => accountingService.disposeFixedAsset(asset.id, { type: form.type, date: form.date, ...(isSold && { proceeds: toAmount(form.proceeds), accountId: form.accountId }) }),
    onSuccess: ({ data }) => {
      const result = data.gain === 0 ? '' : `. ${data.gain > 0 ? 'Gain' : 'Loss'} of ${formatAmount(Math.abs(data.gain))}`;
      showSuccess(`${asset.name} marked as ${isSold ? 'sold' : 'thrown away'}${result}`);
      refreshAssets(queryClient);
      onClose();
    },
    onError: (error) => showError(error, errorText(error, 'Could not save this')),
  });

  return (
    <MobileFormDialog
      open={!!asset}
      onOpenChange={(open) => { if (!open) onClose(); }}
      isDirty={isDirty}
      title={asset ? `Sell or remove ${asset.name}` : 'Sell or remove'}
      description={asset ? `It is worth ${formatAmount(asset.value)} in your books. Any difference from what you get shows as a gain or loss.` : ''}
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="dispose-form" disabled={save.isPending || !ready}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </>
      )}
    >
      {asset && (
        <form id="dispose-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (ready && !save.isPending) save.mutate(); }}>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="What happened to it">
            <Button type="button" variant={isSold ? 'default' : 'outline'} aria-pressed={isSold} onClick={() => change({ type: 'sold' })}>Sold</Button>
            <Button type="button" variant={isSold ? 'outline' : 'default'} aria-pressed={!isSold} onClick={() => change({ type: 'scrapped' })}>Thrown away or lost</Button>
          </div>
          <div className="space-y-2">
            <Label htmlFor="dispose-date">Date</Label>
            <Input id="dispose-date" type="date" min={asset.booksDate} max={today()} value={form.date || ''} onChange={(event) => change({ date: event.target.value })} />
            {isDateWrong && <p className="text-sm text-destructive">{form.date > today() ? 'The date is in the future.' : 'That is before it came into your books.'}</p>}
          </div>
          {isSold && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="dispose-amount">What you got for it</Label>
                <Input id="dispose-amount" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={form.proceeds || ''} onChange={(event) => change({ proceeds: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="dispose-account">Paid into</Label>
                <Select value={form.accountId || undefined} onValueChange={(accountId) => change({ accountId })}>
                  <SelectTrigger id="dispose-account"><SelectValue placeholder="Choose an account" /></SelectTrigger>
                  <SelectContent>{(optionsQuery.data?.data?.money || []).map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
                </Select>
                {optionsQuery.isError && <p className="text-sm text-destructive">Could not load your accounts. Close this and try again.</p>}
              </div>
            </div>
          )}
        </form>
      )}
    </MobileFormDialog>
  );
};

export default DisposeAssetDialog;
