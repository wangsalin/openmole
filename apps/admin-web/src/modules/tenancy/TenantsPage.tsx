import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LayoutGrid, List, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  createResource,
  downloadTenantExport,
  getTenantOverview,
  getTenantsSummary,
  listResource,
  listTenantsPage,
  runResourceAction,
  transitionTenantLifecycle,
  updateResource,
} from '../../api';
import { useAuth } from '../../AuthContext';
import { columnLabels } from '../../shared/config/labels';
import { resourceConfigs, tenantOperationTabs } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import {
  canWriteTenantOperation,
  filterReadableTenantOperationTabs,
} from '../../shared/permissions/tenantOperations';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DataTable, type DataTableSort } from '../../shared/ui/DataTable';
import {
  DangerZone,
  DetailDrawer,
  DetailDrawerTab,
  useDrawerUrlState,
} from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { HeroBanner } from '../../shared/ui/HeroBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { ResourceDrawer } from '../../shared/ui/ResourceDrawer';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { tableSortToQuery } from '../../shared/ui/tableViewPreferences';
import { compactValues, formatCell, formatRecordValue } from '../../shared/utils/format';
import { ModuleTogglePanel } from '../apps/AppModulesDrawer';
import {
  resolveTenantExportFilename,
  triggerTenantExportDownload,
} from './tenantExport';
import { TenantWalletPanel } from './TenantWalletPanel';
import './tenancy-ios.css';

const tenantStatusBadgeTone: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  pending_review: 'warning',
  overdue: 'warning',
  disabled: 'danger',
  suspended: 'danger',
  rejected: 'danger',
  archived: 'neutral',
  expired: 'neutral',
};

const tenantStatusDisplay: Record<string, string> = {
  active: '正常',
  pending_review: '待审核',
  disabled: '已冻结',
  suspended: '已冻结',
  archived: '已注销',
  expired: '已过期',
  rejected: '已驳回',
  overdue: '已逾期',
};

const TENANT_ALL_COLUMNS = [
  'name',
  'appId',
  'tenantType',
  'contactName',
  'phone',
  'email',
  'industry',
  'region',
  'status',
  'expiredAt',
  'createdAt',
  'updatedAt',
];
const TENANT_PREFERRED_COLUMNS = [
  'name',
  'appId',
  'tenantType',
  'contactName',
  'email',
  'status',
  'createdAt',
];
const TENANT_SORTABLE_COLUMNS = [
  'name',
  'status',
  'expiredAt',
  'createdAt',
  'updatedAt',
];
const TENANT_STATUS_FILTERS = new Set([
  'all',
  'pending_review',
  'active',
  'rejected',
  'disabled',
  'suspended',
  'archived',
  'overdue',
  'expired',
]);

function resolveTenantLifecycle(row?: Record<string, unknown>) {
  if (!row) return 'active';
  if (typeof row.lifecycleStatus === 'string' && row.lifecycleStatus) return row.lifecycleStatus;
  if (row.deletedAt) return 'archived';
  if (row.status === 'disabled') return 'suspended';
  return String(row.status ?? 'active');
}

