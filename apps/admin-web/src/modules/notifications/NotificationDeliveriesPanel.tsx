import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Mail,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getNotificationDelivery,
  listNotificationDeliveries,
  retryNotificationDelivery,
} from '../../api/modules/notifications';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { HeroBanner } from '../../shared/ui/HeroBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues, formatCell } from '../../shared/utils/format';
import {
  NotificationDelivery,
  NotificationDeliveryStatus,
} from '../../types/notification';

const statusLabels: Record<NotificationDeliveryStatus, string> = {
  pending: '等待发送',
  processing: '发送中',
  succeeded: '已送达',
  failed: '失败',
  cancelled: '已取消',
};

function statusTone(status: NotificationDeliveryStatus) {
  if (status === 'succeeded') return 'badge-success';
  if (status === 'failed') return 'badge-danger';
  if (status === 'processing') return 'badge-warning';
  if (status === 'cancelled') return 'badge-neutral';
  return 'badge-neutral';
}

function isScheduledPending(
  delivery: Pick<NotificationDelivery, 'status' | 'availableAt'>,
): boolean {
  if (delivery.status !== 'pending') return false;
  const availableAt = Date.parse(delivery.availableAt);
  return Number.isFinite(availableAt) && availableAt > Date.now();
}

function deliveryStatusLabel(
  delivery: Pick<NotificationDelivery, 'status' | 'availableAt'>,
): string {
  return isScheduledPending(delivery)
    ? '计划发送'
    : statusLabels[delivery.status];
}

function deliveryStatusTone(
  delivery: Pick<NotificationDelivery, 'status' | 'availableAt'>,
): string {
  return isScheduledPending(delivery)
    ? 'badge-warning'
    : statusTone(delivery.status);
}

function canRetryDelivery(
  delivery: Pick<NotificationDelivery, 'status' | 'availableAt'>,
): boolean {
  return (
    delivery.status === 'failed' ||
    (delivery.status === 'pending' && !isScheduledPending(delivery))
  );
}

