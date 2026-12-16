import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createResource, listResource } from '../../api';
import { columnLabels } from '../../shared/config/labels';
import { tenantOperationTabs } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import {
  canReadTenantOperation,
  canWriteTenantOperation,
} from '../../shared/permissions/tenantOperations';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DataTable } from '../../shared/ui/DataTable';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues, formatCell } from '../../shared/utils/format';

export function TenantOperationsDrawer({
  tenant,
  onClose,
}: {
  tenant: Record<string, unknown>;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const [activeTab, setActiveTab] = useState<(typeof tenantOperationTabs)[number]['key']>('subscriptions');
  const [subscriptionValues, setSubscriptionValues] = useState<Record<string, string>>({
    planId: '',
    months: '1',
  });
  const [usageValues, setUsageValues] = useState<Record<string, string>>({
    featureKey: '',
    metric: 'count',
    quantity: '1',
    sourceType: 'admin',
    sourceId: '',
    costAmount: '',
    chargeAmount: '',
  });
  const [entitlementValues, setEntitlementValues] = useState<Record<string, string>>({
    featureKey: '',
    metric: 'count',
    quantity: '1',
  });
  const [entitlementResult, setEntitlementResult] = useState<Record<string, unknown>>();
  const [message, setMessage] = useState<string>();
  const readableTabs = tenantOperationTabs.filter((tab) =>
    canReadTenantOperation(tab.key, permissions),
  );
  const active =
    readableTabs.find((tab) => tab.key === activeTab) ?? readableTabs[0];
  const canOpenSubscription = canWriteTenantOperation(
    'subscriptions',
    permissions,
  );
  const canRecordUsage = canWriteTenantOperation('ledger', permissions);
  const canCheckEntitlement = canWriteTenantOperation('quotas', permissions);
  const canReadPlans = permissions.can('billing.plan.read');
  const canReadFeatures = permissions.can('billing.feature.read');
  const canReadLedger = canReadTenantOperation('ledger', permissions);
  const canReadQuotas = canReadTenantOperation('quotas', permissions);
  const tenantId = String(tenant.id);
  const appId = tenant.appId === undefined || tenant.appId === null ? '' : String(tenant.appId);
  const scopedContext = { appId: appId || undefined, tenantId };
  const scopedFilters = compactValues({ appId, tenantId });
  const records = useQuery({
    queryKey: ['tenant-operations', tenantId, appId, active?.key],
    queryFn: () =>
      listResource<Record<string, unknown>>(
        active!.endpoint,
        scopedContext,
        scopedFilters,
      ),
    enabled: Boolean(active),
  });
  const plans = useQuery({
    queryKey: ['tenant-operation-plans', appId],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/plans', scopedContext, {
        appId,
        status: 'active',
      }),
    enabled: Boolean(appId && canOpenSubscription && canReadPlans),
  });
  const features = useQuery({
    queryKey: ['tenant-operation-features'],
    queryFn: () =>
      listResource<Record<string, unknown>>('/admin/v1/features', scopedContext, {
        status: 'active',
      }),
    enabled: Boolean(
      (canReadLedger || canReadQuotas) && canReadFeatures,
    ),
  });
  const openSubscription = useMutation({
    mutationFn: () =>
      createResource(
        '/admin/v1/subscriptions/open',
        {
          tenantId,
          planId: subscriptionValues.planId,
          months: Number(subscriptionValues.months || 1),
        },
        scopedContext,
      ),
    onSuccess: async () => {
      setMessage('订阅已开通，额度已按套餐初始化');
      await queryClient.invalidateQueries({ queryKey: ['tenant-operations', tenantId, appId] });
      await queryClient.invalidateQueries({ queryKey: ['resource', '/admin/v1/tenants'] });
    },
  });
  const recordUsage = useMutation({
    mutationFn: () =>
      createResource(
        '/admin/v1/usage/ledger',
        {
          appId,
          tenantId,
          featureKey: usageValues.featureKey,
          metric: usageValues.metric || 'count',
          quantity: Number(usageValues.quantity || 1),
          sourceType: usageValues.sourceType || undefined,
          sourceId: usageValues.sourceId || undefined,
          costAmount: usageValues.costAmount ? Number(usageValues.costAmount) : undefined,
          chargeAmount: usageValues.chargeAmount ? Number(usageValues.chargeAmount) : undefined,
        },
        scopedContext,
      ),
    onSuccess: async () => {
      setMessage('用量已记录，匹配周期内的额度已同步扣减');
      setUsageValues({
        featureKey: '',
        metric: 'count',
        quantity: '1',
        sourceType: 'admin',
        sourceId: '',
        costAmount: '',
        chargeAmount: '',
      });
      await queryClient.invalidateQueries({ queryKey: ['tenant-operations', tenantId, appId] });
    },
  });
  const checkEntitlement = useMutation({
    mutationFn: () =>
      createResource<Record<string, unknown>>(
        '/admin/v1/usage/entitlements/check',
        {
          tenantId,
          featureKey: entitlementValues.featureKey,
          metric: entitlementValues.metric || undefined,
          quantity: Number(entitlementValues.quantity || 1),
        },
        scopedContext,
      ),
    onSuccess: (result) => {
      setEntitlementResult(result);
      setMessage(result.allowed ? '权益检查通过' : '权益检查未通过');
    },
  });

  return (
    <DrawerFrame
      title="租户运营"
      subtitle={String(tenant.name ?? tenantId)}
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
    >
      <div className="members-content">
        {readableTabs.length ? (
          <div className="tab-list" role="tablist" aria-label="租户运营数据">
            {readableTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active?.key === tab.key}
                className={active?.key === tab.key ? 'tab-button active' : 'tab-button'}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="permission-note">
            当前角色没有可查看的租户运营数据权限。
          </p>
        )}
        {message ? <SuccessBanner message={message} onClose={() => setMessage(undefined)} /> : null}
        {openSubscription.error ? <ErrorBanner error={openSubscription.error} /> : null}
        {recordUsage.error ? <ErrorBanner error={recordUsage.error} /> : null}
        {checkEntitlement.error ? <ErrorBanner error={checkEntitlement.error} /> : null}
        {active?.key === 'subscriptions' && canOpenSubscription ? (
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
                if (!confirmDangerAction('确认为该租户开通所选套餐？')) return;
                openSubscription.mutate();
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
                  {(plans.data ?? []).map((plan) => (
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
                disabled={openSubscription.isPending || !canReadPlans}
              >
                {openSubscription.isPending ? '开通中' : '开通订阅'}
              </button>
            </form>
          </>
        ) : null}
        {active?.key === 'ledger' && canRecordUsage ? (
          <form
            className="inline-form operation-form usage-form"
            onSubmit={(event) => {
              event.preventDefault();
              recordUsage.mutate();
            }}
          >
            <label>
              功能
              <select
                required
                disabled={!canReadFeatures}
                value={usageValues.featureKey}
                onChange={(event) => setUsageValues({ ...usageValues, featureKey: event.target.value })}
              >
                <option value="">请选择</option>
                {(features.data ?? []).map((feature) => (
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
                onChange={(event) => setUsageValues({ ...usageValues, quantity: event.target.value })}
              />
            </label>
            <label>
              来源
              <input
                value={usageValues.sourceType}
                onChange={(event) => setUsageValues({ ...usageValues, sourceType: event.target.value })}
              />
            </label>
            <label>
              来源 ID
              <input
                value={usageValues.sourceId}
                onChange={(event) => setUsageValues({ ...usageValues, sourceId: event.target.value })}
              />
            </label>
            <button
              className="primary-button"
              type="submit"
              disabled={recordUsage.isPending || !canReadFeatures}
            >
              {recordUsage.isPending ? '记录中' : '记录用量'}
            </button>
          </form>
        ) : null}
        {active?.key === 'ledger' && canRecordUsage && !canReadFeatures ? (
          <p className="permission-note">
            当前角色缺少 billing.feature.read 权限，无法读取可记录的功能项。
          </p>
        ) : null}
        {active?.key === 'quotas' && canCheckEntitlement ? (
          <>
            <form
              className="inline-form operation-form quota-check-form"
              onSubmit={(event) => {
                event.preventDefault();
                checkEntitlement.mutate();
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
                  {(features.data ?? []).map((feature) => (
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
                className="primary-button"
                type="submit"
                disabled={checkEntitlement.isPending || !canReadFeatures}
              >
                {checkEntitlement.isPending ? '检查中' : '检查权益'}
              </button>
            </form>
            {entitlementResult ? (
              <div className="operation-result">
                {Object.entries(entitlementResult).map(([key, value]) => (
                  <div className="detail-row" key={key}>
                    <span>{columnLabels[key] ?? key}</span>
                    <strong>{formatCell(value)}</strong>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
        {active?.key === 'quotas' &&
        canCheckEntitlement &&
        !canReadFeatures ? (
          <p className="permission-note">
            当前角色缺少 billing.feature.read 权限，无法读取可检查的功能项。
          </p>
        ) : null}
        {records.error ? <ErrorBanner error={records.error} /> : null}
        {active ? (
          <DataTable
            rows={records.data ?? []}
            loading={records.isLoading}
            preferredColumns={[...active.columns]}
            onView={undefined}
          />
        ) : null}
      </div>
    </DrawerFrame>
  );
}
