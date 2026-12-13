import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  CalendarClock,
  CalendarX,
  Eye,
  HardDriveDownload,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

import adminService from '../../services/adminService';
import DashboardStatsCard from '../../components/DashboardStatsCard';
import DashboardTable from '../../components/DashboardTable';
import { LicenceStatusBadge, PaymentStatusBadge } from '../../components/admin/PosLicenceBadges';
import PosIssueLicenceDialog from '../../components/admin/PosIssueLicenceDialog';
import PosLicenceCodeDialog from '../../components/admin/PosLicenceCodeDialog';
import PosLicenceDetailDialog from '../../components/admin/PosLicenceDetailDialog';
import PosSupportCodeDialog from '../../components/admin/PosSupportCodeDialog';
import {
  DEFAULT_POS_PRICE_GHS,
  formatDateTime,
  formatDay,
  formatGhs,
  formatMachineCode,
  formatYears,
  paymentMethodLabel,
} from '../../components/admin/posLicenceHelpers';
import { useDebounce } from '../../hooks/useDebounce';
import { useSmartSearch } from '../../context/SmartSearchContext';
import { usePlatformAdminPermissions } from '../../context/PlatformAdminPermissionsContext';
import { showError } from '../../utils/toast';
import { DEBOUNCE_DELAYS } from '../../constants';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const PAGE_SIZE = 20;

const LICENCE_FILTERS = [
  { value: 'all', label: 'All licences' },
  { value: 'active', label: 'Active' },
  { value: 'expiring', label: 'Ends within 30 days' },
  { value: 'expired', label: 'Expired' },
  { value: 'none', label: 'No licence (support codes only)' },
];

