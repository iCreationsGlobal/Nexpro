import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import AssetFormDialog from './AssetFormDialog';
import AssetSheet from './AssetSheet';
import DisposeAssetDialog from './DisposeAssetDialog';
import { errorText } from './bankingUi';
import { dayLabel, kindLabel, statusLabel } from './fixedAssetUi';

const linkClass = 'rounded text-left font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const AssetTable = ({ assets, isGone = false, onOpen, formatAmount }) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Asset</TableHead>
        <TableHead className="hidden sm:table-cell">{isGone ? 'Date' : 'Bought'}</TableHead>
        <TableHead className="hidden text-right sm:table-cell">Cost</TableHead>
        <TableHead className="hidden text-right md:table-cell">{isGone ? 'Received' : 'Value lost'}</TableHead>
        <TableHead className="text-right">{isGone ? 'Gain or loss' : 'Worth now'}</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {assets.map((asset) => (
        <TableRow key={asset.id}>
          <TableCell>
            <button type="button" className={linkClass} onClick={() => onOpen(asset.id)}>{asset.name}</button>
            <span className="block text-xs text-muted-foreground">{isGone ? statusLabel(asset.status) : kindLabel(asset.kind)}</span>
          </TableCell>
          <TableCell className="hidden whitespace-nowrap sm:table-cell">{dayLabel(isGone ? asset.disposalDate : asset.purchaseDate)}</TableCell>
          <TableCell className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">{formatAmount(asset.cost)}</TableCell>
          <TableCell className="hidden whitespace-nowrap text-right tabular-nums md:table-cell">{formatAmount(isGone ? asset.proceeds : asset.depreciation)}</TableCell>
          <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
            {isGone && asset.disposalGain < 0 ? `(${formatAmount(-asset.disposalGain)})` : formatAmount(isGone ? asset.disposalGain : asset.value)}
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

/**
 * Things the business keeps for years, and what they are worth.
 * @param {{ openAssetId?: string|null, onOpenAsset: (id: string|null) => void }} props The open asset lives in the page address, so it can be linked to.
 */
const FixedAssetsPanel = ({ openAssetId = null, onOpenAsset }) => {
  const { activeTenantId } = useAuth();
  const { formatAmount } = useCurrency();
  const [formTarget, setFormTarget] = useState(null);
  const [disposing, setDisposing] = useState(null);
  const query = useQuery({ queryKey: ['fixedAssets', 'list', activeTenantId], queryFn: accountingService.getFixedAssets, staleTime: 0 });
  const { assets = [], totals } = query.data?.data || {};
  const inUse = assets.filter((asset) => asset.status === 'active');
  const gone = assets.filter((asset) => asset.status !== 'active');

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-muted-foreground">Vehicles, machines, computers and other things you keep for years. Their cost is spread over the time you use them.</p>
        <Button onClick={() => setFormTarget({})}><Plus className="mr-2 h-4 w-4" />Add asset</Button>
      </div>

      {query.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading your assets…</p>}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">{errorText(query.error, 'Could not load your assets.')}</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
        </div>
      )}

      {inUse.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[['Worth now', totals.value], ['What they cost', totals.cost], ['Value lost so far', totals.depreciation], ['Cost each month', totals.monthlyCharge]].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-border bg-card p-4">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-foreground">{formatAmount(value)}</dd>
            </div>
          ))}
        </dl>
      )}

      {query.isSuccess && (
        <Card>
          <CardHeader><CardTitle className="text-base">In use</CardTitle></CardHeader>
          <CardContent>
            {inUse.length > 0
              ? <AssetTable assets={inUse} onOpen={onOpenAsset} formatAmount={formatAmount} />
              : <p className="py-6 text-center text-sm text-muted-foreground">{gone.length ? 'Nothing in use.' : 'No fixed assets yet. Add the first one, including anything you already own.'}</p>}
          </CardContent>
        </Card>
      )}
      {gone.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Sold or thrown away</CardTitle></CardHeader>
          <CardContent><AssetTable assets={gone} isGone onOpen={onOpenAsset} formatAmount={formatAmount} /></CardContent>
        </Card>
      )}

      <AssetSheet assetId={openAssetId} onClose={() => onOpenAsset(null)} onEdit={(asset) => setFormTarget({ asset })} onDispose={setDisposing} />
      <AssetFormDialog target={formTarget} onClose={() => setFormTarget(null)} onSaved={onOpenAsset} />
      <DisposeAssetDialog asset={disposing} onClose={() => setDisposing(null)} />
    </div>
  );
};

export default FixedAssetsPanel;
