import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  RefreshCw,
  WalletCards,
} from 'lucide-react';
import { useState } from 'react';
import {
  getTenantWallet,
  listTenantWalletTransactions,
} from '../../api/modules/wallet-pricing';
import { ActiveContext } from '../../types';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { WalletDrawer } from '../finance/WalletDrawer';
import { walletAvailableBalance } from '../finance/walletPricingModel';

function formatPoints(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: 2,
  }).format(value);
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

const typeLabels: Record<string, string> = {
  recharge: '充值',
  gift: '赠送',
  adjustment: '人工调账',
  usage: '功能扣点',
  refund: '退款返还',
};

export function TenantWalletPanel({
  tenantId,
  tenantName,
  context,
  canAdjust,
}: {
  tenantId: string;
  tenantName?: string;
  context?: ActiveContext;
  canAdjust: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wallet = useQuery({
    queryKey: ['finance', 'wallet', tenantId, context],
    queryFn: ({ signal }) => getTenantWallet(tenantId, context, signal),
  });
  const transactions = useQuery({
    queryKey: ['finance', 'wallet-transactions', tenantId, context, 1, 5],
    queryFn: ({ signal }) =>
      listTenantWalletTransactions(
        tenantId,
        { page: 1, pageSize: 5 },
        context,
        signal,
      ),
  });

  return (
    <div className="tenant-wallet-panel">
      {wallet.error ? <ErrorBanner error={wallet.error} /> : null}
      {transactions.error ? <ErrorBanner error={transactions.error} /> : null}

      <section
        className={`wallet-balance-card${
          wallet.data?.isLowBalance ? ' is-low' : ''
        }`}
      >
        <div className="wallet-balance-icon">
          <WalletCards size={22} aria-hidden="true" />
        </div>
        <div>
          <span>可用点数</span>
          <strong>
            {wallet.isPending
              ? '读取中…'
              : formatPoints(walletAvailableBalance(wallet.data))}
          </strong>
          <small>
            总余额 {formatPoints(wallet.data?.balance ?? 0)} · 预占{' '}
            {formatPoints(wallet.data?.reservedBalance ?? 0)} · 阈值{' '}
            {formatPoints(wallet.data?.lowBalanceThreshold ?? 100)} 点
          </small>
        </div>
        {wallet.data?.isLowBalance ? (
          <span className="status-badge badge-warning">
            <AlertTriangle size={14} />
            低余额
          </span>
        ) : null}
        <button
          type="button"
          className="icon-button"
          aria-label="刷新租户钱包"
          disabled={wallet.isFetching}
          onClick={() => {
            void wallet.refetch();
            void transactions.refetch();
          }}
        >
          <RefreshCw size={16} />
        </button>
      </section>

      <div className="tenant-wallet-heading">
        <div>
          <h3>最近点数流水</h3>
          <p>查看最近 5 条充值、调账与功能扣点记录。</p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setOpen(true)}
        >
          {canAdjust ? '查看流水与调账' : '查看完整流水'}
          <ArrowRight size={15} />
        </button>
      </div>

      {transactions.isPending ? (
        <div className="empty-state">正在读取钱包流水…</div>
      ) : transactions.data?.items.length ? (
        <div className="tenant-wallet-recent-list">
          {transactions.data.items.map((row) => (
            <div className="tenant-wallet-recent-row" key={row.id}>
              <span
                className={`wallet-points-delta ${
                  row.points > 0 ? 'is-positive' : 'is-negative'
                }`}
              >
                {row.points > 0 ? '+' : ''}
                {formatPoints(row.points)}
              </span>
              <div>
                <strong>{row.note || typeLabels[row.type] || row.type}</strong>
                <small>
                  {typeLabels[row.type] ?? row.type} · {formatDate(row.createdAt)}
                </small>
              </div>
              <span>余额 {formatPoints(row.balanceAfter)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">当前租户还没有点数流水。</div>
      )}

      {open ? (
        <WalletDrawer
          tenantId={tenantId}
          tenantName={tenantName}
          context={context}
          canAdjust={canAdjust}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
