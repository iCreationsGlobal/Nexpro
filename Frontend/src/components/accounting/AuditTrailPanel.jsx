import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import accountingService from '../../services/accountingService';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../hooks/useCurrency';
import { useDebounce } from '../../hooks/useDebounce';
import { downloadAuditCsv } from '../../utils/ledgerReportExport';
import { showError } from '../../utils/toast';
import { ACTIONS, RECORD_TYPES, actionLabel, describeChanges, eventLink, personLabel, typeLabel } from './auditTrailUi';

const PAGE_SIZE = 50;
const EXPORT_LIMIT = 5000;
const ALL = 'all';
const NO_FILTERS = { type: ALL, action: ALL, userId: ALL, startDate: '', endDate: '' };

const Filter = ({ id, label, value, onChange, all, options }) => (
  <div className="space-y-1">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {options.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>
);

/** Who added, changed or deleted anything that affects the money. Admins only. */
const AuditTrailPanel = () => {
  const navigate = useNavigate();
  const { activeTenantId, activeTenant, hasFeature } = useAuth();
  const { formatAmount } = useCurrency();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const searchText = useDebounce(search.trim(), 300);

  const params = Object.fromEntries(Object.entries({ ...filters, search: searchText }).filter(([, value]) => value && value !== ALL));
  const query = useQuery({
    queryKey: ['auditTrail', activeTenantId, params, page],
    queryFn: () => accountingService.getAuditTrail({ ...params, page, limit: PAGE_SIZE }),
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === activeTenantId ? previous : undefined),
    staleTime: 0,
  });
  const data = query.data?.data;
  const rows = data?.rows || [];
  const pages = Math.max(1, Math.ceil((data?.count || 0) / PAGE_SIZE));
  const isFiltered = Object.keys(params).length > 0;
  const setFilter = (key) => (value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  const handleExport = async () => {
    try {
      setExporting(true);
      const { data: all } = await accountingService.getAuditTrail({ ...params, page: 1, limit: EXPORT_LIMIT });
      downloadAuditCsv(
        all.rows.map((event) => [
          dayjs(event.createdAt).format('YYYY-MM-DD HH:mm'),
          personLabel(event),
          actionLabel(event.action),
          typeLabel(event.entityType),
          event.label || '',
          event.amount,
          [...describeChanges(event, formatAmount), event.note].filter(Boolean).join('; '),
        ]),
        { businessName: activeTenant?.name },
      );
      if (all.count > EXPORT_LIMIT) showError(null, `Only the latest ${EXPORT_LIMIT} of ${all.count} were exported. Choose shorter dates to get the rest.`);
    } catch (error) {
      showError(error, 'Could not export the audit trail');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex-1 basis-60 space-y-1">
            <CardTitle className="text-base">Audit trail</CardTitle>
            <p className="text-sm text-muted-foreground">Who added, changed or deleted anything that affects your money. Nobody can edit this list.</p>
          </div>
          <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting || !data?.count}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}Excel (CSV)
          </Button>
        </div>
        <div className="grid gap-3 pt-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="audit-search">Search</Label>
            <Input id="audit-search" value={search} placeholder="Number, name or reason" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </div>
          <Filter id="audit-type" label="Kind" all="Everything" value={filters.type} onChange={setFilter('type')} options={RECORD_TYPES} />
          <Filter id="audit-action" label="Action" all="Any action" value={filters.action} onChange={setFilter('action')} options={ACTIONS} />
          <Filter
            id="audit-person"
            label="Person"
            all="Everyone"
            value={filters.userId}
            onChange={setFilter('userId')}
            options={[...(data?.people || []).map(({ id, name }) => ({ value: id, label: name })), { value: 'automatic', label: 'Automatic' }]}
          />
          <div className="space-y-1">
            <Label htmlFor="audit-from">From</Label>
            <Input id="audit-from" type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={(event) => setFilter('startDate')(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="audit-to">To</Label>
            <Input id="audit-to" type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={(event) => setFilter('endDate')(event.target.value)} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {query.isError && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-destructive">{query.error?.response?.data?.message || 'Could not load the audit trail.'}</p>
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
          </div>
        )}
        {data && !query.isError && rows.length === 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">
              {isFiltered ? 'Nothing matches.' : 'Nothing yet. Changes made from now on will show here.'}
            </p>
            {isFiltered && <Button variant="outline" size="sm" onClick={() => { setFilters(NO_FILTERS); setSearch(''); setPage(1); }}>Clear filters</Button>}
          </div>
        )}
        {!query.isError && rows.length > 0 && (
          <ul className="divide-y">
            {rows.map((event) => {
              const link = eventLink(event);
              return (
                <li key={event.id} className="flex items-start justify-between gap-4 py-3 text-sm">
                  <div className="min-w-0 space-y-1">
                    <p className="break-words text-foreground">
                      <span className={event.action === 'deleted' ? 'font-medium text-destructive' : 'font-medium'}>{typeLabel(event.entityType)} {actionLabel(event.action).toLowerCase()}</span>
                      {event.label && <> · {event.label}</>}
                    </p>
                    {describeChanges(event, formatAmount).map((line) => <p key={line} className="break-words text-muted-foreground">{line}</p>)}
                    {event.note && <p className="break-words text-muted-foreground">Reason: {event.note}</p>}
                    <p className="text-xs text-muted-foreground">{personLabel(event)} · {dayjs(event.createdAt).format('D MMM YYYY, h:mm A')}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {event.amount !== null && <span className="whitespace-nowrap tabular-nums text-foreground">{formatAmount(event.amount)}</span>}
                    {link && hasFeature(link.feature) && (
                      <Button variant="ghost" size="sm" aria-label={`Open ${typeLabel(event.entityType).toLowerCase()} ${event.label || ''}`} onClick={() => navigate(link.to)}>Open</Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
            <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default AuditTrailPanel;
