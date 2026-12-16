import { useQuery } from '@tanstack/react-query';
import { RefreshCw, SearchX } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../api';
import { listSubscriptions } from '../../api/modules/billing-operations';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SubscriptionSummary } from '../../types/payment-operations';
import {
  formatSubscriptionDate,
  SubscriptionDrawer,
  subscriptionStatusLabels,
} from './SubscriptionDrawer';
import './finance-ios.css';

const PAGE_SIZE = 20;
const filterFields: FieldConfig[] = [
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: Object.entries(subscriptionStatusLabels).map(([value, label]) => ({
      value,
      label,
    })),
  },
  {
    key: 'tenantId',
    label: '租户 ID',
    placeholder: '输入租户 ID',
  },
  { key: 'from', label: '创建开始', type: 'date' },
  { key: 'to', label: '创建结束', type: 'date' },
];

function statusTone(status: string) {
  if (status === 'active' || status === 'trialing') return 'success';
  if (status === 'past_due') return 'danger';
  if (status === 'expired') return 'warning';
  return 'neutral';
}

function expiresWithin(days: number, endAt: string) {
  const end = Date.parse(endAt);
  if (!Number.isFinite(end)) return false;
  const delta = end - Date.now();
  return delta >= 0 && delta <= days * 24 * 60 * 60 * 1000;
}

function SubscriptionTable({
  rows,
  loading,
  onOpen,
}: {
  rows: SubscriptionSummary[];
  loading: boolean;
  onOpen(row: SubscriptionSummary): void;
}) {
  if (loading) {
    return (
      <div className="orders-loading" aria-busy="true">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="finance-skeleton" key={index} />
        ))}
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="empty-state orders-empty-state">
        <SearchX size={24} />
        <strong>没有符合条件的订阅</strong>
        <span>可调整状态、租户或创建日期后重新查询。</span>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="subscriptions-table">
        <thead>
          <tr>
            <th>租户 / 套餐</th>
            <th>状态</th>
            <th>有效期</th>
            <th>自动续费</th>
            <th>创建时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={expiresWithin(7, row.endAt) ? 'subscription-expiring-row' : ''}>
              <td data-label="租户 / 套餐">
                <div className="order-primary-cell">
                  <strong>{row.tenantId}</strong>
                  <small>套餐 {row.planId}</small>
                </div>
              </td>
              <td data-label="状态">
                <span className={`status-badge badge-${statusTone(row.status)}`}>
                  {subscriptionStatusLabels[row.status] ?? row.status}
                </span>
              </td>
              <td data-label="有效期">
                <div className="subscription-period">
                  <strong>{formatSubscriptionDate(row.endAt)}</strong>
                  <small>始于 {formatSubscriptionDate(row.startAt)}</small>
                  {expiresWithin(7, row.endAt) ? <em>7 天内到期</em> : null}
                </div>
              </td>
              <td data-label="自动续费">
                <span className={`status-badge badge-${row.autoRenew ? 'success' : 'neutral'}`}>
                  {row.autoRenew ? '已开启' : '未开启'}
                </span>
              </td>
              <td data-label="创建时间">{formatSubscriptionDate(row.createdAt)}</td>
              <td data-label="操作">
                <button type="button" className="order-detail-link" onClick={() => onOpen(row)}>
                  详情 / 续费
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SubscriptionsPage() {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canRead = permissions.can('billing.subscription.read');
  const [draft, setDraft] = useState({ status: '', tenantId: '', from: '', to: '' });
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SubscriptionSummary>();
  const rangeInvalid = Boolean(draft.from && draft.to && draft.from > draft.to);
  const query = useQuery({
    queryKey: ['billing', 'subscriptions', activeContext, filters, page],
    queryFn: ({ signal }) =>
      listSubscriptions(
        {
          ...filters,
          tenantId: filters.tenantId.trim() || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
        activeContext,
        signal,
      ),
    enabled: canRead,
    staleTime: 30_000,
  });

  if (!canRead) {
    return (
      <AccessState
        title="无权查看订阅"
        message="当前角色缺少 billing.subscription.read 权限。"
      />
    );
  }

  if (query.error instanceof ApiError && query.error.status === 403) {
    return (
      <AccessState
        title="无权查看订阅"
        message="当前角色缺少 billing.subscription.read 权限。"
      />
    );
  }

  const rows = query.data?.items ?? [];
  return (
    <div className="finance-page finance-ios subscriptions-page">
      <Page
      title="订阅管理"
      description="核对订阅有效期、自动续费状态并执行受审计的人工续费"
      right={
        <button
          type="button"
          className="ghost-button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={15} />
          刷新
        </button>
      }
    >
      <section className="panel orders-workbench">
        <FilterBar
          fields={filterFields}
          values={draft}
          onChange={(values) =>
            setDraft({
              status: values.status ?? '',
              tenantId: values.tenantId ?? '',
              from: values.from ?? '',
              to: values.to ?? '',
            })
          }
          invalid={rangeInvalid}
          onApply={() => {
            if (rangeInvalid) return;
            setFilters(draft);
            setPage(1);
            setSelected(undefined);
          }}
          onReset={() => {
            const empty = { status: '', tenantId: '', from: '', to: '' };
            setDraft(empty);
            setFilters(empty);
            setPage(1);
            setSelected(undefined);
          }}
        />
        {rangeInvalid ? (
          <div className="error-banner" role="alert">
            结束日期不能早于开始日期。
          </div>
        ) : null}
        <div className="orders-list-heading">
          <div>
            <strong>订阅记录</strong>
            <span>
              {query.data
                ? `共 ${new Intl.NumberFormat('zh-CN').format(query.data.total)} 条`
                : '正在读取订阅'}
            </span>
          </div>
          <span>{Object.values(filters).some(Boolean) ? '已应用筛选' : '全部订阅'}</span>
        </div>
        {query.error ? (
          <div className="query-error">
            <ErrorBanner error={query.error} />
            <button type="button" className="ghost-button" onClick={() => void query.refetch()}>
              重试
            </button>
          </div>
        ) : (
          <SubscriptionTable
            rows={rows}
            loading={query.isPending}
            onOpen={setSelected}
          />
        )}
        <PaginationBar
          page={page}
          pageSize={PAGE_SIZE}
          itemCount={rows.length}
          showCount={query.isSuccess}
          onPageChange={setPage}
          disablePrev={page === 1 || query.isFetching}
          disableNext={query.isFetching || !query.data?.hasMore}
          ariaLabel="订阅分页"
        />
      </section>
      {selected ? (
        <SubscriptionDrawer subscription={selected} onClose={() => setSelected(undefined)} />
      ) : null}
      </Page>
    </div>
  );
}
