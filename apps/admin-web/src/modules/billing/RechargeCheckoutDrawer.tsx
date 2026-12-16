import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleDollarSign,
  Clock3,
  Gift,
  RefreshCw,
  ShieldCheck,
  WalletCards,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import {
  cancelRechargeOrder,
  createRechargeOrder,
  getRechargeOrder,
  listTenantRechargePackages,
  startRechargeCheckout,
} from '../../api/modules/recharge-checkout';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  RechargeCheckoutResult,
  RechargePackageSummary,
} from '../../types/recharge-checkout';
import { formatOrderMoney } from './orderPresentation';

function formatPoints(value: number) {
  return new Intl.NumberFormat('zh-CN').format(value);
}

function formatDate(value?: string | null) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

function PackageOption({
  item,
  selected,
  onSelect,
}: {
  item: RechargePackageSummary;
  selected: boolean;
  onSelect(): void;
}) {
  return (
    <button
      type="button"
      className={`recharge-checkout-package${selected ? ' is-selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span>
        <strong>{item.name}</strong>
        <small>
          基础 {formatPoints(item.basePoints)} + 赠送{' '}
          {formatPoints(item.giftPoints)}
        </small>
      </span>
      <span>
        <strong>{formatPoints(item.totalPoints)} 点</strong>
        <small>{formatOrderMoney(item.amount, item.currency)}</small>
      </span>
    </button>
  );
}

export function RechargeCheckoutDrawer({ onClose }: { onClose(): void }) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canReadPackages = permissions.can('finance.recharge.read');
  const canCreateOrder = permissions.can('billing.order.create');
  const canPayOrder = permissions.can('billing.order.pay');
  const canReadOrders = permissions.can('billing.order.read');
  const canCheckout = canCreateOrder && canPayOrder;
  const [selectedPackageId, setSelectedPackageId] = useState<string>();
  const [checkoutResult, setCheckoutResult] =
    useState<RechargeCheckoutResult>();
  const [notice, setNotice] = useState<string>();

  const packages = useQuery({
    queryKey: ['billing', 'tenant-recharge-packages', activeContext],
    queryFn: ({ signal }) =>
      listTenantRechargePackages(activeContext, signal),
    enabled: canReadPackages,
  });
  const order = useQuery({
    queryKey: [
      'billing',
      'tenant-recharge-order',
      activeContext,
      checkoutResult?.order.id,
    ],
    queryFn: ({ signal }) =>
      getRechargeOrder(checkoutResult!.order.id, activeContext, signal),
    enabled: Boolean(checkoutResult?.order.id && canReadOrders),
    staleTime: 10_000,
  });
  const checkout = useMutation({
    mutationFn: async (rechargePackageId: string) => {
      const created = await createRechargeOrder(
        rechargePackageId,
        activeContext,
      );
      return startRechargeCheckout(created.id, activeContext);
    },
    onSuccess: (result) => {
      setCheckoutResult(result);
      setNotice(
        result.idempotent
          ? '已有待支付 Mock 交易，已返回原支付会话。'
          : '充值订单与 Mock 支付会话已创建。',
      );
      void queryClient.invalidateQueries({
        queryKey: ['billing', 'orders'],
      });
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      cancelRechargeOrder(
        checkoutResult!.order.id,
        'Cancelled from admin checkout drawer',
        activeContext,
      ),
    onSuccess: () => {
      setNotice('待支付充值订单已取消，未产生点数入账。');
      void order.refetch();
      void queryClient.invalidateQueries({
        queryKey: ['billing', 'orders'],
      });
    },
  });

  const selectedPackage = packages.data?.items.find(
    (item) => item.id === selectedPackageId,
  );
  const currentOrder = order.data ?? checkoutResult?.order;
  const busy = checkout.isPending || cancel.isPending;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canCheckout || !selectedPackageId || busy) return;
    checkout.reset();
    cancel.reset();
    checkout.mutate(selectedPackageId);
  }

  return (
    <DrawerFrame
      title="创建充值订单"
      subtitle="使用租户当前 App 与租户范围，金额和到账点数在创建时冻结"
      panelClassName="drawer-panel wide-drawer recharge-checkout-drawer"
      role="dialog"
      ariaModal
      ariaLabel="创建充值订单"
      closeAriaLabel="关闭充值订单"
      closeAutoFocus
      closeDisabled={busy}
      onEscape={() => {
        if (!busy) onClose();
      }}
      onClose={onClose}
    >
      <div className="recharge-checkout-body">
        {notice ? (
          <SuccessBanner message={notice} onClose={() => setNotice(undefined)} />
        ) : null}
        {canReadPackages && packages.error ? (
          <ErrorBanner error={packages.error} />
        ) : null}
        {checkout.error ? <ErrorBanner error={checkout.error} /> : null}
        {cancel.error ? <ErrorBanner error={cancel.error} /> : null}

        <section className="recharge-checkout-boundary">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <strong>Mock 支付边界</strong>
            <p>
              当前只创建本地支付流水，不调用外部支付商。成功、失败和退款必须通过带
              HMAC 签名的 <code>/payment/webhook/mock</code> 回调确认。
            </p>
          </div>
        </section>

        {!activeContext?.tenantId ? (
          <div className="permission-note">
            请先切换到具体租户，再创建充值订单。
          </div>
        ) : !canReadPackages ? (
          <p className="permission-note">
            当前角色缺少 finance.recharge.read 权限，无法读取可用充值包。
          </p>
        ) : (
          <form className="recharge-checkout-form" onSubmit={submit}>
            <div className="panel-heading">
              <div>
                <h3>选择充值包</h3>
                <p>仅显示当前 App 中启用且状态为 active 的充值包。</p>
              </div>
              <span>{packages.data?.total ?? 0} 个可用</span>
            </div>
            {!canCheckout ? (
              <p className="permission-note">
                当前角色缺少 billing.order.create 或 billing.order.pay
                权限，仅可查看充值包。
              </p>
            ) : null}

            {packages.isPending ? (
              <div className="recharge-checkout-loading" aria-busy="true">
                <div className="finance-skeleton" />
                <div className="finance-skeleton" />
              </div>
            ) : packages.data?.items.length ? (
              <div className="recharge-checkout-packages">
                {packages.data.items.map((item) => (
                  <PackageOption
                    key={item.id}
                    item={item}
                    selected={selectedPackageId === item.id}
                    onSelect={() => {
                      setSelectedPackageId(item.id);
                      setCheckoutResult(undefined);
                      setNotice(undefined);
                    }}
                  />
                ))}
              </div>
            ) : (
              <div className="empty-state">
                当前 App 尚未配置可购买的充值包。
              </div>
            )}

            {selectedPackage ? (
              <div className="recharge-checkout-summary">
                <div>
                  <WalletCards size={18} aria-hidden="true" />
                  <span>
                    到账点数
                    <strong>
                      {formatPoints(selectedPackage.totalPoints)} 点
                    </strong>
                  </span>
                </div>
                <div>
                  <CircleDollarSign size={18} aria-hidden="true" />
                  <span>
                    支付金额
                    <strong>
                      {formatOrderMoney(
                        selectedPackage.amount,
                        selectedPackage.currency,
                      )}
                    </strong>
                  </span>
                </div>
                <div>
                  <Gift size={18} aria-hidden="true" />
                  <span>
                    赠送
                    <strong>
                      {formatPoints(selectedPackage.giftPoints)} 点
                    </strong>
                  </span>
                </div>
              </div>
            ) : null}

            <div className="drawer-actions">
              <button
                type="button"
                className="ghost-button"
                disabled={busy}
                onClick={onClose}
              >
                关闭
              </button>
              <button
                type="submit"
                className="primary-button"
                disabled={!canCheckout || !selectedPackageId || busy}
              >
                <CircleDollarSign size={15} />
                {checkout.isPending ? '创建中…' : '创建并生成 Mock 支付'}
              </button>
            </div>
          </form>
        )}

        {checkoutResult ? (
          <section className="recharge-checkout-session">
            <div className="panel-heading">
              <div>
                <h3>支付会话</h3>
                <p>刷新可读取签名 Webhook 处理后的最新订单状态。</p>
              </div>
              <button
                type="button"
                className="ghost-button"
                disabled={order.isFetching || !canReadOrders}
                onClick={() => void order.refetch()}
              >
                <RefreshCw size={15} />
                刷新状态
              </button>
            </div>
            <dl>
              <div>
                <dt>订单号</dt>
                <dd>{checkoutResult.checkout.orderNo}</dd>
              </div>
              <div>
                <dt>支付渠道</dt>
                <dd>
                  <span className="status-badge badge-warning">Mock</span>
                </dd>
              </div>
              <div>
                <dt>订单状态</dt>
                <dd>{currentOrder?.status ?? checkoutResult.order.status}</dd>
              </div>
              <div>
                <dt>到账点数</dt>
                <dd>
                  {formatPoints(checkoutResult.checkout.totalPoints)} 点
                </dd>
              </div>
              <div>
                <dt>支付截止</dt>
                <dd>
                  <Clock3 size={14} aria-hidden="true" />
                  {formatDate(checkoutResult.checkout.paymentExpiresAt)}
                </dd>
              </div>
              <div>
                <dt>签名请求头</dt>
                <dd>
                  <code>{checkoutResult.checkout.signatureHeader}</code>
                </dd>
              </div>
            </dl>

            {order.data?.refundClaim ? (
              <div
                className={`recharge-refund-claim${
                  order.data.refundClaim.status === 'pending'
                    ? ' is-pending'
                    : ''
                }`}
              >
                <strong>
                  退款冲正
                  {order.data.refundClaim.status === 'pending'
                    ? '待处理'
                    : '已结清'}
                </strong>
                <span>
                  已回收{' '}
                  {formatPoints(order.data.refundClaim.recoveredPoints)} 点，
                  待处理欠款{' '}
                  {formatPoints(order.data.refundClaim.outstandingPoints)} 点。
                </span>
              </div>
            ) : null}

            {currentOrder?.status === 'pending' && canPayOrder ? (
              <button
                type="button"
                className="ghost-button danger-text"
                disabled={busy}
                onClick={() => cancel.mutate()}
              >
                {cancel.isPending ? '取消中…' : '取消待支付订单'}
              </button>
            ) : null}
          </section>
        ) : null}
      </div>
    </DrawerFrame>
  );
}