const PAYMENT_FILTERS = [
  { value: 'all', label: 'All payments' },
  { value: 'paid', label: 'Paid' },
  { value: 'pending', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
];

/** Wait for a closing dialog to hand back its history entry (phones) before the next one opens. */
const NEXT_DIALOG_DELAY_MS = 200;

const MachineCode = ({ value }) => (
  <span translate="no" className="whitespace-nowrap font-mono font-semibold tracking-wider">
    {formatMachineCode(value) || '—'}
  </span>
);

const Customer = ({ row }) => {
  const main = row.businessName || row.name;
  return (
    <div className="min-w-0">
      <p className="truncate font-medium">{main || '—'}</p>
      {row.businessName && row.name ? (
        <p className="truncate text-xs text-muted-foreground">{row.name}</p>
      ) : null}
    </div>
  );
};

const installerSubtitle = (download) => {
  if (!download) return 'No installer uploaded yet';
  const parts = [];
  if (download.uploadedAt) parts.push(`Uploaded ${formatDay(download.uploadedAt)}`);
  if (download.sizeBytes) parts.push(`${Math.round(Number(download.sizeBytes) / (1024 * 1024))} MB`);
  return parts.join(' · ') || 'Live on the server';
};

const installerVersion = (download) => {
  if (!download?.version) return '—';
  const version = String(download.version);
  return version.toLowerCase().startsWith('v') ? version : `v${version}`;
};

/**
 * Platform admin: ABS POS licences (offline Windows POS). Shops mostly buy online; staff see every
 * licence and payment, issue licences by hand, renew, make one-time support codes, re-send codes
 * and fix customer details.
 */
const AdminPosLicences = () => {
  const { searchValue, setPageSearchConfig } = useSmartSearch();
  const { hasPermission, loading: permissionsLoading } = usePlatformAdminPermissions();
  const canView = !permissionsLoading && hasPermission('billing.view');
  const canManage = !permissionsLoading && hasPermission('billing.manage');
  const debouncedSearch = useDebounce(searchValue, DEBOUNCE_DELAYS.SEARCH);

  const [tab, setTab] = useState('licences');

  const [licences, setLicences] = useState([]);
  const [summary, setSummary] = useState(null);
  const [licencesLoading, setLicencesLoading] = useState(true);
  const [licenceStatus, setLicenceStatus] = useState('all');
  const [licencePage, setLicencePage] = useState({ current: 1, pageSize: PAGE_SIZE, total: 0 });

  const [payments, setPayments] = useState([]);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [paymentPage, setPaymentPage] = useState({ current: 1, pageSize: PAGE_SIZE, total: 0 });

  // Each form dialog gets a new key when it opens, so it starts with a fresh form.
  const [issueDialog, setIssueDialog] = useState({ open: false, key: 0, initial: null });
  const [supportDialog, setSupportDialog] = useState({ open: false, key: 0, initial: null });
  const [detailDialog, setDetailDialog] = useState({ open: false, id: null });
  const [detailRefreshKey, setDetailRefreshKey] = useState(0);
  const [codeDialog, setCodeDialog] = useState({ open: false, result: null });

  // Plain values for the loaders (a field named `current` reads like a ref to the hooks linter).
  const { current: licencePageNumber, pageSize: licencePageSize } = licencePage;
  const { current: paymentPageNumber, pageSize: paymentPageSize } = paymentPage;

  const licenceRequest = useRef(0);
  const paymentRequest = useRef(0);
  const nextDialogTimer = useRef(null);

  useEffect(() => {
    setPageSearchConfig({
      scope: 'admin-pos-licences',
      placeholder: 'Search machine code, name, business, phone or email…',
    });
    return () => setPageSearchConfig(null);
  }, [setPageSearchConfig]);

  useEffect(() => {
    const timer = nextDialogTimer;
    return () => window.clearTimeout(timer.current);
  }, []);

  const loadLicences = useCallback(async () => {
    const requestId = ++licenceRequest.current;
    setLicencesLoading(true);
    try {
      const res = await adminService.getPosLicences({
        status: licenceStatus,
        search: debouncedSearch || undefined,
        page: licencePageNumber,
        limit: licencePageSize,
      });
      if (requestId !== licenceRequest.current) return;
      if (res?.success) {
        setLicences(Array.isArray(res.data) ? res.data : []);
        if (res.summary) setSummary(res.summary);
        setLicencePage((prev) => ({ ...prev, total: res.pagination?.total ?? 0 }));
      }
    } catch (error) {
      if (requestId === licenceRequest.current) showError(error, 'Could not load licences. Try again.');
    } finally {
      if (requestId === licenceRequest.current) setLicencesLoading(false);
    }
  }, [licenceStatus, debouncedSearch, licencePageNumber, licencePageSize]);

  const loadPayments = useCallback(async () => {
    const requestId = ++paymentRequest.current;
    setPaymentsLoading(true);
    try {
      const res = await adminService.getPosLicencePayments({
        status: paymentStatus,
        search: debouncedSearch || undefined,
        page: paymentPageNumber,
        limit: paymentPageSize,
      });
      if (requestId !== paymentRequest.current) return;
      if (res?.success) {
        setPayments(Array.isArray(res.data) ? res.data : []);
        setPaymentPage((prev) => ({ ...prev, total: res.pagination?.total ?? 0 }));
      }
    } catch (error) {
      if (requestId === paymentRequest.current) showError(error, 'Could not load payments. Try again.');
    } finally {
      if (requestId === paymentRequest.current) setPaymentsLoading(false);
    }
  }, [paymentStatus, debouncedSearch, paymentPageNumber, paymentPageSize]);

  // New search or filter: back to page 1.
  useEffect(() => {
    setLicencePage((prev) => (prev.current === 1 ? prev : { ...prev, current: 1 }));
  }, [licenceStatus, debouncedSearch]);

  useEffect(() => {
    setPaymentPage((prev) => (prev.current === 1 ? prev : { ...prev, current: 1 }));
  }, [paymentStatus, debouncedSearch]);

  useEffect(() => {
    if (canView) loadLicences();
  }, [canView, loadLicences]);

  useEffect(() => {
    if (canView && tab === 'payments') loadPayments();
  }, [canView, tab, loadPayments]);

  const refreshAll = useCallback(() => {
    loadLicences();
    if (tab === 'payments') loadPayments();
  }, [loadLicences, loadPayments, tab]);

  const openIssue = useCallback((licence = null) => {
    setIssueDialog((prev) => ({ open: true, key: prev.key + 1, initial: licence }));
  }, []);

  const openSupport = useCallback((licence = null, kind = 'owner_reset') => {
    setSupportDialog((prev) => ({
      open: true,
      key: prev.key + 1,
      initial: licence ? { machineCode: licence.machineCode, kind } : { kind },
    }));
  }, []);

  const openDetail = useCallback((id) => {
    if (id) setDetailDialog({ open: true, id });
  }, []);

  const showCode = useCallback((result) => {
    window.clearTimeout(nextDialogTimer.current);
    nextDialogTimer.current = window.setTimeout(
      () => setCodeDialog({ open: true, result }),
      NEXT_DIALOG_DELAY_MS,
    );
  }, []);

  const handleIssued = useCallback(
    (result) => {
      setIssueDialog((prev) => ({ ...prev, open: false }));
      showCode(result);
      refreshAll();
      setDetailRefreshKey((key) => key + 1);
    },
    [showCode, refreshAll],
  );

  const handleSupportMade = useCallback(
    (result) => {
      setSupportDialog((prev) => ({ ...prev, open: false }));
      showCode(result);
      refreshAll();
      setDetailRefreshKey((key) => key + 1);
    },
    [showCode, refreshAll],
  );

  const licenceColumns = useMemo(
    () => [
      {
        key: 'machineCode',
        label: 'Machine code',
        render: (value) => <MachineCode value={value} />,
      },
      {
        key: 'customer',
        label: 'Customer',
        render: (_, row) => <Customer row={row} />,
      },
      {
        key: 'licensedUntil',
        label: 'Works until',
        render: (value) => (value ? <span className="whitespace-nowrap">{formatDay(value)}</span> : 'No licence'),
      },
      {
        key: 'status',
        label: 'Status',
        mobileDashboardPlacement: 'headerEnd',
        render: (value) => <LicenceStatusBadge status={value} />,
      },
      {
        key: 'phone',
        label: 'Phone',
        render: (value) => value || '—',
      },
      {
        key: 'totalPaidGhs',
        label: 'Paid',
        render: (value) => <span className="whitespace-nowrap">{formatGhs(value)}</span>,
      },
      {
        key: 'actions',
        label: '',
        render: (_, row) => (
          <Button type="button" variant="outline" size="sm" onClick={() => openDetail(row.id)}>
            <Eye className="mr-1.5 h-4 w-4" />
            View
          </Button>
        ),
      },
    ],
    [openDetail],
  );

  const paymentColumns = useMemo(
    () => [
      {
        key: 'paidAt',
        label: 'Date',
        render: (_, row) => (
          <span className="whitespace-nowrap">{formatDateTime(row.paidAt || row.createdAt)}</span>
        ),
      },
      {
        key: 'machineCode',
        label: 'Machine code',
        render: (value) => <MachineCode value={value} />,
      },
      {
        key: 'amountGhs',
        label: 'Amount',
        render: (value, row) => (
          <div className="whitespace-nowrap">
            <p className="font-medium">{formatGhs(value)}</p>
            {row.years ? <p className="text-xs text-muted-foreground">{formatYears(row.years)}</p> : null}
          </div>
        ),
      },
      {
        key: 'status',
        label: 'Status',
        mobileDashboardPlacement: 'headerEnd',
        render: (value) => <PaymentStatusBadge status={value} />,
      },
      {
        key: 'customer',
        label: 'Customer',
        render: (_, row) => <Customer row={row} />,
      },
      {
        key: 'method',
        label: 'Paid by',
        render: (value, row) => (
          <div>
            <p>{paymentMethodLabel(value)}</p>
            {row.recordedBy?.name ? (
              <p className="text-xs text-muted-foreground">by {row.recordedBy.name}</p>
            ) : null}
          </div>
        ),
      },
      {
        key: 'reference',
        label: 'Reference',
        render: (value) =>
          value ? (
            <span className="block max-w-[180px] truncate font-mono text-xs" title={value}>
              {value}
            </span>
          ) : (
            '—'
          ),
      },
      {
        key: 'actions',
        label: '',
        render: (_, row) =>
          row.licenceId ? (
            <Button type="button" variant="outline" size="sm" onClick={() => openDetail(row.licenceId)}>
              <Eye className="mr-1.5 h-4 w-4" />
              Licence
            </Button>
          ) : null,
      },
    ],
    [openDetail],
  );

  if (!permissionsLoading && !hasPermission('billing.view')) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <h3 className="mb-2 text-lg font-semibold text-foreground">Access Denied</h3>
          <p className="text-muted-foreground">You don&apos;t have permission to view ABS POS licences.</p>
        </div>
      </div>
    );
  }

  const price = Number(summary?.priceGhs) > 0 ? Number(summary.priceGhs) : DEFAULT_POS_PRICE_GHS;
  const summaryLoading = !summary && licencesLoading;
  const download = summary?.download || null;
  const searching = Boolean(debouncedSearch);
  const listLoading = tab === 'licences' ? licencesLoading : paymentsLoading;

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="mb-1 text-2xl font-semibold text-foreground">ABS POS</h2>
          <p className="text-sm text-muted-foreground">
            Licences for the offline Windows POS. {formatGhs(price)} a year per computer.
          </p>
        </div>
        {canManage ? (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            <Button type="button" variant="outline" onClick={() => openSupport()}>
              <KeyRound className="mr-2 h-4 w-4" />
              Support code
            </Button>
            <Button type="button" onClick={() => openIssue()}>
              <Plus className="mr-2 h-4 w-4" />
              Issue licence
            </Button>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-5">
        <DashboardStatsCard
          title="Active"
          value={summary?.active ?? 0}
          icon={ShieldCheck}
          iconBgColor="#dcfce7"
          iconColor="#166534"
          loading={summaryLoading}
        />
        <DashboardStatsCard
          title="Ends within 30 days"
          value={summary?.expiring ?? 0}
          icon={CalendarClock}
          iconBgColor="#fef3c7"
          iconColor="#d97706"
          loading={summaryLoading}
        />
        <DashboardStatsCard
          title="Expired"
          value={summary?.expired ?? 0}
          icon={CalendarX}
          iconBgColor="#fee2e2"
          iconColor="#b91c1c"
          loading={summaryLoading}
        />
        <DashboardStatsCard
          title="Paid this year"
          value={formatGhs(summary?.paidThisYearGhs)}
          icon={Banknote}
          iconBgColor="#dbeafe"
          iconColor="#2563eb"
          loading={summaryLoading}
        />
        <DashboardStatsCard
          title="Installer on server"
          value={installerVersion(download)}
          subtitle={installerSubtitle(download)}
          comparisonColor={download ? '#64748b' : '#b45309'}
          icon={HardDriveDownload}
          iconBgColor="#f3e8ff"
          iconColor="#7e22ce"
          loading={summaryLoading}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="grid w-full grid-cols-2 sm:inline-flex sm:w-auto">
            <TabsTrigger value="licences">Licences</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2">
            {tab === 'licences' ? (
              <Select value={licenceStatus} onValueChange={setLicenceStatus}>
                <SelectTrigger className="min-w-0 flex-1 sm:w-[220px] sm:flex-none">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {LICENCE_FILTERS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select value={paymentStatus} onValueChange={setPaymentStatus}>
                <SelectTrigger className="min-w-0 flex-1 sm:w-[180px] sm:flex-none">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_FILTERS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button type="button" variant="outline" onClick={refreshAll} disabled={listLoading} className="shrink-0">
              {listLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Refresh
            </Button>
          </div>
        </div>

        <TabsContent value="licences" className="mt-0">
          <DashboardTable
            data={licences}
            columns={licenceColumns}
            loading={licencesLoading}
            title={null}
            pageSize={PAGE_SIZE}
            externalPagination={licencePage}
            onPageChange={(next) => setLicencePage((prev) => ({ ...prev, ...next }))}
            onCardClick={(row) => openDetail(row.id)}
            emptyDescription={
              searching || licenceStatus !== 'all'
                ? 'No licences match.'
                : 'No licences yet. They show here when a shop buys online or you issue one.'
            }
          />
        </TabsContent>

        <TabsContent value="payments" className="mt-0">
          <DashboardTable
            data={payments}
            columns={paymentColumns}
            loading={paymentsLoading}
            title={null}
            pageSize={PAGE_SIZE}
            externalPagination={paymentPage}
            onPageChange={(next) => setPaymentPage((prev) => ({ ...prev, ...next }))}
            onCardClick={(row) => openDetail(row.licenceId)}
            emptyDescription={searching || paymentStatus !== 'all' ? 'No payments match.' : 'No payments yet.'}
          />
        </TabsContent>
      </Tabs>

      <PosIssueLicenceDialog
        key={`issue-${issueDialog.key}`}
        open={issueDialog.open}
        onOpenChange={(open) => setIssueDialog((prev) => ({ ...prev, open }))}
        initial={issueDialog.initial}
        priceGhs={price}
        onIssued={handleIssued}
      />

      <PosSupportCodeDialog
        key={`support-${supportDialog.key}`}
        open={supportDialog.open}
        onOpenChange={(open) => setSupportDialog((prev) => ({ ...prev, open }))}
        initial={supportDialog.initial}
        onMade={handleSupportMade}
      />

      <PosLicenceDetailDialog
        key={`detail-${detailDialog.id || 'none'}`}
        open={detailDialog.open}
        onOpenChange={(open) => setDetailDialog((prev) => ({ ...prev, open }))}
        licenceId={detailDialog.id}
        refreshKey={detailRefreshKey}
        canManage={canManage}
        onRenew={(licence) => openIssue(licence)}
        onSupportCode={(licence, kind) => openSupport(licence, kind)}
        onShowCode={(result) => setCodeDialog({ open: true, result })}
        onChanged={loadLicences}
      />

      <PosLicenceCodeDialog
        open={codeDialog.open}
        onOpenChange={(open) => setCodeDialog((prev) => ({ ...prev, open }))}
        result={codeDialog.result}
      />
    </div>
  );
};

export default AdminPosLicences;
