import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import MobileFormDialog from '../MobileFormDialog';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';
import { errorText } from './bankingUi';
import { toAmount } from './supplierBillUi';
import { kindLabel, refreshAssets, today } from './fixedAssetUi';

const NONE = 'none';
const ORIGINS = [
  { value: 'money', label: 'Paid from an account' },
  { value: 'owned', label: 'Already owned before using these books' },
  { value: 'expense', label: 'Already entered as an expense or bill' },
];
const emptyForm = () => ({
  equipmentId: NONE, name: '', kind: '', purchaseDate: today(), cost: '', lifeYears: '', salvageValue: '', losesValue: true,
  origin: 'money', accountId: '', booksDate: dayjs().startOf('month').format('YYYY-MM-DD'), openingDepreciation: '', notes: '',
});

const Choice = ({ id, label, value, onChange, options, placeholder }) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>
);
const Amount = ({ id, label, help, ...props }) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" {...props} />
    {help && <p className="text-xs text-muted-foreground">{help}</p>}
  </div>
);

/**
 * Add a fixed asset, or change one. What it cost and how it was paid for cannot be changed afterwards.
 * @param {{ target: null | { asset?: object }, onClose: () => void, onSaved: (id: string) => void }} props
 */
const AssetFormDialog = ({ target, onClose, onSaved }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const asset = target?.asset;
  const [form, setForm] = useState(emptyForm);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!target) return;
    setForm(asset
      ? { ...emptyForm(), name: asset.name, notes: asset.notes || '', losesValue: asset.lifeYears !== null, lifeYears: asset.lifeYears ? String(asset.lifeYears) : '', salvageValue: asset.salvageValue ? String(asset.salvageValue) : '' }
      : emptyForm());
    setIsDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
  }, [target]);
  const change = (values) => { setForm((current) => ({ ...current, ...values })); setIsDirty(true); };

  const optionsQuery = useQuery({ queryKey: ['fixedAssets', 'options', activeTenantId], queryFn: accountingService.getFixedAssetOptions, enabled: !!target && !asset, staleTime: 0 });
  const options = optionsQuery.data?.data || { kinds: [], money: [], expenses: [], equipment: [] };
  const isActive = !asset || asset.status === 'active';
  const cost = asset ? asset.cost : toAmount(form.cost);
  const endValue = toAmount(form.salvageValue);
  const years = Number(form.lifeYears);
  const isLifeReady = !form.losesValue || (years > 0 && years <= 100);
  const isEndTooHigh = form.losesValue && cost > 0 && endValue > cost;
  const isBeforePurchase = !asset && form.origin === 'owned' && form.booksDate && form.booksDate < form.purchaseDate;
  const isFuture = !asset && (form.purchaseDate > today() || (form.origin === 'owned' && form.booksDate > today()));
  const ready = form.name.trim() && isLifeReady && !isEndTooHigh && (asset || (
    form.kind && form.purchaseDate && cost > 0 && !isFuture && (form.origin === 'owned' ? form.booksDate && !isBeforePurchase : form.accountId)
  ));

  const save = useMutation({
    mutationFn: () => {
      const life = { lifeYears: form.losesValue ? years : null, salvageValue: form.losesValue ? endValue : 0 };
      const words = { name: form.name.trim(), notes: form.notes };
      if (asset) return accountingService.updateFixedAsset(asset.id, { ...words, ...(isActive ? life : {}) });
      return accountingService.addFixedAsset({
        ...words,
        ...life,
        kind: form.kind,
        purchaseDate: form.purchaseDate,
        cost,
        origin: form.origin,
        ...(form.equipmentId !== NONE && { equipmentId: form.equipmentId }),
        ...(form.origin === 'owned' ? { booksDate: form.booksDate, openingDepreciation: form.openingDepreciation } : { accountId: form.accountId }),
      });
    },
    onSuccess: (response) => {
      showSuccess(asset ? 'Saved' : `${form.name.trim()} added`);
      refreshAssets(queryClient);
      onClose();
      onSaved(response.data.id);
    },
    onError: (error) => showError(error, errorText(error, 'Could not save this asset')),
  });

  const pickEquipment = (equipmentId) => {
    const item = options.equipment.find((option) => option.id === equipmentId);
    change({ equipmentId, ...(item && { name: item.name, ...(item.purchaseDate && { purchaseDate: item.purchaseDate }), ...(item.cost > 0 && { cost: String(item.cost) }) }) });
  };
  const pickKind = (kind) => {
    const suggested = options.kinds.find((option) => option.key === kind)?.years;
    change({ kind, losesValue: !!suggested, lifeYears: suggested ? String(suggested) : '' });
  };

  return (
    <MobileFormDialog
      open={!!target}
      onOpenChange={(open) => { if (!open) onClose(); }}
      isDirty={isDirty}
      title={asset ? `Edit ${asset.name}` : 'Add a fixed asset'}
      description={asset ? 'A new life or end value applies to the months still to come.' : 'Something you will keep and use for more than a year. Not stock you sell.'}
      footer={({ requestClose }) => (
        <>
          <Button type="button" variant="outline" onClick={requestClose}>Cancel</Button>
          <Button type="submit" form="asset-form" disabled={save.isPending || !ready}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
        </>
      )}
    >
      {target && (
        <form id="asset-form" className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (ready && !save.isPending) save.mutate(); }}>
          {optionsQuery.isError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">Could not load your accounts.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => optionsQuery.refetch()}>Try again</Button>
            </div>
          )}
          {!asset && options.equipment.length > 0 && (
            <Choice
              id="asset-equipment" label="From your Equipment page" value={form.equipmentId} onChange={pickEquipment}
              options={[{ value: NONE, label: 'No, enter it here' }, ...options.equipment.map((item) => ({ value: item.id, label: item.name }))]}
            />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="asset-name">Name</Label>
              <Input id="asset-name" value={form.name} maxLength={150} placeholder="Toyota Hiace, GT 1234-20" onChange={(event) => change({ name: event.target.value })} />
            </div>
            {!asset && (
              <Choice id="asset-kind" label="What is it?" value={form.kind} onChange={pickKind} placeholder="Choose" options={options.kinds.map(({ key }) => ({ value: key, label: kindLabel(key) }))} />
            )}
          </div>
          {!asset && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="asset-date">Date bought</Label>
                <Input id="asset-date" type="date" max={today()} value={form.purchaseDate} onChange={(event) => change({ purchaseDate: event.target.value })} />
              </div>
              <Amount id="asset-cost" label="What it cost" value={form.cost} onChange={(event) => change({ cost: event.target.value })} />
            </div>
          )}

          {isActive && (
            <div className="space-y-4 rounded-lg border border-border p-4">
              <div className="flex items-center gap-2">
                <Checkbox id="asset-loses" checked={form.losesValue} onCheckedChange={(checked) => change({ losesValue: checked === true })} />
                <Label htmlFor="asset-loses">It loses value as it is used</Label>
              </div>
              {form.losesValue && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="asset-life">Years it will last</Label>
                      <Input id="asset-life" type="number" inputMode="decimal" min="0" max="100" step="any" value={form.lifeYears} onChange={(event) => change({ lifeYears: event.target.value })} />
                      <p className="text-xs text-muted-foreground">Counted from the date it was bought.</p>
                    </div>
                    <Amount id="asset-end" label="Value at the end" help="What you could still sell it for. Leave blank for nothing." value={form.salvageValue} onChange={(event) => change({ salvageValue: event.target.value })} />
                  </div>
                  {isEndTooHigh && <p className="text-sm text-destructive">The value at the end is more than it cost.</p>}
                  {!asset && ready && (
                    <p className="text-sm text-muted-foreground">About {formatAmount((cost - endValue) / Math.max(1, Math.round(years * 12)))} a month will count as a cost, called Depreciation.</p>
                  )}
                </>
              )}
            </div>
          )}

          {!asset && (
            <>
              <Choice id="asset-origin" label="How was it paid for?" value={form.origin} onChange={(origin) => change({ origin, accountId: '' })} options={ORIGINS} />
              {form.origin === 'money' && (
                <Choice id="asset-account" label="Paid from" value={form.accountId} onChange={(accountId) => change({ accountId })} placeholder="Choose an account" options={options.money.map(({ id, name }) => ({ value: id, label: name }))} />
              )}
              {form.origin === 'expense' && (
                <>
                  <Choice id="asset-account" label="Entered under" value={form.accountId} onChange={(accountId) => change({ accountId })} placeholder="Choose the expense" options={options.expenses.map(({ id, name }) => ({ value: id, label: name }))} />
                  <p className="text-xs text-muted-foreground">
                    The cost moves out of that expense in your books, so it does not count twice. Keep the expense itself as it is. It still shows in full on your Expenses page.
                  </p>
                </>
              )}
              {form.origin === 'owned' && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="asset-books-date">Count it from</Label>
                      <Input id="asset-books-date" type="date" min={form.purchaseDate} max={today()} value={form.booksDate} onChange={(event) => change({ booksDate: event.target.value })} />
                    </div>
                    {form.losesValue && (
                      <Amount id="asset-worn" label="Value already lost by then" help="Leave blank to work it out." placeholder="Work it out" value={form.openingDepreciation} onChange={(event) => change({ openingDepreciation: event.target.value })} />
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">If you put it in your opening balances, take it out of there first, so it does not count twice.</p>
                  {isBeforePurchase && <p className="text-sm text-destructive">It cannot count from before it was bought.</p>}
                </>
              )}
              {isFuture && <p className="text-sm text-destructive">The date is in the future.</p>}
            </>
          )}
          <div className="space-y-2">
            <Label htmlFor="asset-notes">Notes</Label>
            <Textarea id="asset-notes" value={form.notes} maxLength={2000} placeholder="Serial number, where it is kept. Optional" onChange={(event) => change({ notes: event.target.value })} />
          </div>
        </form>
      )}
    </MobileFormDialog>
  );
};

export default AssetFormDialog;
