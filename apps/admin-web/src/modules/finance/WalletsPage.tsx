import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Coins,
  RefreshCw,
  SearchX,
  WalletCards,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api';
import { listWallets } from '../../api/modules/wallet-pricing';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { TenantWallet } from '../../types/wallet-pricing';
import { WalletDrawer } from './WalletDrawer';
import { walletAvailableBalance } from './walletPricingModel';
import './wallet-pricing.css';
import './finance-ios.css';

const PAGE_SIZE = 20;
const filterFields: FieldConfig[] = [
  {
    key: 'search',
    label: '搜索租户',
    placeholder: '租户名称或 ID',
  },
  {
    key: 'lowBalance',
    label: '余额状态',
    type: 'select',
    options: [
      { value: 'true', label: '低余额' },
      { value: 'false', label: '余额正常' },
    ],
  },
];

function asNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatPoints(value: unknown) {
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: 2,
  }).format(asNumber(value));
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

function WalletTable({
  rows,
  loading,
  onOpen,
}: {
  rows: TenantWallet[];
  loading: boolean;
  onOpen(row: TenantWallet): void;
}) {
  if (loading) {
    return (
      <div className="wallet-table-loading" aria-busy="true">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="finance-skeleton" key={index} />
        ))}
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="empty-state wallet-empty-state">
        <SearchX size={24} />
        <strong>没有符合条件的租户钱包</strong>
        <span>可调整租户搜索或低余额筛选后重新查询。</span>
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="wallet-table">
        <thead>
          <tr>
            <th>租户</th>
            <th>可用点数</th>
            <th>总余额 / 预占</th>
            <th>低余额阈值</th>
            <th>状态</th>
            <th>最近更新</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.appId}:${row.tenantId}`}>
              <td data-label="租户">
                <div className="wallet-tenant-cell">
                  <strong>{row.tenantName || row.tenantId}</strong>
                  <small>{row.tenantId}</small>
                </div>
              </td>
              <td data-label="可用点数">
                <strong className="wallet-balance-value">
                  {formatPoints(walletAvailableBalance(row))}
                </strong>
              </td>
              <td data-label="总余额 / 预占">
                <div className="wallet-balance-breakdown">
                  <strong>{formatPoints(row.balance)}</strong>
                  <small>预占 {formatPoints(row.reservedBalance)}</small>
                </div>
              </td>
              <td data-label="低余额阈值">
                {formatPoints(row.lowBalanceThreshold)}
              </td>
              <td data-label="状态">
                <span
                  className={`status-badge badge-${
                    row.isLowBalance ? 'warning' : 'success'
                  }`}
                >
                  {row.isLowBalance ? (
                    <>
                      <AlertTriangle size={13} />
                      低余额
                    </>
                  ) : (
                    '余额正常'
                  )}
                </span>
              </td>
              <td data-label="最近更新">{formatDate(row.updatedAt)}</td>
              <td data-label="操作">
                <button
                  type="button"
                  className="order-detail-link"
                  onClick={() => onOpen(row)}
                >
                  流水 / 调账
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WalletsPage({ canAdjust }: { canAdjust: boolean }) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canRead = permissions.can('finance.wallet.read');
  const canReadPricing = permissions.can('finance.pricing.read');
  const canAdjustWallet =
    canAdjust && permissions.can('finance.wallet.adjust');
  const [draft, setDraft] = useState({ search: '', lowBalance: '' });
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<TenantWallet>();
  const query = useQuery({
    queryKey: ['finance', 'wallets', activeContext, filters, page],
    queryFn: ({ signal }) =>
      listWallets(
        {
          page,
          pageSize: PAGE_SIZE,
          search: filters.search.trim() || undefined,
          lowBalance:
            filters.lowBalance === '' ? undefined : filters.lowBalance === 'true',
        },
        activeContext,
        signal,
      ),
    enabled: canRead,
  });

  if (!canRead) {
    return (
      <AccessState
        title="无权查看租户钱包"
        message="当前角色缺少 finance.wallet.read 权限。"
      />
    );
  }

  if (query.error instanceof ApiError && query.error.status === 403) {
    return (
      <AccessState
        title="无权查看租户钱包"
        message="当前角色缺少 finance.wallet.read 权限。"
      />
    );
  }

  const rows = query.data?.items ?? [];
  const pageBalance = rows.reduce(
    (total, row) => total + walletAvailableBalance(row),
    0,
  );
  const lowBalanceCount =
    query.data?.summary?.lowBalanceCount ??
    rows.filter((row) => row.isLowBalance).length;
  const totalBalance = query.data?.summary?.totalBalance ?? pageBalance;
  const lowBalanceLabel = query.data?.summary
    ? '全部筛选结果'
    : '当前页';

  return (
    <div className="finance-page finance-ios wallets-page">
      <Page
      title="租户钱包"
      description="集中查看点数余额、低余额风险与不可变流水，并执行受审计的人工调账"
      right={
        <div className="page-actions">
          {canReadPricing ? (
            <Link className="ghost-button" to="/finance/pricing">
              点数定价
              <ArrowRight size={15} />
            </Link>
          ) : null}
          <button
            type="button"
            className="ghost-button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      }
    >
      <section className="wallet-kpi-grid" aria-label="钱包概览">
        <article className="wallet-kpi-card">
          <span className="wallet-kpi-icon">
            <Coins size={18} />
          </span>
          <div>
            <span>可用点数</span>
            <strong>{formatPoints(totalBalance)}</strong>
            <small>{lowBalanceLabel}合计</small>
          </div>
        </article>
        <article className="wallet-kpi-card wallet-kpi-warning">
          <span className="wallet-kpi-icon">
            <AlertTriangle size={18} />
          </span>
          <div>
            <span>低余额租户</span>
            <strong>{lowBalanceCount}</strong>
            <small>低于租户阈值</small>
          </div>
        </article>
        <article className="wallet-kpi-card">
          <span className="wallet-kpi-icon">
            <WalletCards size={18} />
          </span>
          <div>
            <span>钱包总数</span>
            <strong>
              {query.data
                ? new Intl.NumberFormat('zh-CN').format(query.data.total)
                : '—'}
            </strong>
            <small>当前 App 范围</small>
          </div>
        </article>
      </section>

      <section className="panel wallet-list-panel">
        <FilterBar
          fields={filterFields}
          values={draft}
          onChange={(values) =>
            setDraft({
              search: values.search ?? '',
              lowBalance: values.lowBalance ?? '',
            })
          }
          onApply={() => {
            setFilters(draft);
            setPage(1);
            setSelected(undefined);
          }}
          onReset={() => {
            const empty = { search: '', lowBalance: '' };
            setDraft(empty);
            setFilters(empty);
            setPage(1);
            setSelected(undefined);
          }}
        />
        <div className="wallet-list-heading">
          <div>
            <h2>钱包列表</h2>
            <p>
              {query.data
                ? `共 ${new Intl.NumberFormat('zh-CN').format(query.data.total)} 个钱包`
                : '正在读取钱包数据'}
            </p>
          </div>
          {query.isFetching ? <span className="finance-live-status">更新中</span> : null}
        </div>
        {query.error ? (
          <div className="query-error">
            <ErrorBanner error={query.error} />
            <button
              type="button"
              className="ghost-button"
              onClick={() => void query.refetch()}
            >
              重试
            </button>
          </div>
        ) : (
          <WalletTable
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
          ariaLabel="租户钱包分页"
        />
      </section>

      {selected ? (
        <WalletDrawer
          tenantId={selected.tenantId}
          tenantName={selected.tenantName ?? undefined}
          context={activeContext}
          canAdjust={canAdjustWallet}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
      </Page>
    </div>
  );
}
