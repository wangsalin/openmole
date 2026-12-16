import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { getDeveloperWebhookDelivery } from '../../api/modules/developer';
import { ActiveContext } from '../../types';
import { WebhookDelivery } from '../../types/developer';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { formatCell } from '../../shared/utils/format';
import './developer-ios.css';

function formatJson(value: unknown) {
  if (value === null || value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function DeliveryDetailDrawer({
  webhookId,
  webhookName,
  delivery,
  context,
  canReplay,
  replayPending,
  replayError,
  onReplay,
  onClose,
}: {
  webhookId: string;
  webhookName: string;
  delivery: WebhookDelivery;
  context?: ActiveContext;
  canReplay: boolean;
  replayPending: boolean;
  replayError?: unknown;
  onReplay(delivery: WebhookDelivery): void;
  onClose(): void;
}) {
  const detail = useQuery({
    queryKey: [
      'developer',
      'delivery',
      context,
      webhookId,
      delivery.id,
    ],
    queryFn: () =>
      getDeveloperWebhookDelivery(webhookId, delivery.id, context),
  });
  const current = detail.data ?? delivery;

  return (
    <DrawerFrame
      title="Webhook 投递详情"
      subtitle={`${webhookName} · ${current.eventType}`}
      panelClassName="drawer-panel drawer-panel-wide developer-sheet"
      role="dialog"
      ariaModal
      ariaLabel="Webhook 投递详情"
      closeAriaLabel="关闭投递详情"
      closeAutoFocus
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="drawer-body developer-detail-stack">
        {detail.error ? <ErrorBanner error={detail.error} /> : null}
        {replayError ? <ErrorBanner error={replayError} /> : null}
        <section className="developer-detail-summary">
          <div>
            <span>状态</span>
            <strong
              className={`status-badge badge-${
                current.status === 'succeeded'
                  ? 'success'
                  : current.status === 'failed'
                    ? 'danger'
                    : 'warning'
              }`}
            >
              {current.status === 'succeeded'
                ? '成功'
                : current.status === 'failed'
                  ? '失败'
                  : '待处理'}
            </strong>
          </div>
          <div>
            <span>HTTP 响应</span>
            <strong>{current.responseStatus ?? '—'}</strong>
          </div>
          <div>
            <span>尝试次数</span>
            <strong>{current.attemptCount}</strong>
          </div>
          <div>
            <span>创建时间</span>
            <strong>{formatCell(current.createdAt)}</strong>
          </div>
          <div>
            <span>最近更新</span>
            <strong>{formatCell(current.updatedAt)}</strong>
          </div>
          <div>
            <span>下次重试</span>
            <strong>{formatCell(current.nextRetryAt)}</strong>
          </div>
        </section>
        <section>
          <h3>事件载荷</h3>
          <pre className="developer-code-block">
            {formatJson(current.payload)}
          </pre>
        </section>
        <section>
          <h3>接收方响应摘要</h3>
          <pre className="developer-code-block developer-response-block">
            {current.responseBody || '—'}
          </pre>
        </section>
        <div className="drawer-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            关闭
          </button>
          {canReplay ? (
            <button
              type="button"
              className="primary-button"
              disabled={replayPending}
              onClick={() => onReplay(current)}
            >
              <RotateCcw size={16} />
              {replayPending ? '重放中…' : '手动重放'}
            </button>
          ) : null}
        </div>
      </div>
    </DrawerFrame>
  );
}