export function NotificationDeliveriesPanel() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canManage = permissions.can('notification.manage');
  const canPublish = permissions.can('notification.publish');
  const [status, setStatus] = useState('all');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<NotificationDelivery>();
  const [toast, setToast] = useState<string>();

  const filters = useMemo(
    () =>
      compactValues({
        status: status === 'all' ? '' : status,
        search,
        page: String(page),
        pageSize: String(pageSize),
      }),
    [page, pageSize, search, status],
  );

  const query = useQuery({
    queryKey: ['notifications', 'deliveries', auth.activeContext, filters],
    queryFn: ({ signal }) =>
      listNotificationDeliveries(auth.activeContext, filters, signal),
    enabled: canManage,
    refetchInterval: 20_000,
  });

  const detailQuery = useQuery({
    queryKey: [
      'notifications',
      'delivery-detail',
      selected?.id,
      auth.activeContext,
    ],
    queryFn: () =>
      getNotificationDelivery(selected!.id, auth.activeContext),
    enabled: Boolean(selected?.id && canManage),
  });

  const retryMutation = useMutation({
    mutationFn: (delivery: NotificationDelivery) =>
      retryNotificationDelivery(delivery.id, auth.activeContext),
    onSuccess: async (updated) => {
      setSelected(updated);
      setToast(
        updated.dispatch?.failed
          ? '已重新写入 Outbox，但队列暂时不可用，后台恢复任务会继续尝试'
          : '已重新加入邮件发送队列',
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['notifications', 'deliveries'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['notifications', 'delivery-detail'],
        }),
      ]);
    },
  });

  const counts = query.data?.counts;

  if (!canManage) {
    return (
      <AccessState
        title="无权查看投递记录"
        message="当前角色缺少 notification.manage 权限。"
      />
    );
  }

  return (
    <>
      <HeroBanner
        eyebrow="投递中心"
        title="邮件投递记录"
        description="查看公告邮件的 Outbox 状态、每次发送尝试和失败原因。失败的记录可在退避时间后自动重试，也可由管理员手动重新入队。"
        statusLabel={counts?.failed ? `${counts.failed} 条需要处理` : '队列状态正常'}
        statusTone={counts?.failed ? 'attention' : 'normal'}
        actions={
          <button
            type="button"
            className="ghost-button hero-ghost-button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw
              size={16}
              className={query.isFetching ? 'spin-icon' : undefined}
            />
            刷新
          </button>
        }
        kpis={[
          { key: 'all', label: '全部记录', value: counts?.all ?? 0 },
          {
            key: 'pending',
            label: '等待中',
            value: (counts?.pending ?? 0) + (counts?.processing ?? 0),
            tone: 'warning',
          },
          {
            key: 'succeeded',
            label: '已送达',
            value: counts?.succeeded ?? 0,
            tone: 'success',
          },
          {
            key: 'failed',
            label: '失败',
            value: counts?.failed ?? 0,
            tone: 'danger',
          },
        ]}
      />

      {toast ? (
        <SuccessBanner message={toast} onClose={() => setToast(undefined)} />
      ) : null}
      {retryMutation.error ? <ErrorBanner error={retryMutation.error} /> : null}

      <section className="panel">
        <StatusTabs
          tabs={[
            { key: 'all', label: '全部', count: counts?.all },
            { key: 'pending', label: '等待中', count: counts?.pending },
            { key: 'processing', label: '发送中', count: counts?.processing },
            {
              key: 'succeeded',
              label: '已送达',
              count: counts?.succeeded,
              tone: 'success',
            },
            {
              key: 'failed',
              label: '失败',
              count: counts?.failed,
              tone: 'danger',
            },
            {
              key: 'cancelled',
              label: '已取消',
              count: counts?.cancelled,
            },
          ]}
          activeKey={status}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
          right={
            <form
              className="notification-search"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(searchDraft.trim());
                setPage(1);
              }}
            >
              <input
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="收件人或邮件标题"
                aria-label="搜索邮件投递"
              />
              <button type="submit" className="ghost-button">
                搜索
              </button>
            </form>
          }
        />

        {query.isError ? <ErrorBanner error={query.error} /> : null}
        <div className="announcement-table-wrap">
          <table className="announcement-table">
            <thead>
              <tr>
                <th>收件人</th>
                <th>邮件标题</th>
                <th>状态</th>
                <th>尝试</th>
                <th>创建时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">正在加载投递记录…</div>
                  </td>
                </tr>
              ) : null}
              {!query.isPending && !query.data?.items.length ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">
                      <Mail size={28} />
                      暂无邮件投递记录。发布启用邮件的公告后，收件任务会显示在这里。
                    </div>
                  </td>
                </tr>
              ) : null}
              {query.data?.items.map((delivery) => (
                <tr key={delivery.id}>
                  <td>
                    <button
                      type="button"
                      className="announcement-title-button"
                      onClick={() => setSelected(delivery)}
                    >
                      <Mail size={14} />
                      <span>{delivery.recipient}</span>
                    </button>
                  </td>
                  <td className="announcement-excerpt">{delivery.subject}</td>
                  <td>
                    <span
                      className={`status-badge ${deliveryStatusTone(delivery)}`}
                    >
                      {deliveryStatusLabel(delivery)}
                    </span>
                  </td>
                  <td className="tabular-nums">
                    {delivery.attemptCount} / {delivery.maxAttempts}
                  </td>
                  <td>{formatCell(delivery.createdAt)}</td>
                  <td>
                    <div className="table-actions">
                      <button type="button" onClick={() => setSelected(delivery)}>
                        详情
                      </button>
                      {canPublish && canRetryDelivery(delivery) ? (
                        <button
                          type="button"
                          disabled={retryMutation.isPending}
                          onClick={() => retryMutation.mutate(delivery)}
                        >
                          <RotateCcw size={13} /> 重试
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          itemCount={query.data?.items.length}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          disablePrev={page <= 1}
          disableNext={!query.data?.hasMore}
          showCount
        />
      </section>

      {selected ? (
        <DetailDrawer
          entityId={selected.id}
          title={selected.subject}
          subtitle={`${selected.recipient} · ${deliveryStatusLabel(selected)}`}
          onClose={() => setSelected(undefined)}
        >
          <article className="notification-detail">
            <div className="notification-detail-meta">
              <span
                className={`status-badge ${deliveryStatusTone(selected)}`}
              >
                {deliveryStatusLabel(selected)}
              </span>
              <span>
                {selected.attemptCount} / {selected.maxAttempts} 次尝试
              </span>
              <span>{formatCell(selected.createdAt)}</span>
            </div>
            {selected.lastError ? (
              <div className="notification-delivery-error">
                <AlertTriangle size={18} />
                <div>
                  <strong>最近一次错误</strong>
                  <p>{selected.lastError}</p>
                </div>
              </div>
            ) : null}
            <div className="notification-detail-content">{selected.body}</div>
            <div className="detail-list">
              <div className="detail-row">
                <span>渠道</span>
                <strong>{selected.channel}</strong>
              </div>
              <div className="detail-row">
                <span>
                  {isScheduledPending(selected) ? '计划发送时间' : '下次尝试'}
                </span>
                <strong>{formatCell(selected.availableAt)}</strong>
              </div>
              <div className="detail-row">
                <span>送达时间</span>
                <strong>{formatCell(selected.sentAt)}</strong>
              </div>
              <div className="detail-row">
                <span>Provider Message ID</span>
                <strong>{selected.providerMessageId ?? '—'}</strong>
              </div>
            </div>
            <div className="notification-attempt-list">
              <h4>发送尝试</h4>
              {detailQuery.isPending ? <p>正在加载尝试记录…</p> : null}
              {!detailQuery.isPending && !detailQuery.data?.attempts?.length ? (
                <p>尚未产生发送尝试。</p>
              ) : null}
              {detailQuery.data?.attempts?.map((attempt) => (
                <div key={attempt.id} className="notification-attempt">
                  <span>第 {attempt.attemptNumber} 次</span>
                  <strong>{attempt.status}</strong>
                  <span>{formatCell(attempt.startedAt)}</span>
                  {attempt.errorMessage ? <small>{attempt.errorMessage}</small> : null}
                </div>
              ))}
            </div>
            {canPublish && canRetryDelivery(selected) ? (
              <button
                type="button"
                className="primary-button"
                disabled={retryMutation.isPending}
                onClick={() => retryMutation.mutate(selected)}
              >
                <RotateCcw size={16} />
                {retryMutation.isPending ? '正在重新入队…' : '立即重试'}
              </button>
            ) : null}
          </article>
        </DetailDrawer>
      ) : null}
    </>
  );
}
