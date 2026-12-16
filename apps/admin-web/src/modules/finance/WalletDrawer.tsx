import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  RefreshCw,
  WalletCards,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import {
  adjustTenantWallet,
  getTenantWallet,
  listTenantWalletTransactions,
} from '../../api/modules/wallet-pricing';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { ActiveContext } from '../../types';
import { WalletTransaction } from '../../types/wallet-pricing';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  projectedAvailableBalance,
  walletAvailableBalance,
} from './walletPricingModel';

const PAGE_SIZE = 10;
const transactionLabels: Record<string, string> = {
  recharge: '充值',
  gift: '赠送',
  adjustment: '人工调账',
  usage: '功能扣点',
  refund: '退款返还',
};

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

function createIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ??
    `wallet-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function TransactionTable({
  rows,
  loading,
}: {
  rows: WalletTransaction[];
  loading: boolean;
}) {
  if (loading) {
    return <div className="empty-state">正在读取钱包流水…</div>;
  }
  if (!rows.length) {
    return <div className="empty-state">当前钱包还没有点数流水。</div>;
  }

  return (
    <div className="table-wrap">
      <table className="wallet-transactions-table">
        <thead>
          <tr>
            <th>时间 / 类型</th>
            <th>点数变动</th>
            <th>变动后余额</th>
            <th>备注与来源</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const positive = row.points > 0;
            return (
              <tr key={row.id}>
                <td data-label="时间 / 类型">
                  <div className="wallet-transaction-time">
                    <strong>{formatDate(row.createdAt)}</strong>
                    <span>{transactionLabels[row.type] ?? row.type}</span>
                  </div>
                </td>
                <td data-label="点数变动">
                  <span
                    className={`wallet-points-delta ${
                      positive ? 'is-positive' : 'is-negative'
                    }`}
                  >
                    {positive ? '+' : ''}
                    {formatPoints(row.points)}
                  </span>
                </td>
                <td data-label="变动后余额">
                  <strong className="tabular-nums">
                    {formatPoints(row.balanceAfter)}
                  </strong>
                </td>
                <td data-label="备注与来源">
                  <div className="wallet-transaction-note">
                    <strong>{row.note || '无备注'}</strong>
                    {row.referenceType || row.referenceId ? (
                      <small>
                        {row.referenceType ?? '关联'}
                        {row.referenceId ? ` · ${row.referenceId}` : ''}
                      </small>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function WalletDrawer({
  tenantId,
  tenantName,
  context,
  canAdjust,
  onClose,
}: {
  tenantId: string;
  tenantName?: string;
  context?: ActiveContext;
  canAdjust: boolean;
  onClose(): void;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const scopedContext = context ?? auth.activeContext;
  const canRead = permissions.can('finance.wallet.read');
  const canAdjustInternal =
    canAdjust && permissions.can('finance.wallet.adjust');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string>();
  const [form, setForm] = useState({
    direction: 'credit' as 'credit' | 'debit',
    points: '',
    note: '',
  });
  const [validationError, setValidationError] = useState<string>();
  const [confirmation, setConfirmation] = useState<{
    points: number;
    note: string;
    idempotencyKey: string;
  }>();

  const wallet = useQuery({
    queryKey: ['finance', 'wallet', tenantId, scopedContext],
    queryFn: ({ signal }) => getTenantWallet(tenantId, scopedContext, signal),
    enabled: canRead,
  });
  const transactions = useQuery({
    queryKey: ['finance', 'wallet-transactions', tenantId, scopedContext, page],
    queryFn: ({ signal }) =>
      listTenantWalletTransactions(
        tenantId,
        { page, pageSize: PAGE_SIZE },
        scopedContext,
        signal,
      ),
    enabled: canRead,
  });
  const adjustment = useMutation({
    mutationFn: (input: {
      points: number;
      note: string;
      idempotencyKey: string;
    }) => adjustTenantWallet(tenantId, input, scopedContext),
    onSuccess: async (result) => {
      setConfirmation(undefined);
      setForm({ direction: 'credit', points: '', note: '' });
      setValidationError(undefined);
      setNotice(
        `调账已入账，当前可用点数 ${formatPoints(
          walletAvailableBalance(result.wallet),
        )} 点。`,
      );
      setPage(1);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['finance', 'wallet', tenantId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['finance', 'wallet-transactions', tenantId],
        }),
        queryClient.invalidateQueries({ queryKey: ['finance', 'wallets'] }),
      ]);
    },
  });

  const projectedBalance = useMemo(() => {
    if (!wallet.data) return 0;
    return projectedAvailableBalance(
      wallet.data,
      form.direction,
      Number(form.points || 0),
    );
  }, [form.direction, form.points, wallet.data]);

  if (!canRead) {
    return (
      <DrawerFrame
        title="租户钱包"
        subtitle={tenantName || tenantId}
        panelClassName="drawer-panel wide-drawer wallet-drawer"
        role="dialog"
        ariaModal
        ariaLabel="租户钱包"
        closeAriaLabel="关闭租户钱包"
        closeAutoFocus
        onEscape={onClose}
        onClose={onClose}
      >
        <p className="permission-note">
          当前角色缺少 finance.wallet.read 权限，无法查看钱包与流水。
        </p>
      </DrawerFrame>
    );
  }

  function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    if (!canAdjustInternal) return;
    const amount = Number(form.points);
    const note = form.note.trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      setValidationError('调账点数必须大于 0。');
      return;
    }
    if (!Number.isInteger(amount)) {
      setValidationError('调账点数必须是整数。');
      return;
    }
    if (note.length < 3) {
      setValidationError('请填写至少 3 个字符的调账备注。');
      return;
    }
    if (
      form.direction === 'debit' &&
      wallet.data &&
      amount > walletAvailableBalance(wallet.data)
    ) {
      setValidationError('扣减点数不能超过当前可用点数。');
      return;
    }

    setValidationError(undefined);
    adjustment.reset();
    setConfirmation({
      points: form.direction === 'credit' ? amount : -amount,
      note,
      idempotencyKey: createIdempotencyKey(),
    });
  }

  const rows = transactions.data?.items ?? [];
  return (
    <DrawerFrame
      title="租户钱包"
      subtitle={tenantName || tenantId}
      panelClassName="drawer-panel wide-drawer wallet-drawer"
      role="dialog"
      ariaModal
      ariaLabel="租户钱包"
      closeAriaLabel="关闭租户钱包"
      closeAutoFocus
      closeDisabled={adjustment.isPending}
      onEscape={() => {
        if (!confirmation && !adjustment.isPending) onClose();
      }}
      onClose={onClose}
    >
      <div className="wallet-drawer-body">
        {notice ? (
          <SuccessBanner message={notice} onClose={() => setNotice(undefined)} />
        ) : null}
        {wallet.error ? <ErrorBanner error={wallet.error} /> : null}

        <section
          className={`wallet-balance-card${
            wallet.data?.isLowBalance ? ' is-low' : ''
          }`}
          aria-label="钱包余额"
        >
          <div className="wallet-balance-icon">
            <WalletCards size={22} aria-hidden="true" />
          </div>
          <div>
            <span>当前可用点数</span>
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
            aria-label="刷新钱包"
            disabled={wallet.isFetching}
            onClick={() => {
              void wallet.refetch();
              void transactions.refetch();
            }}
          >
            <RefreshCw size={16} />
          </button>
        </section>

        {canAdjustInternal ? (
          <section className="wallet-adjustment-panel">
            <div className="panel-heading">
              <div>
                <h3>人工调账</h3>
                <p>调账会写入不可变流水与审计日志，备注将作为处理依据。</p>
              </div>
            </div>
            <form className="wallet-adjustment-form" onSubmit={submitAdjustment}>
              <fieldset>
                <legend>调账方向</legend>
                <label
                  className={
                    form.direction === 'credit' ? 'direction-option active' : 'direction-option'
                  }
                >
                  <input
                    type="radio"
                    name="wallet-direction"
                    value="credit"
                    checked={form.direction === 'credit'}
                    onChange={() =>
                      setForm((current) => ({ ...current, direction: 'credit' }))
                    }
                  />
                  <ArrowUpRight size={17} aria-hidden="true" />
                  <span>
                    <strong>增加点数</strong>
                    <small>补赠、活动或人工补偿</small>
                  </span>
                </label>
                <label
                  className={
                    form.direction === 'debit' ? 'direction-option active' : 'direction-option'
                  }
                >
                  <input
                    type="radio"
                    name="wallet-direction"
                    value="debit"
                    checked={form.direction === 'debit'}
                    onChange={() =>
                      setForm((current) => ({ ...current, direction: 'debit' }))
                    }
                  />
                  <ArrowDownLeft size={17} aria-hidden="true" />
                  <span>
                    <strong>扣减点数</strong>
                    <small>纠错、回收或冲正</small>
                  </span>
                </label>
              </fieldset>

              <div className="form-grid two-columns">
                <label>
                  点数 *
                  <input
                    required
                    type="number"
                    min="1"
                    step="1"
                    value={form.points}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        points: event.target.value,
                      }))
                    }
                  />
                </label>
                <div className="wallet-projected-balance" aria-live="polite">
                  <span>调账后预计余额</span>
                  <strong className={projectedBalance < 0 ? 'text-danger' : undefined}>
                    {formatPoints(projectedBalance)} 点
                  </strong>
                </div>
              </div>

              <label>
                调账备注 *
                <textarea
                  required
                  rows={3}
                  maxLength={500}
                  value={form.note}
                  placeholder="填写工单号、活动批次、纠错原因等可审计依据"
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      note: event.target.value,
                    }))
                  }
                />
              </label>
              {validationError ? (
                <div className="form-error" role="alert">
                  {validationError}
                </div>
              ) : null}
              <div className="wallet-adjustment-actions">
                <span>提交后将立即影响租户可用点数。</span>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={wallet.isPending}
                >
                  核对并提交调账
                </button>
              </div>
            </form>
          </section>
        ) : (
          <div className="permission-note">
            当前角色可查看钱包与流水，缺少 finance.wallet.adjust 权限，无法执行人工调账。
          </div>
        )}

        <section className="wallet-ledger-panel">
          <div className="panel-heading">
            <div>
              <h3>点数流水</h3>
              <p>充值、赠送、调账、功能扣点和退款返还均按时间留痕。</p>
            </div>
            <button
              type="button"
              className="ghost-button"
              disabled={transactions.isFetching}
              onClick={() => void transactions.refetch()}
            >
              <RefreshCw size={15} />
              刷新流水
            </button>
          </div>
          {transactions.error ? <ErrorBanner error={transactions.error} /> : null}
          <TransactionTable
            rows={rows}
            loading={transactions.isPending}
          />
          <PaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            itemCount={rows.length}
            showCount={transactions.isSuccess}
            onPageChange={setPage}
            disablePrev={page === 1 || transactions.isFetching}
            disableNext={
              transactions.isFetching || !transactions.data?.hasMore
            }
            ariaLabel="钱包流水分页"
          />
        </section>
      </div>

      <DangerConfirmDialog
        open={Boolean(confirmation) && canAdjustInternal}
        title={confirmation?.points && confirmation.points > 0 ? '确认增加点数' : '确认扣减点数'}
        description={
          confirmation
            ? `${confirmation.points > 0 ? '增加' : '扣减'} ${formatPoints(
                Math.abs(confirmation.points),
              )} 点。备注：${confirmation.note}`
            : ''
        }
        confirmLabel="确认入账"
        tone={confirmation?.points && confirmation.points < 0 ? 'danger' : 'primary'}
        pending={adjustment.isPending}
        error={adjustment.error}
        onCancel={() => {
          if (!adjustment.isPending) {
            setConfirmation(undefined);
            adjustment.reset();
          }
        }}
        onConfirm={() => {
          if (confirmation) adjustment.mutate(confirmation);
        }}
      />
    </DrawerFrame>
  );
}
