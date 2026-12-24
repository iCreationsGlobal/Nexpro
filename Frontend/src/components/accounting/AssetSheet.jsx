import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { showError, showSuccess } from '../../utils/toast';
import { errorText } from './bankingUi';
import { dayLabel, kindLabel, monthLabel, refreshAssets, statusLabel, yearsLabel } from './fixedAssetUi';

const Row = ({ label, children, strong }) => (
  <div className={`flex justify-between gap-4 ${strong ? 'font-semibold text-foreground' : ''}`}>
    <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
    <dd className="text-right tabular-nums text-foreground">{children}</dd>
  </div>
);

/** One asset: what it is worth, what it has put in the books, and what can be done with it. */
const AssetSheet = ({ assetId, onClose, onEdit, onDispose }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(null);
  const query = useQuery({
    queryKey: ['fixedAssets', 'asset', activeTenantId, assetId],
    queryFn: () => accountingService.getFixedAsset(assetId),
    enabled: !!assetId,
    staleTime: 0,
    retry: (count, error) => count < 2 && !(error?.response?.status < 500),
  });
  const asset = assetId ? query.data?.data : null;
  const isActive = asset?.status === 'active';

  const act = useMutation({
    mutationFn: () => (confirm === 'delete' ? accountingService.deleteFixedAsset(asset.id) : accountingService.undoFixedAssetDisposal(asset.id)),
    onSuccess: () => {
      showSuccess(confirm === 'delete' ? `${asset.name} deleted` : `${asset.name} is back in use`);
      // Closed first, so the deleted asset is not asked for again.
      if (confirm === 'delete') onClose();
      setConfirm(null);
      refreshAssets(queryClient);
    },
    onError: (error) => { setConfirm(null); showError(error, errorText(error, 'Could not do that. Try again.')); },
  });

  return (
    <>
      <Sheet open={!!assetId} onOpenChange={(open) => { if (!open) onClose(); }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{asset?.name || 'Fixed asset'}</SheetTitle>
            <SheetDescription>{asset ? kindLabel(asset.kind) : ' '}</SheetDescription>
          </SheetHeader>
          {query.isLoading && <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>}
          {query.isError && !asset && (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">{errorText(query.error, 'Could not load this asset.')}</p>
              <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
            </div>
          )}
          {asset && (
            <div className="mt-4 space-y-6 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={isActive ? 'secondary' : 'outline'}>{statusLabel(asset.status)}</Badge>
                <span className="flex-1" />
                {isActive && <Button size="sm" onClick={() => onDispose(asset)}>Sell or remove</Button>}
                {!isActive && <Button size="sm" variant="outline" onClick={() => setConfirm('undo')}>Put back in use</Button>}
                <Button size="sm" variant="outline" onClick={() => onEdit(asset)}>Edit</Button>
              </div>
              <dl className="space-y-2">
                <Row label="Bought">{dayLabel(asset.purchaseDate)}</Row>
                {asset.booksDate !== asset.purchaseDate && <Row label="In your books from">{dayLabel(asset.booksDate)}</Row>}
                <Row label="How long it lasts">{yearsLabel(asset.lifeYears)}</Row>
                {asset.lifeYears && <Row label="Value at the end">{formatAmount(asset.salvageValue)}</Row>}
                <div className="space-y-2 border-t pt-2">
                  <Row label="Cost">{formatAmount(asset.cost)}</Row>
                  <Row label="Value lost so far">{formatAmount(asset.depreciation)}</Row>
                  {isActive && <Row label="Worth now" strong>{formatAmount(asset.value)}</Row>}
                </div>
                {asset.monthlyCharge > 0 && <Row label="Counts as a cost each month">{formatAmount(asset.monthlyCharge)}{asset.endsIn ? `, until ${monthLabel(asset.endsIn)}` : ''}</Row>}
                {!isActive && (
                  <div className="space-y-2 border-t pt-2">
                    <Row label={asset.status === 'sold' ? 'Sold on' : 'Thrown away on'}>{dayLabel(asset.disposalDate)}</Row>
                    {asset.status === 'sold' && <Row label="Received">{formatAmount(asset.proceeds)}</Row>}
                    <Row label={asset.disposalGain < 0 ? 'Loss' : 'Gain'} strong>{formatAmount(Math.abs(asset.disposalGain))}</Row>
                  </div>
                )}
              </dl>
              {asset.notes && <p className="whitespace-pre-wrap break-words text-foreground">{asset.notes}</p>}
              <section className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">In your books</h3>
                <ul className="divide-y">
                  {asset.entries.map((entry) => (
                    <li key={entry.id} className="flex items-start justify-between gap-4 py-2">
                      <span className="min-w-0 break-words text-foreground">
                        {entry.description}
                        <span className="block text-xs text-muted-foreground">{dayLabel(entry.date)}</span>
                      </span>
                      <span className="whitespace-nowrap tabular-nums text-foreground">{formatAmount(entry.amount)}</span>
                    </li>
                  ))}
                </ul>
              </section>
              <div className="border-t pt-4">
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm('delete')}>Delete</Button>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'delete' ? `Delete ${asset?.name}?` : `Put ${asset?.name} back in use?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'delete'
                ? `Everything it put in your books is taken back. Do this only if it was entered by mistake.${isActive ? ' If you no longer have it, choose “Sell or remove” instead.' : ''}`
                : 'The sale or removal is taken back, and it starts losing value again from where it stopped.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction loading={act.isPending} onClick={(event) => { event.preventDefault(); act.mutate(); }}>
              {confirm === 'delete' ? 'Delete' : 'Put back in use'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default AssetSheet;