export function TenantsPage({
  title,
  canViewWallet = false,
  canAdjustWallet = false,
}: {
  title: string;
  canViewWallet?: boolean;
  canAdjustWallet?: boolean;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const config = resourceConfigs['/admin/v1/tenants'];
  const drawerUrl = useDrawerUrlState({ defaultTab: 'overview' });

  const [statusTab, setStatusTab] = useState<string>('all');
  const [expiring7dOnly, setExpiring7dOnly] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [appIdFilter, setAppIdFilter] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sort, setSort] = useState<DataTableSort>();
  const [selectedTenantIds, setSelectedTenantIds] = useState<string[]>([]);
  const [toast, setToast] = useState<string>();

  const [formDrawer, setFormDrawer] = useState<{
    mode: 'create' | 'edit';
    row?: Record<string, unknown>;
  }>();
  const [lifecycleConfirm, setLifecycleConfirm] = useState<{
    tenant: Record<string, unknown>;
    action: 'suspend' | 'restore' | 'archive';
  }>();
  const [memberDisableTarget, setMemberDisableTarget] = useState<{
    tenantId: string;
    membershipId: string;
  }>();

  // Member creation state for drawer
  const [memberValues, setMemberValues] = useState<Record<string, string>>({
    email: '',
    displayName: '',
    password: '',
    roleId: '',
  });

  // Billing sub-tab state for drawer
  const [billingTab, setBillingTab] = useState<(typeof tenantOperationTabs)[number]['key']>('subscriptions');
  const [subscriptionValues, setSubscriptionValues] = useState({ planId: '', months: '1' });
  const [usageValues, setUsageValues] = useState({
    featureKey: '',
    metric: 'count',
    quantity: '1',
    sourceType: 'admin',
    sourceId: '',
  });
  const [entitlementValues, setEntitlementValues] = useState({
    featureKey: '',
    metric: 'count',
    quantity: '1',
  });
  const [entitlementResult, setEntitlementResult] = useState<Record<string, unknown>>();
  const [drawerMessage, setDrawerMessage] = useState<string>();

  const isPlatformAdmin = auth.roles.some(
    (role) => role.roleKey === 'platform_super_admin' && role.dataScope === 'platform',
  );
  const workspaceAppId = auth.activeContext?.appId;
  const isAppWorkspace = Boolean(
    workspaceAppId &&
      !auth.activeContext?.tenantId &&
      auth.roles.some(
        (role) => role.dataScope === 'app' && role.appId === workspaceAppId && role.tenantId === null,
      ),
  );
  const canCreate =
    (isPlatformAdmin || isAppWorkspace) &&
    permissions.can('tenant.create');
  const canRead = permissions.can('tenant.read');
  const canExportTenant = permissions.can('tenant.export');
  const canUpdateTenant = permissions.can('tenant.update');
  const canInitRoles = permissions.can('permission.role.create');
  const canReadMembers = permissions.can('tenant.member.read');
  const canCreateMember = permissions.can('tenant.member.create');
  const canDisableMember = permissions.can('tenant.member.disable');
  const canReadRoles = permissions.can('permission.role.read');
  const canReadAudit = permissions.can('system.audit.read');
  const canReadWallet =
    canViewWallet && permissions.can('finance.wallet.read');
  const canAdjustTenantWallet =
    canAdjustWallet && permissions.can('finance.wallet.adjust');
  const canOpenSubscription = canWriteTenantOperation(
    'subscriptions',
    permissions,
  );
  const canRecordUsage = canWriteTenantOperation('ledger', permissions);
  const canCheckEntitlement = canWriteTenantOperation('quotas', permissions);
  const canReadPlans = permissions.can('billing.plan.read');
  const canReadFeatures = permissions.can('billing.feature.read');
  const readableBillingTabs = filterReadableTenantOperationTabs(
    tenantOperationTabs.filter((tab) => tab.key !== 'audit'),
    permissions,
  );
  const effectiveBillingTab = readableBillingTabs.some(
    (tab) => tab.key === billingTab,
  )
    ? billingTab
    : readableBillingTabs[0]?.key;
  const activeBillingConfig = tenantOperationTabs.find(
    (tab) => tab.key === effectiveBillingTab,
  );

  const listFilters = useMemo(() => {
    const mappedStatus = statusTab === 'all' ? '' : statusTab;
    return compactValues({
      status: mappedStatus,
      expiring7d: expiring7dOnly ? 'true' : '',
      search: searchTerm.trim(),
      appId: appIdFilter.trim(),
      page: String(page),
      pageSize: String(pageSize),
      ...tableSortToQuery(sort),
    });
  }, [appIdFilter, expiring7dOnly, page, pageSize, searchTerm, sort, statusTab]);

  const tenantFilterSnapshot = useMemo(
    () =>
      compactValues({
        status: statusTab === 'all' ? '' : statusTab,
        expiring7d: expiring7dOnly ? 'true' : '',
        search: searchTerm.trim(),
        appId: appIdFilter.trim(),
      }),
    [appIdFilter, expiring7dOnly, searchTerm, statusTab],
  );

  useEffect(() => {
    setSelectedTenantIds([]);
  }, [appIdFilter, expiring7dOnly, page, pageSize, searchTerm, sort, statusTab]);

  const tenantsQuery = useQuery({
    queryKey: ['tenants-page', auth.activeContext, listFilters],
    queryFn: ({ signal }) => listTenantsPage(auth.activeContext, listFilters, signal),
    enabled: canRead,
  });

  const summaryQuery = useQuery({
    queryKey: ['tenants-summary', auth.activeContext],
    queryFn: () => getTenantsSummary(auth.activeContext),
    retry: false,
    enabled: canRead,
  });

  const rows = tenantsQuery.data?.items ?? [];
  const selectedId = drawerUrl.selectedId;
  const allowedDrawerTabKeys = [
    'overview',
    ...(canReadMembers ? ['members'] : []),
    ...(readableBillingTabs.length ? ['billing'] : []),
    ...(canReadWallet ? ['wallet'] : []),
    ...(canReadAudit ? ['audit'] : []),
    'modules',
  ];
  const effectiveDrawerTab =
    drawerUrl.activeTab && allowedDrawerTabKeys.includes(drawerUrl.activeTab)
      ? drawerUrl.activeTab
      : 'overview';

  const overviewQuery = useQuery({
    queryKey: ['tenant-overview', selectedId, auth.activeContext],
    queryFn: () => getTenantOverview(selectedId!, auth.activeContext),
    enabled: Boolean(selectedId && canRead),
    retry: false,
  });

  const selectedTenant = useMemo(() => {
    if (!selectedId) return undefined;
    return (
      rows.find((row) => String(row.id) === selectedId) ??
      overviewQuery.data?.tenant
    );
  }, [overviewQuery.data?.tenant, rows, selectedId]);

  const selectedAppId =
    selectedTenant?.appId !== undefined && selectedTenant?.appId !== null
      ? String(selectedTenant.appId)
      : workspaceAppId ?? '';
  const scopedDrawerContext = useMemo(
    () => (selectedId ? { appId: selectedAppId || undefined, tenantId: selectedId } : undefined),
    [selectedAppId, selectedId],
  );

  const membersQuery = useQuery({
    queryKey: ['tenant-members', selectedId, scopedDrawerContext],
    queryFn: () =>
      listResource<Record<string, unknown>>(`/admin/v1/tenants/${selectedId}/members`, scopedDrawerContext),
    enabled: Boolean(
      selectedId && effectiveDrawerTab === 'members' && canReadMembers,
    ),
  });
  const rolesQuery = useQuery({
    queryKey: ['tenant-roles', selectedId, scopedDrawerContext],
    queryFn: () =>
      listResource<Record<string, unknown>>(`/admin/v1/tenants/${selectedId}/roles`, scopedDrawerContext),
    enabled: Boolean(
      selectedId &&
        effectiveDrawerTab === 'members' &&
        canCreateMember &&
        canReadRoles,
    ),
  });

  const billingRecords = useQuery({
    queryKey: [
      'tenant-operations',
      selectedId,
      selectedAppId,
      activeBillingConfig?.key,
    ],
    queryFn: () =>
      listResource<Record<string, unknown>>(
        activeBillingConfig!.endpoint,
        scopedDrawerContext,
        compactValues({ appId: selectedAppId, tenantId: selectedId ?? '' }),
      ),
    enabled: Boolean(
      selectedId &&
        effectiveDrawerTab === 'billing' &&
        activeBillingConfig,
    ),
  });
  const plansQuery = useQuery({
    queryKey: ['tenant-operation-plans', selectedAppId],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/plans', scopedDrawerContext, {
        appId: selectedAppId,
        status: 'active',
      }),
    enabled: Boolean(
      selectedId &&
        selectedAppId &&
        effectiveDrawerTab === 'billing' &&
        effectiveBillingTab === 'subscriptions' &&
        canOpenSubscription &&
        canReadPlans,
    ),
  });
  const featuresQuery = useQuery({
    queryKey: ['tenant-operation-features'],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/features', scopedDrawerContext, {
        status: 'active',
      }),
    enabled: Boolean(
      selectedId &&
        effectiveDrawerTab === 'billing' &&
        (effectiveBillingTab === 'ledger' ||
          effectiveBillingTab === 'quotas') &&
        canReadFeatures &&
        (canRecordUsage || canCheckEntitlement),
    ),
  });
  const auditLogsQuery = useQuery({
    queryKey: ['tenant-audit-logs', selectedId, scopedDrawerContext],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/audit-logs', scopedDrawerContext, {
        tenantId: selectedId ?? '',
        page: '1',
        pageSize: '20',
      }),
    enabled: Boolean(
      selectedId && effectiveDrawerTab === 'audit' && canReadAudit,
    ),
  });

  let drawerFormConfig = config;
  if (config && formDrawer) {
    const isEditing = formDrawer.mode === 'edit';
    drawerFormConfig = {
      ...config,
      fields: config.fields.flatMap((field) => {
        if (field.key === 'appId') {
          if (isEditing) return [];
          return [{ ...field, defaultValue: workspaceAppId, readOnly: !isPlatformAdmin }];
        }
        if (field.key === 'initializeRoles' && isEditing) return [];
        if (field.key.startsWith('owner') && (isEditing || !isPlatformAdmin)) return [];
        return [field];
      }),
    };
  }

  const saveMutation = useMutation({
    mutationFn: (values: Record<string, string>) => {
      const input =
        formDrawer?.mode === 'create' && !isPlatformAdmin
          ? { ...values, appId: workspaceAppId ?? '' }
          : values;
      const payload = config.transform ? config.transform(input, formDrawer?.mode ?? 'create') : compactValues(input);
      if (formDrawer?.mode === 'edit' && formDrawer.row?.id) {
        return updateResource(`/admin/v1/tenants/${String(formDrawer.row.id)}`, payload, auth.activeContext);
      }
      return createResource('/admin/v1/tenants', payload, auth.activeContext);
    },
    onSuccess: async () => {
      setFormDrawer(undefined);
      setToast(formDrawer?.mode === 'edit' ? '租户信息已更新' : '租户已创建');
      await queryClient.invalidateQueries({ queryKey: ['tenants-page'] });
      await queryClient.invalidateQueries({ queryKey: ['tenants-summary'] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-overview'] });
    },
  });

  const lifecycleMutation = useMutation({
    mutationFn: (input: { tenantId: string; action: 'suspend' | 'restore' | 'archive'; reason: string }) =>
      transitionTenantLifecycle(input.tenantId, input.action, input.reason, auth.activeContext),
    onSuccess: async (_data, variables) => {
      setLifecycleConfirm(undefined);
      const label =
        variables.action === 'suspend'
          ? '租户已冻结，关联会话已失效'
          : variables.action === 'restore'
            ? '租户已恢复正常'
            : '租户已注销';
      setToast(label);
      await queryClient.invalidateQueries({ queryKey: ['tenants-page'] });
      await queryClient.invalidateQueries({ queryKey: ['tenants-summary'] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-overview', variables.tenantId] });
    },
  });

  const initRolesMutation = useMutation({
    mutationFn: (tenantId: string) =>
      runResourceAction(`/admin/v1/tenants/${tenantId}/initialize-roles`, auth.activeContext),
    onSuccess: async () => {
      setDrawerMessage('租户默认角色已初始化');
      await queryClient.invalidateQueries({ queryKey: ['tenant-roles', selectedId] });
    },
  });

  const exportTenantMutation = useMutation({
    mutationFn: async (tenant: Record<string, unknown>) => {
      const tenantId = String(tenant.id ?? '').trim();
      if (!tenantId) throw new Error('缺少租户 ID');
      const result = await downloadTenantExport(tenantId, auth.activeContext);
      triggerTenantExportDownload(
        result.blob,
        resolveTenantExportFilename(result.filename, tenantId),
      );
      return tenantId;
    },
    onSuccess: () => {
      setDrawerMessage('租户数据已导出，下载已开始');
      setToast('租户数据已导出');
    },
    onError: () => {
      setDrawerMessage(undefined);
    },
  });

  const addMemberMutation = useMutation({
    mutationFn: () =>
      createResource(
        `/admin/v1/tenants/${selectedId}/members`,
        compactValues({ ...memberValues, email: memberValues.email.trim() }),
        scopedDrawerContext,
      ),
    onSuccess: async () => {
      setMemberValues({ email: '', displayName: '', password: '', roleId: '' });
      setDrawerMessage('成员已添加');
      await queryClient.invalidateQueries({ queryKey: ['tenant-members', selectedId] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-overview', selectedId] });
    },
  });

  const disableMemberMutation = useMutation({
    mutationFn: (input: { tenantId: string; membershipId: string }) =>
      runResourceAction(
        `/admin/v1/tenants/${input.tenantId}/members/${input.membershipId}/disable`,
        scopedDrawerContext,
      ),
    onSuccess: async () => {
      setMemberDisableTarget(undefined);
      setDrawerMessage('成员已禁用');
      await queryClient.invalidateQueries({ queryKey: ['tenant-members', selectedId] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-overview', selectedId] });
    },
  });

  const openSubscriptionMutation = useMutation({
    mutationFn: () =>
      createResource(
        '/admin/v1/subscriptions/open',
        {
          tenantId: selectedId,
          planId: subscriptionValues.planId,
          months: Number(subscriptionValues.months || 1),
        },
        scopedDrawerContext,
      ),
    onSuccess: async () => {
      setDrawerMessage('订阅已开通，额度已按套餐初始化');
      await queryClient.invalidateQueries({ queryKey: ['tenant-operations', selectedId] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-overview', selectedId] });
    },
  });

  const recordUsageMutation = useMutation({
    mutationFn: () =>
      createResource(
        '/admin/v1/usage/ledger',
        {
          appId: selectedAppId,
          tenantId: selectedId,
          featureKey: usageValues.featureKey,
          metric: usageValues.metric || 'count',
          quantity: Number(usageValues.quantity || 1),
          sourceType: usageValues.sourceType || undefined,
          sourceId: usageValues.sourceId || undefined,
        },
        scopedDrawerContext,
      ),
    onSuccess: async () => {
      setDrawerMessage('用量已记录，匹配周期内的额度已同步扣减');
      setUsageValues({ featureKey: '', metric: 'count', quantity: '1', sourceType: 'admin', sourceId: '' });
      await queryClient.invalidateQueries({ queryKey: ['tenant-operations', selectedId] });
    },
  });

  const checkEntitlementMutation = useMutation({
    mutationFn: () =>
      createResource<Record<string, unknown>>(
        '/admin/v1/usage/entitlements/check',
        {
          tenantId: selectedId,
          featureKey: entitlementValues.featureKey,
          metric: entitlementValues.metric || undefined,
          quantity: Number(entitlementValues.quantity || 1),
        },
        scopedDrawerContext,
      ),
    onSuccess: (result) => {
      setEntitlementResult(result);
      setDrawerMessage(result.allowed ? '权益检查通过' : '权益检查未通过');
    },
  });

  if (!canRead) {
    return (
      <AccessState
        title="无权查看租户"
        message="当前角色缺少 tenant.read 权限。"
      />
    );
  }

  const counts = summaryQuery.data ?? {
    all: tenantsQuery.data?.counts?.all ?? rows.length,
    active: tenantsQuery.data?.counts?.active,
    suspended: tenantsQuery.data?.counts?.suspended,
    archived: tenantsQuery.data?.counts?.archived,
    expiring7d: tenantsQuery.data?.counts?.expiring7d,
  };

  const suspendedCount = counts.suspended ?? 0;
  const archivedCount = counts.archived ?? 0;
  const expiring7dCount = counts.expiring7d ?? 0;

  const drawerTabs: DetailDrawerTab[] = selectedId
    ? [
        {
          key: 'overview',
          label: '概览',
          content: (
            <div className="drawer-tab-section">
              {overviewQuery.isError ? <ErrorBanner error={overviewQuery.error} /> : null}
              {exportTenantMutation.error ? (
                <ErrorBanner error={exportTenantMutation.error} />
              ) : null}
              {drawerMessage ? (
                <SuccessBanner message={drawerMessage} onClose={() => setDrawerMessage(undefined)} />
              ) : null}
              <div className="summary-kv-grid">
                <div className="summary-kv-card">
                  <span>当前状态</span>
                  <strong>
                    {tenantStatusDisplay[resolveTenantLifecycle(selectedTenant)] ??
                      resolveTenantLifecycle(selectedTenant)}
                  </strong>
                </div>
                <div className="summary-kv-card">
                  <span>成员总数</span>
                  <strong className="tabular-nums">
                    {overviewQuery.data?.memberCount ?? '—'}
                    {overviewQuery.data?.totalMemberCount !== undefined
                      ? ` / ${overviewQuery.data.totalMemberCount}`
                      : ''}
                  </strong>
                </div>
                <div className="summary-kv-card">
                  <span>近 30 天订单</span>
                  <strong className="tabular-nums">
                    {overviewQuery.data?.recentOrdersCount ?? '—'}
                  </strong>
                </div>
                <div className="summary-kv-card">
                  <span>当前有效订阅</span>
                  <strong>
                    {overviewQuery.data?.activeSubscription
                      ? `${overviewQuery.data.activeSubscription.planName ?? overviewQuery.data.activeSubscription.planId} (${overviewQuery.data.activeSubscription.status})`
                      : '暂无订阅'}
                  </strong>
                </div>
                <div className="summary-kv-card">
                  <span>配额使用率</span>
                  <strong className="tabular-nums">
                    {overviewQuery.data?.quotaSummary
                      ? `${overviewQuery.data.quotaSummary.utilizationPercent ?? 0}% (${overviewQuery.data.quotaSummary.totalUsed}/${overviewQuery.data.quotaSummary.totalLimit})`
                      : '—'}
                  </strong>
                </div>
              </div>

              {selectedTenant &&
              (canUpdateTenant || canInitRoles || canExportTenant) ? (
                <div className="drawer-toolbar-actions">
                  {canUpdateTenant ? (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setFormDrawer({ mode: 'edit', row: selectedTenant })}
                    >
                      编辑资料
                    </button>
                  ) : null}
                  {canInitRoles ? (
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={initRolesMutation.isPending}
                      onClick={() => initRolesMutation.mutate(selectedId)}
                    >
                      {initRolesMutation.isPending ? '初始化中…' : '初始化默认角色'}
                    </button>
                  ) : null}
                  {canExportTenant ? (
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={exportTenantMutation.isPending}
                      onClick={() => exportTenantMutation.mutate(selectedTenant)}
                    >
                      {exportTenantMutation.isPending ? '导出中…' : '导出数据'}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {selectedTenant ? (
                <div className="detail-list tenant-inline-detail">
                  {Object.entries(selectedTenant).map(([key, value]) => (
                    <div className="detail-row" key={key}>
                      <span>{columnLabels[key] ?? key}</span>
                      {value !== null && typeof value === 'object' ? (
                        <pre className="detail-json">{JSON.stringify(value, null, 2)}</pre>
                      ) : (
                        <strong>{formatRecordValue(key, value, tenantStatusDisplay)}</strong>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  {overviewQuery.isPending ? '正在加载租户详情…' : '未找到租户记录'}
                </div>
              )}
            </div>
          ),
        },
        ...(canReadMembers
          ? [
              {
                key: 'members',
                label: '成员',
                content: (
            <div className="drawer-tab-section">
              {addMemberMutation.error ? <ErrorBanner error={addMemberMutation.error} /> : null}
              {disableMemberMutation.error ? <ErrorBanner error={disableMemberMutation.error} /> : null}
              {drawerMessage ? (
                <SuccessBanner message={drawerMessage} onClose={() => setDrawerMessage(undefined)} />
              ) : null}
              {canCreateMember ? (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    addMemberMutation.mutate();
                  }}
                >
                  <label>
                    邮箱
                    <input
                      required
                      type="email"
                      value={memberValues.email}
                      onChange={(event) => setMemberValues({ ...memberValues, email: event.target.value })}
                    />
                  </label>
                  <label>
                    姓名
                    <input
                      value={memberValues.displayName}
                      onChange={(event) =>
                        setMemberValues({ ...memberValues, displayName: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    初始密码
                    <input
                      type="password"
                      minLength={8}
                      autoComplete="new-password"
                      value={memberValues.password}
                      onChange={(event) =>
                        setMemberValues({ ...memberValues, password: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    角色
                    <select
                      required
                      disabled={!canReadRoles}
                      value={memberValues.roleId}
                      onChange={(event) => setMemberValues({ ...memberValues, roleId: event.target.value })}
                    >
                      <option value="">请选择</option>
                      {(rolesQuery.data ?? []).map((role) => (
                        <option key={String(role.id)} value={String(role.id)}>
                          {String(role.name ?? role.roleKey ?? role.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={addMemberMutation.isPending || !canReadRoles}
                  >
                    {addMemberMutation.isPending ? '添加中' : '添加成员'}
                  </button>
                </form>
              ) : null}
              {canCreateMember && !canReadRoles ? (
                <p className="permission-note">
                  当前角色缺少 permission.role.read 权限，无法读取可分配角色。
                </p>
              ) : null}
              <DataTable
                rows={membersQuery.data ?? []}
                loading={membersQuery.isLoading}
                preferredColumns={['userId', 'roleId', 'status', 'createdAt']}
                actions={
                  canDisableMember
                    ? [
                        {
                          label: '禁用',
                          tone: 'danger',
                          onClick: (row) =>
                            setMemberDisableTarget({
                              tenantId: selectedId,
                              membershipId: String(row.id),
                            }),
                        },
                      ]
                    : undefined
                }
              />
            </div>
                ),
              },
            ]
          : []),
        ...(readableBillingTabs.length
          ? [
              {
                key: 'billing',
                label: '计费',
                content: (
            <div className="drawer-tab-section">
              <div className="tab-list" role="tablist" aria-label="计费与额度分区">
                {readableBillingTabs.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={effectiveBillingTab === tab.key}
                      className={effectiveBillingTab === tab.key ? 'tab-button active' : 'tab-button'}
                      onClick={() => setBillingTab(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
              </div>
              {drawerMessage ? (
                <SuccessBanner message={drawerMessage} onClose={() => setDrawerMessage(undefined)} />
              ) : null}
              {openSubscriptionMutation.error ? <ErrorBanner error={openSubscriptionMutation.error} /> : null}
              {recordUsageMutation.error ? <ErrorBanner error={recordUsageMutation.error} /> : null}
              {checkEntitlementMutation.error ? <ErrorBanner error={checkEntitlementMutation.error} /> : null}

              {effectiveBillingTab === 'subscriptions' &&
              canOpenSubscription ? (
                <>
                {!canReadPlans ? (
                  <p className="permission-note">
                    当前角色缺少 billing.plan.read 权限，无法读取可开通的套餐。
                  </p>
                ) : null}
                <form
                  className="inline-form operation-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    openSubscriptionMutation.mutate();
                  }}
                >
                  <label>
                    套餐
                    <select
                      required
                      disabled={!canReadPlans}
                      value={subscriptionValues.planId}
                      onChange={(event) =>
                        setSubscriptionValues({ ...subscriptionValues, planId: event.target.value })
                      }
                    >
                      <option value="">请选择</option>
                      {(plansQuery.data ?? []).map((plan) => (
                        <option key={String(plan.id)} value={String(plan.id)}>
                          {String(plan.name ?? plan.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    月数
                    <input
                      required
                      min="1"
                      type="number"
                      value={subscriptionValues.months}
                      onChange={(event) =>
                        setSubscriptionValues({ ...subscriptionValues, months: event.target.value })
                      }
                    />
                  </label>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={openSubscriptionMutation.isPending || !canReadPlans}
                  >
                    {openSubscriptionMutation.isPending ? '开通中' : '开通订阅'}
                  </button>
                </form>
                </>
              ) : null}

              {effectiveBillingTab === 'ledger' && canRecordUsage ? (
                <form
                  className="inline-form operation-form usage-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    recordUsageMutation.mutate();
                  }}
                >
                  <label>
                    功能
                    <select
                      required
                      disabled={!canReadFeatures}
                      value={usageValues.featureKey}
                      onChange={(event) =>
                        setUsageValues({ ...usageValues, featureKey: event.target.value })
                      }
                    >
                      <option value="">请选择</option>
                      {(featuresQuery.data ?? []).map((feature) => (
                        <option key={String(feature.id)} value={String(feature.featureKey)}>
                          {String(feature.name ?? feature.featureKey)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    指标
                    <input
                      required
                      value={usageValues.metric}
                      onChange={(event) => setUsageValues({ ...usageValues, metric: event.target.value })}
                    />
                  </label>
                  <label>
                    数量
                    <input
                      required
                      min="1"
                      type="number"
                      value={usageValues.quantity}
                      onChange={(event) =>
                        setUsageValues({ ...usageValues, quantity: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    来源
                    <input
                      value={usageValues.sourceType}
                      onChange={(event) =>
                        setUsageValues({ ...usageValues, sourceType: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    来源 ID
                    <input
                      value={usageValues.sourceId}
                      onChange={(event) =>
                        setUsageValues({ ...usageValues, sourceId: event.target.value })
                      }
                    />
                  </label>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={recordUsageMutation.isPending || !canReadFeatures}
                  >
                    {recordUsageMutation.isPending ? '记录中' : '记录用量'}
                  </button>
                </form>
              ) : null}
              {effectiveBillingTab === 'ledger' &&
              canRecordUsage &&
              !canReadFeatures ? (
                <p className="permission-note">
                  当前角色缺少 billing.feature.read 权限，无法读取可记录的功能项。
                </p>
              ) : null}

              {effectiveBillingTab === 'quotas' && canCheckEntitlement ? (
                <>
                  <form
                    className="inline-form operation-form quota-check-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      checkEntitlementMutation.mutate();
                    }}
                  >
                    <label>
                      功能
                      <select
                        required
                        disabled={!canReadFeatures}
                        value={entitlementValues.featureKey}
                        onChange={(event) =>
                          setEntitlementValues({ ...entitlementValues, featureKey: event.target.value })
                        }
                      >
                        <option value="">请选择</option>
                        {(featuresQuery.data ?? []).map((feature) => (
                          <option key={String(feature.id)} value={String(feature.featureKey)}>
                            {String(feature.name ?? feature.featureKey)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      指标
                      <input
                        value={entitlementValues.metric}
                        onChange={(event) =>
                          setEntitlementValues({ ...entitlementValues, metric: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      数量
                      <input
                        required
                        min="1"
                        type="number"
                        value={entitlementValues.quantity}
                        onChange={(event) =>
                          setEntitlementValues({ ...entitlementValues, quantity: event.target.value })
                        }
                      />
                    </label>
                    <button
                      className="secondary-button"
                      type="submit"
                      disabled={checkEntitlementMutation.isPending || !canReadFeatures}
                    >
                      {checkEntitlementMutation.isPending ? '检查中' : '检查权益'}
                    </button>
                  </form>
                  {entitlementResult ? (
                    <div className="operation-result">
                      <div className="detail-row">
                        <span>允许使用</span>
                        <strong>{formatCell(entitlementResult.allowed)}</strong>
                      </div>
                      <div className="detail-row">
                        <span>剩余额度</span>
                        <strong>{formatCell(entitlementResult.remaining)}</strong>
                      </div>
                      <div className="detail-row">
                        <span>原因</span>
                        <strong>{formatCell(entitlementResult.reason)}</strong>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
              {effectiveBillingTab === 'quotas' &&
              canCheckEntitlement &&
              !canReadFeatures ? (
                <p className="permission-note">
                  当前角色缺少 billing.feature.read 权限，无法读取可检查的功能项。
                </p>
              ) : null}

              <DataTable
                rows={billingRecords.data ?? []}
                loading={billingRecords.isLoading}
                preferredColumns={activeBillingConfig ? [...activeBillingConfig.columns] : []}
              />
            </div>
                ),
              },
            ]
          : []),
        ...(canReadWallet
          ? [
              {
                key: 'wallet',
                label: '钱包',
                content: (
                  <div className="drawer-tab-section">
                    {selectedId ? (
                      <TenantWalletPanel
                        tenantId={selectedId}
                        tenantName={String(selectedTenant?.name ?? selectedId)}
                        context={scopedDrawerContext}
                        canAdjust={canAdjustTenantWallet}
                      />
                    ) : null}
                  </div>
                ),
              },
            ]
          : []),
        ...(canReadAudit
          ? [
              {
                key: 'audit',
                label: '审计',
                content: (
                  <div className="drawer-tab-section">
                    <DataTable
                      rows={auditLogsQuery.data ?? overviewQuery.data?.recentAudits ?? []}
                      loading={auditLogsQuery.isLoading && overviewQuery.isLoading}
                      preferredColumns={['action', 'resource', 'resourceId', 'userId', 'createdAt']}
                    />
                  </div>
                ),
              },
            ]
          : []),
        {
          key: 'modules',
          label: '模块',
          content: (
            <div className="drawer-tab-section">
              {selectedAppId ? (
                <ModuleTogglePanel
                  scope="tenant"
                  appId={selectedAppId}
                  tenantId={selectedId}
                  context={scopedDrawerContext}
                />
              ) : (
                <div className="empty-state">缺少应用上下文，无法加载租户模块配置</div>
              )}
            </div>
          ),
        },
      ]
    : [];

  return (
    <div className="tenant-page tenancy-ios">
      <HeroBanner
        eyebrow="组织与权限"
        title={title}
        description="管理平台与各应用下的租户生命周期、成员权限、订阅配额与审计追踪。"
        statusLabel={
          suspendedCount > 0 || expiring7dCount > 0
            ? `${suspendedCount} 个冻结 · ${expiring7dCount} 个即将到期`
            : '租户状态正常'
        }
        statusTone={suspendedCount > 0 ? 'attention' : 'normal'}
        actions={
          <>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                void tenantsQuery.refetch();
                void summaryQuery.refetch();
              }}
            >
              <RefreshCw size={15} />
              刷新
            </button>
            {canCreate ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  saveMutation.reset();
                  setFormDrawer({ mode: 'create' });
                }}
              >
                <Plus size={15} />
                新建租户
              </button>
            ) : null}
          </>
        }
        kpis={[
          {
            key: 'all',
            label: '全部租户',
            value: counts.all ?? '—',
            hint: '查看全部租户',
            active: statusTab === 'all' && !expiring7dOnly,
            onClick: () => {
              setStatusTab('all');
              setExpiring7dOnly(false);
              setPage(1);
            },
          },
          {
            key: 'active',
            label: '正常运营',
            value: counts.active ?? '—',
            hint: '筛选正常租户',
            tone: 'success',
            active: statusTab === 'active' && !expiring7dOnly,
            onClick: () => {
              setStatusTab('active');
              setExpiring7dOnly(false);
              setPage(1);
            },
          },
          {
            key: 'suspended',
            label: '已冻结',
            value: counts.suspended ?? '—',
            hint: '会话已吊销，可恢复',
            tone: suspendedCount > 0 ? 'danger' : 'neutral',
            active: statusTab === 'suspended' && !expiring7dOnly,
            onClick: () => {
              setStatusTab('suspended');
              setExpiring7dOnly(false);
              setPage(1);
            },
          },
          {
            key: 'expiring7d',
            label: '7 日内到期',
            value: counts.expiring7d ?? '—',
            hint: expiring7dOnly ? '再次点击取消筛选' : '点击筛选即将到期租户',
            tone: expiring7dCount > 0 ? 'warning' : 'neutral',
            active: expiring7dOnly,
            onClick: () => {
              setExpiring7dOnly((prev) => !prev);
              setPage(1);
            },
          },
        ]}
      />

      <section className="panel">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}

        <StatusTabs
          ariaLabel="租户状态分段"
          activeKey={statusTab}
          onChange={(nextKey) => {
            setStatusTab(nextKey);
            setPage(1);
          }}
          tabs={[
            { key: 'all', label: '全部', count: counts.all },
            { key: 'active', label: '正常', count: counts.active, tone: 'success' },
            { key: 'suspended', label: '冻结', count: counts.suspended, tone: 'danger' },
            { key: 'archived', label: '已注销', count: counts.archived, tone: 'neutral' },
          ]}
          right={
            <div className="view-toggle" role="group" aria-label="视图切换">
              <button
                type="button"
                className={viewMode === 'table' ? 'active' : undefined}
                onClick={() => setViewMode('table')}
              >
                <List size={15} />
                列表
              </button>
              <button
                type="button"
                className={viewMode === 'card' ? 'active' : undefined}
                onClick={() => setViewMode('card')}
              >
                <LayoutGrid size={15} />
                卡片
              </button>
            </div>
          }
        />

        {suspendedCount > 0 || archivedCount > 0 ? (
          <div className="recovery-banner" role="region" aria-label="恢复队列提醒">
            <div className="recovery-banner-copy">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>
                恢复队列：当前有 <strong>{suspendedCount}</strong> 个已冻结租户、
                <strong>{archivedCount}</strong> 个已注销租户可核查与恢复。
              </span>
            </div>
            {statusTab !== 'suspended' ? (
              <button
                type="button"
                className="ghost-button compact-action"
                onClick={() => {
                  setStatusTab('suspended');
                  setPage(1);
                }}
              >
                查看冻结队列
              </button>
            ) : null}
          </div>
        ) : null}

        <form
          className="filter-bar"
          onSubmit={(event) => {
            event.preventDefault();
            setSearchTerm(searchDraft);
            setPage(1);
          }}
        >
          <label>
            <span>搜索租户</span>
            <input
              type="text"
              placeholder="名称 / 联系人 / 邮箱"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
            />
          </label>
          {isPlatformAdmin ? (
            <label>
              <span>应用 ID</span>
              <input
                type="text"
                placeholder="按 appId 筛选"
                value={appIdFilter}
                onChange={(event) => {
                  setAppIdFilter(event.target.value);
                  setPage(1);
                }}
              />
            </label>
          ) : null}
          <div className="filter-actions">
            <button type="submit" className="primary-button">
              筛选
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setSearchDraft('');
                setSearchTerm('');
                setAppIdFilter('');
                setStatusTab('all');
                setExpiring7dOnly(false);
                setPage(1);
              }}
            >
              重置
            </button>
          </div>
        </form>

        {tenantsQuery.error ? <ErrorBanner error={tenantsQuery.error} /> : null}
        {saveMutation.error && !formDrawer ? <ErrorBanner error={saveMutation.error} /> : null}
        {exportTenantMutation.error && !selectedId ? (
          <ErrorBanner error={exportTenantMutation.error} />
        ) : null}

        {viewMode === 'table' ? (
          <DataTable
            rows={rows}
            loading={tenantsQuery.isLoading}
            tableId="tenants"
            allColumns={TENANT_ALL_COLUMNS}
            preferredColumns={TENANT_PREFERRED_COLUMNS}
            sortableColumns={TENANT_SORTABLE_COLUMNS}
            serverSort={sort}
            onServerSortChange={(nextSort) => {
              setSort(nextSort);
              setPage(1);
            }}
            selectable
            selectedRowIds={selectedTenantIds}
            onSelectionChange={setSelectedTenantIds}
            filterSnapshot={tenantFilterSnapshot}
            onApplySavedView={(view) => {
              const nextStatus = view.filters.status ?? 'all';
              setStatusTab(
                TENANT_STATUS_FILTERS.has(nextStatus) ? nextStatus : 'all',
              );
              setExpiring7dOnly(view.filters.expiring7d === 'true');
              setSearchDraft(view.filters.search ?? '');
              setSearchTerm(view.filters.search ?? '');
              setAppIdFilter(view.filters.appId ?? '');
              setPage(1);
            }}
            exportFilename="tenants"
            statusLabels={tenantStatusDisplay}
            onView={(row) => drawerUrl.openDrawer(String(row.id), 'overview')}
            onEdit={
              canUpdateTenant
                ? (row) => {
                    saveMutation.reset();
                    setFormDrawer({ mode: 'edit', row });
                  }
                : undefined
            }
            extraActions={
              canReadMembers || readableBillingTabs.length || canExportTenant
                ? [
                    ...(canReadMembers
                      ? [
                          {
                            label: '成员',
                            onClick: (row: Record<string, unknown>) =>
                              drawerUrl.openDrawer(String(row.id), 'members'),
                          },
                        ]
                      : []),
                    ...(readableBillingTabs.length
                      ? [
                          {
                            label: '计费',
                            onClick: (row: Record<string, unknown>) =>
                              drawerUrl.openDrawer(String(row.id), 'billing'),
                          },
                        ]
                      : []),
                    ...(canExportTenant
                      ? [
                          {
                            label: '导出',
                            onClick: (row: Record<string, unknown>) =>
                              exportTenantMutation.mutate(row),
                          },
                        ]
                      : []),
                  ]
                : undefined
            }
          />
        ) : tenantsQuery.isLoading ? (
          <div className="empty-state">加载中</div>
        ) : !rows.length ? (
          <div className="empty-state">暂无租户数据</div>
        ) : (
          <div className="card-grid">
            {rows.map((row) => {
              const id = String(row.id);
              const status = resolveTenantLifecycle(row);
              const tone = tenantStatusBadgeTone[status] ?? 'neutral';
              return (
                <article key={id} className="entity-card">
                  <div className="entity-card-head">
                    <h3>{String(row.name ?? id)}</h3>
                    <span className={`status-badge badge-${tone}`}>
                      {tenantStatusDisplay[status] ?? status}
                    </span>
                  </div>
                  <div className="entity-card-meta">
                    <span>联系人：{formatCell(row.contactName)}</span>
                    <span>邮箱：{formatCell(row.email)}</span>
                    <span>行业 / 地区：{formatCell(row.industry)} / {formatCell(row.region)}</span>
                    <span>创建时间：{formatCell(row.createdAt)}</span>
                  </div>
                  <div className="entity-card-actions">
                    <button
                      type="button"
                      className="ghost-button compact-action"
                      onClick={() => drawerUrl.openDrawer(id, 'overview')}
                    >
                      详情
                    </button>
                    {canReadMembers ? (
                      <button
                        type="button"
                        className="ghost-button compact-action"
                        onClick={() => drawerUrl.openDrawer(id, 'members')}
                      >
                        成员
                      </button>
                    ) : null}
                    {readableBillingTabs.length ? (
                      <button
                        type="button"
                        className="ghost-button compact-action"
                        onClick={() => drawerUrl.openDrawer(id, 'billing')}
                      >
                        计费
                      </button>
                    ) : null}
                    {canExportTenant ? (
                      <button
                        type="button"
                        className="ghost-button compact-action"
                        disabled={exportTenantMutation.isPending}
                        onClick={() => exportTenantMutation.mutate(row)}
                      >
                        {exportTenantMutation.isPending ? '导出中' : '导出'}
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <PaginationBar
          page={page}
          itemCount={rows.length}
          showCount={tenantsQuery.isSuccess}
          pageSize={pageSize}
          pageSizeOptions={[20, 50, 100]}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          disablePrev={page === 1 || tenantsQuery.isFetching}
          disableNext={
            tenantsQuery.isFetching ||
            (tenantsQuery.data?.hasMore !== undefined
              ? !tenantsQuery.data.hasMore
              : rows.length < pageSize)
          }
        />
      </section>

      {drawerFormConfig && formDrawer ? (
        <ResourceDrawer
          config={drawerFormConfig}
          mode={formDrawer.mode}
          row={formDrawer.row}
          saving={saveMutation.isPending}
          error={saveMutation.error}
          onClose={() => setFormDrawer(undefined)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />
      ) : null}

      {selectedId ? (
        <DetailDrawer
          title={selectedTenant ? String(selectedTenant.name ?? selectedId) : '租户详情'}
          subtitle={`ID: ${selectedId}`}
          wide
          syncUrl
          entityId={selectedId}
          tabs={drawerTabs}
          activeTab={effectiveDrawerTab}
          onTabChange={drawerUrl.setTab}
          onClose={drawerUrl.closeDrawer}
          dangerZone={
            selectedTenant && canUpdateTenant ? (
              <DangerZone
                title="生命周期与高危操作"
                description="冻结或注销租户将立即吊销该租户所有成员会话并写入审计日志，操作须填写原因。"
              >
                {resolveTenantLifecycle(selectedTenant) !== 'suspended' &&
                resolveTenantLifecycle(selectedTenant) !== 'archived' ? (
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() =>
                      setLifecycleConfirm({ tenant: selectedTenant, action: 'suspend' })
                    }
                  >
                    冻结租户
                  </button>
                ) : null}
                {(resolveTenantLifecycle(selectedTenant) === 'suspended' ||
                  resolveTenantLifecycle(selectedTenant) === 'archived') ? (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() =>
                      setLifecycleConfirm({ tenant: selectedTenant, action: 'restore' })
                    }
                  >
                    恢复租户
                  </button>
                ) : null}
                {resolveTenantLifecycle(selectedTenant) !== 'archived' ? (
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() =>
                      setLifecycleConfirm({ tenant: selectedTenant, action: 'archive' })
                    }
                  >
                    注销租户
                  </button>
                ) : null}
              </DangerZone>
            ) : undefined
          }
        />
      ) : null}

      <DangerConfirmDialog
        open={Boolean(lifecycleConfirm) && canUpdateTenant}
        title={
          lifecycleConfirm?.action === 'suspend'
            ? '确认冻结租户'
            : lifecycleConfirm?.action === 'restore'
              ? '确认恢复租户'
              : '确认注销租户'
        }
        description={
          lifecycleConfirm?.action === 'suspend'
            ? `冻结租户“${String(lifecycleConfirm?.tenant.name ?? '')}”后，其成员访问令牌将立即失效。`
            : lifecycleConfirm?.action === 'restore'
              ? `恢复租户“${String(lifecycleConfirm?.tenant.name ?? '')}”至正常运营状态。`
              : `注销租户“${String(lifecycleConfirm?.tenant.name ?? '')}”将归档该租户并吊销成员会话。`
        }
        confirmLabel={
          lifecycleConfirm?.action === 'suspend'
            ? '确认冻结'
            : lifecycleConfirm?.action === 'restore'
              ? '确认恢复'
              : '确认注销'
        }
        tone={lifecycleConfirm?.action === 'restore' ? 'primary' : 'danger'}
        requireReason
        pending={lifecycleMutation.isPending}
        error={lifecycleMutation.error}
        onCancel={() => {
          lifecycleMutation.reset();
          setLifecycleConfirm(undefined);
        }}
        onConfirm={(reason) => {
          if (!lifecycleConfirm || !reason) return;
          lifecycleMutation.mutate({
            tenantId: String(lifecycleConfirm.tenant.id),
            action: lifecycleConfirm.action,
            reason,
          });
        }}
      />

      <DangerConfirmDialog
        open={Boolean(memberDisableTarget) && canDisableMember}
        title="确认禁用成员"
        description="禁用后该成员将无法访问当前租户工作空间。"
        confirmLabel="确认禁用"
        pending={disableMemberMutation.isPending}
        error={disableMemberMutation.error}
        onCancel={() => {
          disableMemberMutation.reset();
          setMemberDisableTarget(undefined);
        }}
        onConfirm={() => {
          if (!memberDisableTarget) return;
          disableMemberMutation.mutate(memberDisableTarget);
        }}
      />
    </div>
  );
}
