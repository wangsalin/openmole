import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock3, CreditCard, ReceiptText, RotateCcw, TriangleAlert } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { ApiError } from '../../api';
import { getOrder } from '../../api/modules/billing';
import { refundOrder } from '../../api/modules/billing-operations';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  formatOrderDate,
  formatOrderMoney,
  orderStatusLabel,
  orderStatusTone,
  paymentStatusLabel,
} from './orderPresentation';

export function OrderDetailDrawer({
  orderId,
  onClose,
}: {
  orderId: string;
  onClose(): void;
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canReadOrder = permissions.can('billing.order.read');
  const canRefund = permissions.can('billing.order.refund');
  const [refundOpen, setRefundOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [provider, setProvider] = useState('');
  const [providerTradeNo, setProviderTradeNo] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['billing', 'order', activeContext, orderId],
    queryFn: ({ signal }) => getOrder(orderId, activeContext, signal),
    enabled: canReadOrder,
    staleTime: 30_000,
  });
  const order = query.data;
  const refund = useMutation({
    mutationFn: () =>
      refundOrder(
        orderId,
        {
          reason: reason.trim(),
          provider: provider.trim() || undefined,
          providerTradeNo: providerTradeNo.trim() || undefined,
        },
        activeContext,
      ),
    onSuccess: (result) => {
      setRefundOpen(false);
      setConfirmed(false);
      setNotice(
        result.idempotent
          ? '该订单已经退款，本次请求未生成重复退款交易。'
          : '整单退款记录已写入，订单状态已更新。',
      );
      void queryClient.invalidateQueries({
        queryKey: ['billing', 'order', activeContext, orderId],
      });
      void queryClient.invalidateQueries({ queryKey: ['billing', 'orders'] });
    },
  });
  const refundForbidden =
    refund.error instanceof ApiError && refund.error.status === 403;

  function submitRefund(event: FormEvent) {
    event.preventDefault();
    if (!canRefund || !confirmed || reason.trim().length < 3 || refundForbidden) return;
    refund.mutate();
  }

  if (!canReadOrder) {
    return (
      <DrawerFrame
        title="订单详情"
        subtitle="权限不足"
        panelClassName="drawer-panel order-detail-drawer"
        role="dialog"
        ariaModal
        ariaLabel="订单详情"
        closeAriaLabel="关闭订单详情"
        closeAutoFocus
        onEscape={onClose}
        onClose={onClose}
      >
        <p className="permission-note">
          当前角色缺少 billing.order.read 权限，无法读取该订单。
        </p>
      </DrawerFrame>
    );
  }

  return (
    <DrawerFrame
      title="订单详情"
      subtitle={order?.orderNo ? `订单号 ${order.orderNo}` : '正在读取订单完整信息'}
      panelClassName="drawer-panel order-detail-drawer"
      role="dialog"
      ariaModal
      ariaLabel="订单详情"
      closeAriaLabel="关闭订单详情"
      closeAutoFocus
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="order-detail-body">
        {notice ? <SuccessBanner message={notice} onClose={() => setNotice(undefined)} /> : null}
        {query.isPending ? (
          <div className="order-detail-loading" aria-busy="true">
            <div className="finance-skeleton" />
            <div className="finance-skeleton" />
            <div className="finance-skeleton" />
          </div>
        ) : null}
        {query.isError ? (
          <div className="order-detail-error">
            <ErrorBanner error={query.error} />
            {query.error instanceof ApiError && query.error.status === 403 ? (
              <p>当前角色缺少 billing.order.read 权限，无法读取该订单。</p>
            ) : (
              <button
                type="button"
                className="ghost-button"
                onClick={() => void query.refetch()}
                disabled={query.isFetching}
              >
                重试
              </button>
            )}
          </div>
        ) : null}
        {order ? (
          <>
            <section className="order-detail-hero">
              <div>
                <span className="order-detail-eyebrow">订单金额</span>
                <strong>{formatOrderMoney(order.amount, order.currency)}</strong>
                <span
                  className={`status-badge badge-${orderStatusTone(order.status)}`}
                >
                  {orderStatusLabel(order.status)}
                </span>
              </div>
              <dl>
                <div>
                  <dt>创建时间</dt>
                  <dd>{formatOrderDate(order.createdAt)}</dd>
                </div>
                <div>
                  <dt>支付时间</dt>
                  <dd>{formatOrderDate(order.paidAt)}</dd>
                </div>
                <div>
                  <dt>最后更新</dt>
                  <dd>{formatOrderDate(order.updatedAt)}</dd>
                </div>
              </dl>
            </section>

            <section className="order-detail-section">
              <div className="order-detail-section-title">
                <ReceiptText size={17} aria-hidden="true" />
                <h3>租户与商品</h3>
              </div>
              <div className="summary-kv-grid">
                <div className="summary-kv-card">
                  <span>租户</span>
                  <strong>{order.tenant?.name || order.tenantId || '-'}</strong>
                  <small>{order.tenantId || '-'}</small>
                </div>
                <div className="summary-kv-card">
                  <span>{order.kind === 'recharge' ? '充值包' : '套餐'}</span>
                  <strong>
                    {order.kind === 'recharge'
                      ? order.productSnapshot?.name ||
                        order.rechargePackageId ||
                        '充值包快照缺失'
                      : order.plan?.name || order.planId || '未绑定套餐'}
                  </strong>
                  <small>
                    {order.kind === 'recharge' && order.productSnapshot
                      ? `到账 ${new Intl.NumberFormat('zh-CN').format(
                          order.productSnapshot.totalPoints,
                        )} 点`
                      : order.planId || '-'}
                  </small>
                </div>
                <div className="summary-kv-card">
                  <span>订单号</span>
                  <strong>{order.orderNo || '-'}</strong>
                  <small>{order.id}</small>
                </div>
                <div className="summary-kv-card">
                  <span>金额状态</span>
                  <strong>{formatOrderMoney(order.amount, order.currency)}</strong>
                  <small>{orderStatusLabel(order.status)}</small>
                </div>
              </div>
            </section>

            {order.rechargeRefundClaim ? (
              <section
                className={`order-detail-section recharge-refund-claim${
                  order.rechargeRefundClaim.status === 'pending'
                    ? ' is-pending'
                    : ''
                }`}
              >
                <div className="order-detail-section-title">
                  <TriangleAlert size={17} aria-hidden="true" />
                  <h3>充值退款冲正</h3>
                  <span>
                    {order.rechargeRefundClaim.status === 'pending'
                      ? '待处理欠款'
                      : '已结清'}
                  </span>
                </div>
                <div className="summary-kv-grid">
                  <div className="summary-kv-card">
                    <span>应冲正</span>
                    <strong>
                      {new Intl.NumberFormat('zh-CN').format(
                        order.rechargeRefundClaim.requestedPoints,
                      )}{' '}
                      点
                    </strong>
                  </div>
                  <div className="summary-kv-card">
                    <span>已从可用余额回收</span>
                    <strong>
                      {new Intl.NumberFormat('zh-CN').format(
                        order.rechargeRefundClaim.recoveredPoints,
                      )}{' '}
                      点
                    </strong>
                  </div>
                  <div className="summary-kv-card">
                    <span>待处理欠款</span>
                    <strong>
                      {new Intl.NumberFormat('zh-CN').format(
                        order.rechargeRefundClaim.outstandingPoints,
                      )}{' '}
                      点
                    </strong>
                  </div>
                </div>
              </section>
            ) : null}

            <section className="order-detail-section">
              <div className="order-detail-section-title">
                <CreditCard size={17} aria-hidden="true" />
                <h3>交易记录</h3>
                <span>{order.transactions.length} 笔</span>
              </div>
              {order.transactions.length ? (
                <div className="order-transaction-list">
                  {order.transactions.map((transaction) => (
                    <article key={transaction.id} className="order-transaction-card">
                      <div>
                        <strong>{transaction.provider || '支付渠道未记录'}</strong>
                        <span
                          className={`status-badge badge-${
                            transaction.status === 'succeeded'
                              ? 'success'
                              : transaction.status === 'failed' ||
                                  transaction.status === 'refunded'
                                ? 'danger'
                                : 'warning'
                          }`}
                        >
                          {paymentStatusLabel(transaction.status)}
                        </span>
                      </div>
                      <strong>{formatOrderMoney(transaction.amount, order.currency)}</strong>
                      <dl>
                        <div>
                          <dt>渠道流水</dt>
                          <dd>{transaction.providerTradeNo || '-'}</dd>
                        </div>
                        <div>
                          <dt>记录时间</dt>
                          <dd>{formatOrderDate(transaction.createdAt)}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state order-detail-empty">暂无交易记录</div>
              )}
            </section>

            <section className="order-detail-section">
              <div className="order-detail-section-title">
                <Clock3 size={17} aria-hidden="true" />
                <h3>时间线</h3>
              </div>
              {order.timeline.length ? (
                <ol className="order-timeline">
                  {order.timeline.map((event) => (
                    <li key={event.id}>
                      <span aria-hidden="true" />
                      <div>
                        <strong>{event.title}</strong>
                        {event.description ? <p>{event.description}</p> : null}
                        <time dateTime={event.occurredAt}>
                          {formatOrderDate(event.occurredAt)}
                        </time>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="empty-state order-detail-empty">暂无时间线记录</div>
              )}
            </section>

            <section className="order-detail-section order-refund-section">
              <div className="order-detail-section-title">
                <RotateCcw size={17} aria-hidden="true" />
                <h3>退款处置</h3>
                <span>
                  {order.status === 'refunded'
                    ? '已退款'
                    : order.status === 'paid'
                      ? '可人工退款'
                      : '当前不可退款'}
                </span>
              </div>
              {order.status === 'refunded' ? (
                <div className="order-refund-complete">
                  订单已完成整单退款，交易记录中保留退款渠道与时间。
                </div>
              ) : order.status !== 'paid' ? (
                <div className="empty-state order-detail-empty">
                  只有已支付订单可以发起整单退款。
                </div>
              ) : !canRefund ? (
                <p className="permission-note">
                  当前角色缺少 billing.order.refund 权限，无法发起退款。
                </p>
              ) : !refundOpen ? (
                <div className="order-refund-entry">
                  <div>
                    <strong>整单退款</strong>
                    <p>此操作会把订单标记为已退款，并写入独立退款交易和审计日志。</p>
                  </div>
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => {
                      setProvider(order.transactions.find((item) => item.status === 'succeeded')?.provider ?? '');
                      setProviderTradeNo('');
                      setReason('');
                      setConfirmed(false);
                      refund.reset();
                      setRefundOpen(true);
                    }}
                  >
                    发起退款
                  </button>
                </div>
              ) : (
                <form className="order-refund-form" onSubmit={submitRefund}>
                  <div className="order-refund-warning">
                    <TriangleAlert size={18} />
                    <span>退款会立即改变订单状态。当前后端执行人工账务记录，不会自动调用第三方退款 API。</span>
                  </div>
                  <label>
                    <span>退款渠道</span>
                    <input
                      value={provider}
                      onChange={(event) => setProvider(event.target.value)}
                      placeholder="例如 stripe / wechat / manual"
                    />
                  </label>
                  <label>
                    <span>渠道退款流水号（选填）</span>
                    <input
                      value={providerTradeNo}
                      onChange={(event) => setProviderTradeNo(event.target.value)}
                      placeholder="第三方退款单号"
                    />
                  </label>
                  <label className="order-refund-reason">
                    <span>退款原因</span>
                    <textarea
                      required
                      minLength={3}
                      maxLength={500}
                      rows={3}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="说明退款原因，至少 3 个字符"
                    />
                  </label>
                  <label className="payment-danger-check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    <span>我已核对订单金额与租户，确认整单退款。</span>
                  </label>
                  {refund.error ? <ErrorBanner error={refund.error} /> : null}
                  {refundForbidden ? (
                    <p className="payment-permission-note">
                      当前角色缺少 billing.order.refund 权限。
                    </p>
                  ) : null}
                  <div className="order-refund-actions">
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={refund.isPending}
                      onClick={() => setRefundOpen(false)}
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="danger-button"
                      disabled={
                        !confirmed ||
                        reason.trim().length < 3 ||
                        refund.isPending ||
                        refundForbidden ||
                        !canRefund
                      }
                    >
                      {refund.isPending ? '退款处理中…' : '确认整单退款'}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </>
        ) : null}
      </div>
    </DrawerFrame>
  );
}
