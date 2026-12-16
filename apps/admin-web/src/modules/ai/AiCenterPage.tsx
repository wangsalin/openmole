import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { createResource, listResource, updateResource } from '../../api';
import { useAuth } from '../../AuthContext';
import { resourceConfigs } from '../../shared/config/resources';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DataTable } from '../../shared/ui/DataTable';
import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { ResourceDrawer } from '../../shared/ui/ResourceDrawer';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues } from '../../shared/utils/format';
import { modelOptionsFromRecords } from './ModelFallbackChainEditor';
import { ProviderTestDrawer } from './ProviderTestDrawer';
import './ai-ios.css';

const aiTabs = [
  { key: '/admin/v1/ai/providers', label: '提供商' },
  { key: '/admin/v1/ai/models', label: '模型' },
  { key: '/admin/v1/ai/routes', label: '路由' },
] as const;

export function AiCenterPage({ title }: { title: string }) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [endpoint, setEndpoint] = useState<(typeof aiTabs)[number]['key']>('/admin/v1/ai/providers');
  const [filtersByEndpoint, setFiltersByEndpoint] = useState<Record<string, Record<string, string>>>({});
  const [drawer, setDrawer] = useState<{
    mode: 'create' | 'edit';
    row?: Record<string, unknown>;
  }>();
  const [detailRow, setDetailRow] = useState<Record<string, unknown>>();
  const [testProvider, setTestProvider] = useState<Record<string, unknown>>();
  const [toast, setToast] = useState<string>();
  const isRoutesEndpoint = endpoint === '/admin/v1/ai/routes';
  const providers = useQuery({
    queryKey: ['ai-provider-options', auth.activeContext],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/ai/providers', auth.activeContext, {
        status: 'active',
      }),
  });
  const models = useQuery({
    queryKey: ['ai-model-options', auth.activeContext],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/ai/models', auth.activeContext),
    enabled: isRoutesEndpoint,
    retry: false,
  });
  const routeModelOptions = useMemo(() => {
    if (!isRoutesEndpoint) return [];
    const options = modelOptionsFromRecords(models.data ?? []);
    const selectedPrimaryId =
      drawer?.mode === 'edit' && typeof drawer.row?.primaryModelId === 'string'
        ? drawer.row.primaryModelId
        : '';
    return selectedPrimaryId &&
      !options.some((option) => option.value === selectedPrimaryId)
      ? [{ label: selectedPrimaryId, value: selectedPrimaryId }, ...options]
      : options;
  }, [drawer, isRoutesEndpoint, models.data]);
  const config = useMemo(() => {
    const base = resourceConfigs[endpoint];
    if (endpoint === '/admin/v1/ai/models') {
      return {
        ...base,
        fields: base.fields.map((field) =>
          field.key === 'providerId'
            ? {
                ...field,
                type: 'select' as const,
                options: (providers.data ?? []).map((provider) => ({
                  label: String(provider.name ?? provider.providerKey ?? provider.id),
                  value: String(provider.id),
                })),
              }
            : field,
        ),
      };
    }
    if (isRoutesEndpoint) {
      return {
        ...base,
        fields: base.fields.map((field) =>
          field.key === 'primaryModelId'
            ? {
                ...field,
                type: 'select' as const,
                options: routeModelOptions,
                help: field.help ?? '选择路由主模型；主模型不可用时按回退链顺序尝试。',
              }
            : field,
        ),
      };
    }
    return base;
  }, [endpoint, isRoutesEndpoint, providers.data, routeModelOptions]);
  const filters = filtersByEndpoint[endpoint] ?? {};
  const query = useQuery({
    queryKey: ['ai-resource', endpoint, auth.activeContext, filters],
    queryFn: () => listResource<Record<string, unknown>>(endpoint, auth.activeContext, filters),
  });
  const saveMutation = useMutation({
    mutationFn: (values: Record<string, string>) => {
      const payload = config.transform
        ? config.transform(values, drawer?.mode ?? 'create')
        : compactValues(values);
      if (drawer?.mode === 'edit' && drawer.row?.id) {
        return updateResource(`${endpoint}/${String(drawer.row.id)}`, payload, auth.activeContext);
      }
      return createResource(endpoint, payload, auth.activeContext);
    },
    onSuccess: async () => {
      setDrawer(undefined);
      setToast(drawer?.mode === 'edit' ? '已保存修改' : '已创建记录');
      await queryClient.invalidateQueries({ queryKey: ['ai-resource', endpoint] });
      await queryClient.invalidateQueries({ queryKey: ['ai-provider-options'] });
      await queryClient.invalidateQueries({ queryKey: ['ai-model-options'] });
    },
  });
  const actionMutation = useMutation({
    mutationFn: (input: { row: Record<string, unknown>; actionIndex: number }) => {
      const action = config.actions?.[input.actionIndex];
      if (!action) throw new Error('Unsupported action');
      if (!confirmDangerAction(`确认执行“${action.label}”？`)) return Promise.resolve(undefined);
      return action.run(input.row, auth.activeContext);
    },
    onSuccess: async () => {
      setToast('操作已完成');
      await queryClient.invalidateQueries({ queryKey: ['ai-resource', endpoint] });
      await queryClient.invalidateQueries({ queryKey: ['ai-provider-options'] });
      await queryClient.invalidateQueries({ queryKey: ['ai-model-options'] });
    },
  });

  return (
    <Page
      title={title}
      right={
        <button
          className="secondary-button"
          onClick={() => {
            saveMutation.reset();
            setDrawer({ mode: 'create' });
          }}
        >
          新建
        </button>
      }
    >
      <section className="panel ai-center-panel">
        <div className="tab-list" role="tablist" aria-label="AI 中心">
          {aiTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={endpoint === tab.key}
              className={endpoint === tab.key ? 'tab-button active' : 'tab-button'}
              onClick={() => {
                setEndpoint(tab.key);
                setDrawer(undefined);
                setDetailRow(undefined);
                setTestProvider(undefined);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
        {config.filters?.length ? (
          <FilterBar
            fields={config.filters}
            values={filters}
            onChange={(values) => setFiltersByEndpoint({ ...filtersByEndpoint, [endpoint]: values })}
          />
        ) : null}
        {query.error ? <ErrorBanner error={query.error} /> : null}
        {isRoutesEndpoint && models.error ? (
          <ErrorBanner error={models.error} />
        ) : null}
        {saveMutation.error && !drawer ? <ErrorBanner error={saveMutation.error} /> : null}
        {actionMutation.error ? <ErrorBanner error={actionMutation.error} /> : null}
        <DataTable
          rows={query.data ?? []}
          loading={query.isLoading}
          preferredColumns={config.columns}
          onView={(row) => setDetailRow(row)}
          onEdit={(row) => {
            saveMutation.reset();
            setDrawer({ mode: 'edit', row });
          }}
          actions={config.actions?.map((action, actionIndex) => ({
            label: action.label,
            tone: action.tone,
            onClick: (row) => actionMutation.mutate({ row, actionIndex }),
          }))}
          extraActions={
            endpoint === '/admin/v1/ai/providers'
              ? [
                  {
                    label: '连通测试',
                    onClick: (row) => setTestProvider(row),
                  },
                ]
              : undefined
          }
        />
      </section>
      {drawer ? (
        <ResourceDrawer
          config={config}
          mode={drawer.mode}
          row={drawer.row}
          saving={saveMutation.isPending}
          error={saveMutation.error}
          onClose={() => setDrawer(undefined)}
          onSubmit={(values) => saveMutation.mutate(values)}
          modelOptions={isRoutesEndpoint ? routeModelOptions : undefined}
          modelOptionsLoading={isRoutesEndpoint && models.isLoading}
        />
      ) : null}
      {detailRow ? (
        <DetailDrawer row={detailRow} title="AI 记录详情" onClose={() => setDetailRow(undefined)} />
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
