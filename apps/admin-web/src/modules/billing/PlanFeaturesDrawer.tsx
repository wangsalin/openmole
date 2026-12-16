import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createResource, listResource } from '../../api';
import { DataTable } from '../../shared/ui/DataTable';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { ActiveContext } from '../../types';

export function PlanFeaturesDrawer({
  plan,
  context,
  onClose,
}: {
  plan: Record<string, unknown>;
  context?: ActiveContext;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const planId = String(plan.id);
  const [values, setValues] = useState<Record<string, string>>({
    featureId: '',
    enabled: 'true',
    quotaType: 'count',
    quotaLimit: '',
    resetCycle: 'monthly',
  });
  const [message, setMessage] = useState<string>();
  const features = useQuery({
    queryKey: ['plan-feature-options'],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/features', context, {
        status: 'active',
      }),
  });
  const planFeatures = useQuery({
    queryKey: ['plan-features', planId, context],
    queryFn: () => listResource<Record<string, unknown>>(`/admin/v1/plans/${planId}/features`, context),
  });
  const attachFeature = useMutation({
    mutationFn: () =>
      createResource(
        `/admin/v1/plans/${planId}/features`,
        {
          featureId: values.featureId,
          enabled: values.enabled === 'true',
          quotaType: values.quotaType || undefined,
          quotaLimit: values.quotaLimit ? Number(values.quotaLimit) : undefined,
          resetCycle: values.resetCycle || undefined,
        },
        context,
      ),
    onSuccess: async () => {
      setMessage('套餐功能配置已保存');
      setValues({
        featureId: '',
        enabled: 'true',
        quotaType: 'count',
        quotaLimit: '',
        resetCycle: 'monthly',
      });
      await queryClient.invalidateQueries({ queryKey: ['plan-features', planId] });
    },
  });
  const rows = (planFeatures.data ?? []).map((item) => {
    const feature = item.feature as Record<string, unknown> | undefined;
    return {
      ...item,
      featureKey: feature?.featureKey,
      featureName: feature?.name,
    };
  });

  return (
    <DrawerFrame
      title="套餐功能配置"
      subtitle={String(plan.name ?? planId)}
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
    >
      <div className="members-content">
        {message ? <SuccessBanner message={message} onClose={() => setMessage(undefined)} /> : null}
        {attachFeature.error ? <ErrorBanner error={attachFeature.error} /> : null}
        <form
          className="inline-form plan-feature-form"
          onSubmit={(event) => {
            event.preventDefault();
            attachFeature.mutate();
          }}
        >
          <label>
            功能项
            <select
              required
              value={values.featureId}
              onChange={(event) => setValues({ ...values, featureId: event.target.value })}
            >
              <option value="">请选择</option>
              {(features.data ?? []).map((feature) => (
                <option key={String(feature.id)} value={String(feature.id)}>
                  {String(feature.name ?? feature.featureKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            启用
            <select
              value={values.enabled}
              onChange={(event) => setValues({ ...values, enabled: event.target.value })}
            >
              <option value="true">启用</option>
              <option value="false">停用</option>
            </select>
          </label>
          <label>
            额度类型
            <input
              value={values.quotaType}
              onChange={(event) => setValues({ ...values, quotaType: event.target.value })}
              placeholder="count"
            />
          </label>
          <label>
            额度上限
            <input
              min="0"
              type="number"
              value={values.quotaLimit}
              onChange={(event) => setValues({ ...values, quotaLimit: event.target.value })}
            />
          </label>
          <label>
            重置周期
            <input
              value={values.resetCycle}
              onChange={(event) => setValues({ ...values, resetCycle: event.target.value })}
              placeholder="monthly"
            />
          </label>
          <button className="primary-button" type="submit" disabled={attachFeature.isPending}>
            {attachFeature.isPending ? '保存中' : '保存配置'}
          </button>
        </form>
        {planFeatures.error ? <ErrorBanner error={planFeatures.error} /> : null}
        <DataTable
          rows={rows}
          loading={planFeatures.isLoading}
          preferredColumns={['featureKey', 'featureName', 'enabled', 'quotaType', 'quotaLimit', 'resetCycle']}
          onEdit={(row) =>
            setValues({
              featureId: String(row.featureId ?? ''),
              enabled: row.enabled === false ? 'false' : 'true',
              quotaType: String(row.quotaType ?? ''),
              quotaLimit: row.quotaLimit === undefined || row.quotaLimit === null ? '' : String(row.quotaLimit),
              resetCycle: String(row.resetCycle ?? ''),
            })
          }
        />
      </div>
    </DrawerFrame>
  );
}
