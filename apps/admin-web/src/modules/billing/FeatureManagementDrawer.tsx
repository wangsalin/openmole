import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createResource, listResource, updateResource } from '../../api';
import { resourceConfigs } from '../../shared/config/resources';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DataTable } from '../../shared/ui/DataTable';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { ResourceDrawer } from '../../shared/ui/ResourceDrawer';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues } from '../../shared/utils/format';
import { ActiveContext } from '../../types';

export function FeatureManagementDrawer({
  context,
  onClose,
}: {
  context?: ActiveContext;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const config = resourceConfigs['/admin/v1/features'];
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [drawer, setDrawer] = useState<{
    mode: 'create' | 'edit';
    row?: Record<string, unknown>;
  }>();
  const [message, setMessage] = useState<string>();
  const features = useQuery({
    queryKey: ['billing-features', context, filters],
    queryFn: () => listResource<Record<string, unknown>>('/admin/v1/features', context, filters),
  });
  const saveFeature = useMutation({
    mutationFn: (values: Record<string, string>) => {
      const payload = config.transform
        ? config.transform(values, drawer?.mode ?? 'create')
        : compactValues(values);
      if (drawer?.mode === 'edit' && drawer.row?.id) {
        return updateResource(`/admin/v1/features/${String(drawer.row.id)}`, payload, context);
      }
      return createResource('/admin/v1/features', payload, context);
    },
    onSuccess: async () => {
      setDrawer(undefined);
      setMessage('功能项已保存');
      await queryClient.invalidateQueries({ queryKey: ['billing-features'] });
      await queryClient.invalidateQueries({ queryKey: ['tenant-operation-features'] });
    },
  });
  const actionMutation = useMutation({
    mutationFn: (input: { row: Record<string, unknown>; actionIndex: number }) => {
      const action = config.actions?.[input.actionIndex];
      if (!action) throw new Error('Unsupported action');
      if (!confirmDangerAction(`确认执行“${action.label}”？`)) return Promise.resolve(undefined);
      return action.run(input.row, context);
    },
    onSuccess: async () => {
      setMessage('操作已完成');
      await queryClient.invalidateQueries({ queryKey: ['billing-features'] });
    },
  });

  return (
    <DrawerFrame
      title="功能项管理"
      subtitle="维护可被套餐绑定和计量扣减的功能能力"
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
      extraOverlay={
        drawer ? (
          <ResourceDrawer
            config={config}
            mode={drawer.mode}
            row={drawer.row}
            saving={saveFeature.isPending}
            onClose={() => setDrawer(undefined)}
            onSubmit={(values) => saveFeature.mutate(values)}
          />
        ) : null
      }
    >
      <div className="members-content">
        {message ? <SuccessBanner message={message} onClose={() => setMessage(undefined)} /> : null}
        <div className="drawer-toolbar">
          <FilterBar fields={config.filters ?? []} values={filters} onChange={setFilters} />
          <button
            className="secondary-button"
            type="button"
            onClick={() => setDrawer({ mode: 'create' })}
          >
            新建功能项
          </button>
        </div>
        {features.error ? <ErrorBanner error={features.error} /> : null}
        {saveFeature.error ? <ErrorBanner error={saveFeature.error} /> : null}
        {actionMutation.error ? <ErrorBanner error={actionMutation.error} /> : null}
        <DataTable
          rows={features.data ?? []}
          loading={features.isLoading}
          preferredColumns={config.columns}
          onView={undefined}
          onEdit={(row) => setDrawer({ mode: 'edit', row })}
          actions={config.actions?.map((action, actionIndex) => ({
            label: action.label,
            tone: action.tone,
            onClick: (row) => actionMutation.mutate({ row, actionIndex }),
          }))}
        />
      </div>
    </DrawerFrame>
  );
}
