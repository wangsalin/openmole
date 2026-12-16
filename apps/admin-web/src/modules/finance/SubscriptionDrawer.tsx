import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, RefreshCw, ShieldCheck } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { ApiError } from '../../api';
import {
  renewSubscription,
  updateSubscriptionAutoRenew,
} from '../../api/modules/billing-operations';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { SubscriptionSummary } from '../../types/payment-operations';

export const subscriptionStatusLabels: Record<string, string> = {
  active: '生效中',
  trialing: '试用中',
  expired: '已到期',
  cancelled: '已取消',
  past_due: '已逾期',
};

export function formatSubscriptionDate(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

export function SubscriptionDrawer({
  subscription,
  onClose,
}: {
  subscription: SubscriptionSummary;
  onClose(): void;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRenew = permissions.can('billing.subscription.renew');
  const [months, setMonths] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [autoRenewEnabled, setAutoRenewEnabled] = useState(subscription.autoRenew);

  const renew = useMutation({
    mutationFn: () =>
      renewSubscription(
        subscription.id,
        {
          months,
          idempotencyKey: `admin-renew:${subscription.id}:${
            crypto.randomUUID?.() ??
            `${Date.now()}-${Math.random().toString(36).slice(2)}`
          }`,
        },
        auth.activeContext,
      ),
    onSuccess: (result) => {
      setNotice(
        result.idempotent
          ? '该续费请求已处理，未重复延长。'
          : `续费成功，新到期时间 ${formatSubscriptionDate(result.subscription.endAt)}。`,
      );
      setConfirmed(false);
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscriptions'] });
    },
  });
  const autoRenew = useMutation({
    mutationFn: (enabled: boolean) =>
      updateSubscriptionAutoRenew(subscription.id, enabled, auth.activeContext),
    onSuccess: (updated) => {
      setAutoRenewEnabled(updated.autoRenew);
      setNotice(updated.autoRenew ? '已开启自动续费。' : '已关闭自动续费。');
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscriptions'] });
    },
  });

  function submitRenew(event: FormEvent) {
    event.preventDefault();
    if (!canRenew || !confirmed || months < 1 || months > 36) return;
    renew.mutate();
  }

  const renewForbidden =
    renew.error instanceof ApiError && renew.error.status === 403;
  const autoRenewForbidden =
    autoRenew.error instanceof ApiError && autoRenew.error.status === 403;

  return (
    <DrawerFrame
      title="订阅详情"
      subtitle={`${subscription.tenantId} · ${subscription.id}`}
      panelClassName="drawer-panel subscription-drawer"
      role="dialog"
      ariaModal
      ariaLabel="订阅详情"
      closeAriaLabel="关闭订阅详情"
      closeAutoFocus
      closeDisabled={renew.isPending || autoRenew.isPending}
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="subscription-drawer-body">
        {notice ? <SuccessBanner message={notice} onClose={() => setNotice(undefined)} /> : null}
        <section className="subscription-hero">
          <div>
            <span>当前状态</span>
            <strong>
              {subscriptionStatusLabels[subscription.status] ?? subscription.status}
            </strong>
          </div>
          <div>
            <span>到期时间</span>
            <strong>{formatSubscriptionDate(subscription.endAt)}</strong>
          </div>
          <div>
            <span>自动续费</span>
            <strong>{autoRenewEnabled ? '已开启' : '未开启'}</strong>
          </div>
        </section>

        <section className="subscription-section">
          <h3>
            <ShieldCheck size={16} />
            订阅范围
          </h3>
          <dl className="subscription-kv">
            <dt>App ID</dt>
            <dd>{subscription.appId}</dd>
            <dt>租户 ID</dt>
            <dd>{subscription.tenantId}</dd>
            <dt>套餐 ID</dt>
            <dd>{subscription.planId}</dd>
            <dt>开始时间</dt>
            <dd>{formatSubscriptionDate(subscription.startAt)}</dd>
            <dt>创建时间</dt>
            <dd>{formatSubscriptionDate(subscription.createdAt)}</dd>
          </dl>
        </section>

        <section className="subscription-section">
          <h3>
            <RefreshCw size={16} />
            自动续费
          </h3>
          <label className="subscription-toggle">
            <input
              type="checkbox"
              checked={autoRenewEnabled}
              disabled={!canRenew || autoRenew.isPending || autoRenewForbidden}
              onChange={(event) => autoRenew.mutate(event.target.checked)}
            />
            <span>
              <strong>到期自动续费</strong>
              <small>开启后由计费策略决定是否发起续费；本次操作会写入审计日志。</small>
            </span>
          </label>
          {autoRenew.error ? <ErrorBanner error={autoRenew.error} /> : null}
          {autoRenewForbidden ? (
            <p className="payment-permission-note">
              当前角色缺少 billing.subscription.renew 权限。
            </p>
          ) : null}
        </section>

        <section className="subscription-section">
          <h3>
            <CalendarClock size={16} />
            人工续费
          </h3>
          {!canRenew ? (
            <p className="permission-note">
              当前角色缺少 billing.subscription.renew 权限，订阅详情为只读。
            </p>
          ) : (
            <form className="subscription-renew-form" onSubmit={submitRenew}>
            <label>
              <span>续费周期</span>
              <select
                value={months}
                onChange={(event) => setMonths(Number(event.target.value))}
              >
                {[1, 3, 6, 12, 24, 36].map((value) => (
                  <option key={value} value={value}>
                    {value} 个月
                  </option>
                ))}
              </select>
            </label>
            <div className="subscription-renew-preview">
              当前到期：{formatSubscriptionDate(subscription.endAt)}
              <br />
              续费从当前有效期之后开始计算，并生成对应配额周期。
            </div>
            <label className="payment-danger-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>我已核对租户、套餐与续费周期，确认执行人工续费。</span>
            </label>
            {renew.error ? <ErrorBanner error={renew.error} /> : null}
            {renewForbidden ? (
              <p className="payment-permission-note">
                当前角色缺少 billing.subscription.renew 权限。
              </p>
            ) : null}
            <button
              type="submit"
              className="primary-button"
              disabled={
                !canRenew || !confirmed || renew.isPending || renewForbidden
              }
            >
              {renew.isPending ? '续费处理中…' : `确认续费 ${months} 个月`}
            </button>
            </form>
          )}
        </section>
      </div>
    </DrawerFrame>
  );
}
