import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Download, Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateRangePicker, DATE_RANGE_PRESET_OPTIONS } from '@/components/ui/date-range-picker';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { methodLabel } from './supplierBillUi';
import supplierBillService from '../../services/supplierBillService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { useWorkspaceScope } from '../../hooks/useWorkspaceScope';
import { calculateDateRange } from '../../utils/dateRangePresets';
import { downloadStatementCsv, printReport } from '../../utils/ledgerReportExport';
import { showError } from '../../utils/toast';

const DAY = 'YYYY-MM-DD';
const show = (value) => dayjs(value).format('D MMM YYYY');

/**
 * Bills and payments for one supplier, with a running balance, to check against the supplier's own statement.
 * @param {{ supplier: null | { id: string, name: string }, onClose: () => void }} props
 */
const SupplierStatementSheet = ({ supplier, onClose }) => {
  const { activeTenant, activeTenantId } = useAuth();
  const { activeShopId, activeStudioLocationId } = useWorkspaceScope();
  const { formatAmount } = useCurrency();
  const printRef = useRef(null);
  const [preset, setPreset] = useState('thisYear');
  const [range, setRange] = useState(() => calculateDateRange('thisYear').map((d) => d.format(DAY)));
  const params = { startDate: range[0], endDate: range[1] };
  const businessName = activeTenant?.name || '';

  const statementQuery = useQuery({
    queryKey: ['supplierBills', 'statement', activeTenantId, activeShopId, activeStudioLocationId, supplier?.id, params],
    queryFn: () => supplierBillService.getStatement(supplier.id, params),
    enabled: !!supplier,
    staleTime: 0,
  });
  const data = supplier ? statementQuery.data?.data : null;
  const title = `Supplier statement: ${supplier?.name || ''}`;

  return (
    <Sheet open={!!supplier} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{supplier?.name}</SheetTitle>
          <SheetDescription>Compare this with the statement your supplier sends you.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <DateRangePicker
              range={{ from: dayjs(range[0]).toDate(), to: dayjs(range[1]).toDate() }}
              onSelect={(next) => {
                if (!next?.from || !next?.to) return;
                setPreset('custom');
                setRange([dayjs(next.from).format(DAY), dayjs(next.to).format(DAY)]);
              }}
              presets={DATE_RANGE_PRESET_OPTIONS}
              activePreset={preset}
              onPresetSelect={(key) => {
                setPreset(key);
                if (key !== 'custom') setRange(calculateDateRange(key).map((d) => d.format(DAY)));
              }}
              className="w-full border-border bg-card sm:w-auto sm:min-w-[240px]"
            />
            <div className="flex gap-2 sm:ml-auto">
              <Button
                variant="outline" size="sm" disabled={!data}
                onClick={() => { if (!printReport(printRef.current, { title, businessName })) showError(null, 'Allow pop-ups for this site to print the statement'); }}
              >
                <Printer className="mr-2 h-4 w-4" />Print or PDF
              </Button>
              <Button variant="outline" size="sm" disabled={!data} onClick={() => downloadStatementCsv(data, { businessName })}>
                <Download className="mr-2 h-4 w-4" />Excel (CSV)
              </Button>
            </div>
          </div>
          {statementQuery.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Preparing the statement…</p>}
          {statementQuery.isError && !data && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-destructive">{statementQuery.error?.response?.data?.message || 'Could not load the statement.'}</p>
              <Button variant="outline" size="sm" onClick={() => statementQuery.refetch()}>Try again</Button>
            </div>
          )}
          {data && (
            <div ref={printRef}>
              <h2 className="text-base font-semibold text-foreground">{title}</h2>
              <p className="mb-4 text-sm text-muted-foreground">{show(data.startDate)} to {show(data.endDate)}</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Transaction</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Owed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="text-muted-foreground">Owed before these dates</TableCell>
                    <TableCell /><TableCell />
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatAmount(data.opening)}</TableCell>
                  </TableRow>
                  {data.rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <span className="block text-foreground">{row.type === 'bill' ? row.number : `Payment for ${row.number}`}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[show(row.date), row.type === 'payment' && methodLabel(row.paymentMethod), row.reference].filter(Boolean).join(' · ')}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{row.billed ? formatAmount(row.billed) : ''}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{row.paid ? formatAmount(row.paid) : ''}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{formatAmount(row.balance)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow data-kind="total" className="font-semibold">
                    <TableCell>Total</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatAmount(data.billed)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatAmount(data.paid)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{formatAmount(data.closing)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default SupplierStatementSheet;
