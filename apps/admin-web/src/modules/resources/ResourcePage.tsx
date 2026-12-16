import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createResource, listResource, updateResource } from '../../api';
import { useAuth } from '../../AuthContext';
import { resourceConfigs } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { hasTenantOperationReadAccess } from '../../shared/permissions/tenantOperations';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DataTable } from '../../shared/ui/DataTable';
import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { ResourceDrawer } from '../../shared/ui/ResourceDrawer';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues } from '../../shared/utils/format';
import { modelOptionsFromRecords } from '../ai/ModelFallbackChainEditor';
import { ProviderTestDrawer } from '../ai/ProviderTestDrawer';
import { AppModulesDrawer } from '../apps/AppModulesDrawer';
import { AppMembersDrawer } from '../apps/AppMembersDrawer';
import { FeatureManagementDrawer } from '../billing/FeatureManagementDrawer';
import { PlanFeaturesDrawer } from '../billing/PlanFeaturesDrawer';
import { TenantMembersDrawer } from '../tenancy/TenantMembersDrawer';
import { TenantOperationsDrawer } from '../tenancy/TenantOperationsDrawer';

export function ResourcePage({ title, endpoint }: { title: string; endpoint: string }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const config = resourceConfigs[endpoint];
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [drawer, setDrawer] = useState<{
    mode: 'create' | 'edit';
    row?: Record<string, unknown>;
  }>();
  const [detailRow, setDetailRow] = useState<Record<string, unknown>>();
  const [testProvider, setTestProvider] = useState<Record<string, unknown>>();
  const [membersTenant, setMembersTenant] = useState<Record<string, unknown>>();
  const [operationsTenant, setOperationsTenant] = useState<Record<string, unknown>>();
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [planFeaturesPlan, setPlanFeaturesPlan] = useState<Record<string, unknown>>();
  const [modulesApp, setModulesApp] = useState<Record<string, unknown>>();
  const [membersApp, setMembersApp] = useState<Record<string, unknown>>();
  const [toast, setToast] = useState<string>();
  const isTenantResource = endpoint === '/admin/v1/tenants';
  const isRoutesResource = endpoint === '/admin/v1/ai/routes';
  const isPlatformAdmin =
    permissions.isPlatformSuperAdmin ||
    auth.roles.some(
      (role) =>
        role.roleKey === 'platform_super_admin' &&
        role.dataScope === 'platform',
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
    Boolean(config) &&
    (!isTenantResource || isPlatformAdmin || isAppWorkspace) &&
    (!config?.createPermission || permissions.can(config.createPermission));
  let drawerConfig = config;
  if (isTenantResource && config && drawer) {
    const isEditing = drawer.mode === 'edit';
    drawerConfig = {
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
  const query = useQuery({
    queryKey: ['resource', endpoint, auth.activeContext, filters],
    queryFn: () => listResource<Record<string, unknown>>(endpoint, auth.activeContext, filters),
  });
  const modelsQuery = useQuery({
    queryKey: ['ai-model-options', auth.activeContext],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/ai/models', auth.activeContext),
    enabled: isRoutesResource,
    retry: false,
  });
  const routeModelOptions = isRoutesResource
    ? modelOptionsFromRecords(modelsQuery.data ?? [])
    : [];
  const selectedPrimaryModelId =
    drawer?.mode === 'edit' && typeof drawer.row?.primaryModelId === 'string'
      ? drawer.row.primaryModelId
      : '';
  const primaryModelOptions =
    selectedPrimaryModelId &&
    !routeModelOptions.some((option) => option.value === selectedPrimaryModelId)
      ? [
          { label: selectedPrimaryModelId, value: selectedPrimaryModelId },
          ...routeModelOptions,
        ]
      : routeModelOptions;
  if (isRoutesResource && config && drawer) {
    const baseConfig = drawerConfig ?? config;
    drawerConfig = {
      ...baseConfig,
      fields: baseConfig.fields.map((field) =>
        field.key === 'primaryModelId'
          ? {
              ...field,
              type: 'select' as const,
              options: primaryModelOptions,
              help: field.help ?? '选择路由主模型；主模型不可用时按回退链顺序尝试。',
            }
          : field,
      ),
    };
  }
  const saveMutation = useMutation({
    mutationFn: (values: Record<string, string>) => {
      if (!config) throw new Error('Unsupported resource');
      const input =
        isTenantResource && drawer?.mode === 'create' && !isPlatformAdmin
          ? { ...values, appId: workspaceAppId ?? '' }
          : values;
      const payload = config.transform
        ? config.transform(input, drawer?.mode ?? 'create')
        : compactValues(input);
      if (drawer?.mode === 'edit' && drawer.row?.id && endpoint !== '/admin/v1/system/settings') {
        return updateResource(`${endpoint}/${String(drawer.row.id)}`, payload, auth.activeContext);
      }
      return createResource(endpoint, payload, auth.activeContext);
    },
    onSuccess: async () => {
      setDrawer(undefined);
      setToast(drawer?.mode === 'edit' ? '已保存修改' : '已创建记录');
      await queryClient.invalidateQueries({ queryKey: ['resource', endpoint] });
    },
  });
  const actionMutation = useMutation({
    mutationFn: (input: { row: Record<string, unknown>; actionIndex: number }) => {
      const action = config?.actions?.[input.actionIndex];
      if (!action) throw new Error('Unsupported action');
      if (!confirmDangerAction(`确认执行“${action.label}”？`)) {
        return Promise.resolve(undefined);
      }
      return action.run(input.row, auth.activeContext);
    },
    onSuccess: async () => {
      setToast('操作已完成');
      await queryClient.invalidateQueries({ queryKey: ['resource', endpoint] });
    },
  });
  const visibleActions = (config?.actions ?? []).flatMap(
    (action, actionIndex) =>
      !action.permission || permissions.can(action.permission)
        ? [
            {
              label: action.label,
              tone: action.tone,
              onClick: (row: Record<string, unknown>) =>
                actionMutation.mutate({ row, actionIndex }),
            },
          ]
        : [],
  );
  const extraActions =
    endpoint === '/admin/v1/apps'
      ? [
          ...(permissions.can('app.update')
            ? [
                {
                  label: '模块配置',
                  onClick: (row: Record<string, unknown>) =>
                    setModulesApp(row),
                },
              ]
            : []),
          ...(isPlatformAdmin && permissions.can('app.update')
            ? [
                {
                  label: '成员',
                  onClick: (row: Record<string, unknown>) =>
                    setMembersApp(row),
                },
              ]
            : []),
        ]
      : endpoint === '/admin/v1/plans'
        ? permissions.can('billing.plan.update')
          ? [
              {
                label: '功能配置',
                onClick: (row: Record<string, unknown>) =>
                  setPlanFeaturesPlan(row),
              },
            ]
          : []
        : endpoint === '/admin/v1/tenants'
          ? [
              ...(hasTenantOperationReadAccess(permissions)
                ? [
                    {
                      label: '运营',
                      onClick: (row: Record<string, unknown>) =>
                        setOperationsTenant(row),
                    },
                  ]
                : []),
              ...(permissions.can('tenant.member.read')
                ? [
                    {
                      label: '成员',
                      onClick: (row: Record<string, unknown>) =>
                        setMembersTenant(row),
                    },
                  ]
                : []),
            ]
          : endpoint === '/admin/v1/ai/providers'
            ? permissions.can('ai.provider.read')
              ? [
                  {
                    label: '连通测试',
                    onClick: (row: Record<string, unknown>) =>
                      setTestProvider(row),
                  },
                ]
              : []
            : [];

  return (
    <Page
      title={title}
      right={
        config ? (
          <div className="page-actions">
            {endpoint === '/admin/v1/plans' &&
            permissions.can('billing.feature.read') ? (
              <button className="ghost-button" type="button" onClick={() => setFeaturesOpen(true)}>
                功能项
              </button>
            ) : null}
            {canCreate ? (
              <button
                className="secondary-button"
                onClick={() => {
                  saveMutation.reset();
                  setDrawer({ mode: 'create' });
                }}
              >
                新建
              </button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <section className="panel">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
        {config?.filters?.length ? (
          <FilterBar fields={config.filters} values={filters} onChange={setFilters} />
        ) : null}
        {query.error ? <ErrorBanner error={query.error} /> : null}
        {isRoutesResource && modelsQuery.error ? (
          <ErrorBanner error={modelsQuery.error} />
        ) : null}
        {saveMutation.error && !drawer ? <ErrorBanner error={saveMutation.error} /> : null}
        {actionMutation.error ? <ErrorBanner error={actionMutation.error} /> : null}
        <DataTable
          rows={query.data ?? []}
          loading={query.isLoading}
          preferredColumns={config?.columns}
          onView={(row) => setDetailRow(row)}
          onEdit={
            config &&
            config.allowEdit !== false &&
            (!config.editPermission ||
              permissions.can(config.editPermission))
              ? (row) => {
                  saveMutation.reset();
                  setDrawer({ mode: 'edit', row });
                }
              : undefined
          }
          actions={visibleActions.length ? visibleActions : undefined}
          extraActions={extraActions.length ? extraActions : undefined}
        />
      </section>
      {drawerConfig && drawer ? (
        <ResourceDrawer
          config={drawerConfig}
          mode={drawer.mode}
          row={drawer.row}
          saving={saveMutation.isPending}
          error={saveMutation.error}
          onClose={() => setDrawer(undefined)}
          onSubmit={(values) => saveMutation.mutate(values)}
          modelOptions={isRoutesResource ? primaryModelOptions : undefined}
          modelOptionsLoading={isRoutesResource && modelsQuery.isLoading}
        />
      ) : null}
      {detailRow ? (
        <DetailDrawer row={detailRow} title={`${title}详情`} onClose={() => setDetailRow(undefined)} />
      ) : null}
      {membersTenant ? (
        <TenantMembersDrawer
          tenant={membersTenant}
          context={auth.activeContext}
          onClose={() => setMembersTenant(undefined)}
        />
      ) : null}
      {operationsTenant ? (
        <TenantOperationsDrawer
          tenant={operationsTenant}
          onClose={() => setOperationsTenant(undefined)}
        />
      ) : null}
      {featuresOpen ? (
        <FeatureManagementDrawer
          context={auth.activeContext}
          onClose={() => setFeaturesOpen(false)}
        />
      ) : null}
      {planFeaturesPlan ? (
        <PlanFeaturesDrawer
          plan={planFeaturesPlan}
          context={auth.activeContext}
          onClose={() => setPlanFeaturesPlan(undefined)}
        />
      ) : null}
      {modulesApp ? (
        <AppModulesDrawer
          app={modulesApp}
          context={auth.activeContext}
          onClose={() => setModulesApp(undefined)}
        />
      ) : null}
      {membersApp ? (
        <AppMembersDrawer
          app={membersApp}
          context={auth.activeContext}
          onClose={() => setMembersApp(undefined)}
        />
      ) : null}
      {testProvider ? (
        <ProviderTestDrawer
          provider={testProvider}
          context={auth.activeContext}
          onClose={() => setTestProvider(undefined)}
        />
      ) : null}
    </Page>
  );
}
