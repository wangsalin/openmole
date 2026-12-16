import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Clock3,
  RefreshCw,
  ShieldAlert,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api';
import { getFinanceSummary } from '../../api/modules/billing';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import {
  FinanceAlert,
  FinanceAvailability,
  FinanceKpis,
  FinancePeriod,
  FinanceRangeDays,
  FinanceSummary,
} from '../../types/finance';
import { FinanceTrendChart } from './FinanceTrendChart';
import './finance-ios.css';

export interface FinanceQuickLink {
  path: string;
  label: string;
  description: string;
  icon: LucideIcon;
}

const rangeOptions: Array<{ value: FinanceRangeDays; label: string }> = [
  { value: 7, label: '近 7 天' },
  { value: 30, label: '近 30 天' },
  { value: 90, label: '近 90 天' },
];

function financePeriod(days: FinanceRangeDays): FinancePeriod {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  from.setHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

function formatMoney(value: number | null, currency: string) {
  if (value === null) return '暂不可用';
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

function formatCount(value: number | null) {
  if (value === null) return '暂不可用';
  return new Intl.NumberFormat('zh-CN').format(value);
}

function metricIsEmpty(kpis: FinanceKpis) {
  return Object.values(kpis).every((value) => value === null || value === 0);
}

function buildAlerts(summary: FinanceSummary): FinanceAlert[] {
  if (summary.alerts.length) return summary.alerts;
  const alerts: FinanceAlert[] = [];
  if ((summary.kpis.pendingAmount ?? 0) > 0) {
    alerts.push({
      id: 'pending-orders',
      severity: 'warning',
      title: '存在待支付金额',
      description: `当前周期待支付 ${formatMoney(summary.kpis.pendingAmount, summary.currency)}，建议跟进订单支付状态。`,
      href: '/billing/orders?status=pending',
    });
  }
  if ((summary.kpis.expiring7d ?? 0) > 0) {
    alerts.push({
      id: 'expiring-subscriptions',
      severity: 'info',
      title: '7 天内到期订阅',
      description: `${formatCount(summary.kpis.expiring7d)} 个订阅将在 7 天内到期，可提前安排续费触达。`,
      href: '/billing/subscriptions',
    });
  }
  if ((summary.kpis.refundAmount ?? 0) > 0) {
    alerts.push({
      id: 'refunds',
      severity: 'danger',
      title: '周期内发生退款',
      description: `退款金额 ${formatMoney(summary.kpis.refundAmount, summary.currency)}，请核对支付渠道与订单状态。`,
      href: '/billing/orders?status=refunded',
    });
  }
  return alerts;
}

function KpiCard({
  label,
  value,
  unit,
  note,
  tone,
  icon: Icon,
  unavailableReason,
}: {
  label: string;
  value: string;
  unit: string;
  note: string;
  tone: 'cash' | 'warning' | 'danger' | 'subscription' | 'neutral';
  icon: LucideIcon;
  unavailableReason?: string;
}) {
  return (
    <article className={`finance-kpi-card finance-kpi-${tone}`}>
      <div className="finance-kpi-head">
        <span className="finance-kpi-icon" aria-hidden="true">
          <Icon size={17} />
        </span>
        <span>{label}</span>
        <small>{unit}</small>
      </div>
      <strong className={value === '暂不可用' ? 'finance-kpi-unavailable' : undefined}>
        {value}
      </strong>
      <p>{unavailableReason ?? note}</p>
    </article>
  );
}

function LoadingFinance() {
  return (
    <div className="finance-loading" aria-label="财务数据加载中" aria-busy="true">
      <div className="finance-loading-grid">
        {Array.from({ length: 7 }, (_, index) => (
          <div className="finance-skeleton finance-skeleton-card" key={index} />
        ))}
      </div>
      <div className="finance-skeleton finance-skeleton-chart" />
    </div>
  );
}

function availabilityReason(availability: FinanceAvailability) {
  return availability.available ? undefined : availability.reason;
}

export function FinanceOverviewPage({
  title,
  quickLinks,
}: {
  title: string;
  quickLinks: FinanceQuickLink[];
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canRead = permissions.can('billing.order.read');
  const [days, setDays] = useState<FinanceRangeDays>(30);
  const period = useMemo(() => financePeriod(days), [days]);
  const query = useQuery({
    queryKey: ['finance', 'summary', activeContext, period],
    queryFn: ({ signal }) => getFinanceSummary(period, activeContext, signal),
    staleTime: 60_000,
    enabled: canRead,
  });

  if (
    !canRead ||
    (query.error instanceof ApiError && query.error.status === 403)
  ) {
    return (
      <AccessState
        title="无权查看财务总览"
        message="当前角色缺少 billing.order.read 权限。"
      />
    );
  }

  const summary = query.data;
  const grossProfitAvailable =
    summary?.availability.grossProfit.available ||
    summary?.kpis.grossProfit !== null ||
    summary?.kpis.grossMarginPercent !== null;
  const grossProfitReason =
    summary?.availability.grossProfit.reason ?? '后端未返回毛利数据';
  const grossProfitValue =
    summary?.kpis.grossProfit !== null && summary?.kpis.grossProfit !== undefined
      ? formatMoney(summary.kpis.grossProfit, summary.currency)
      : summary?.kpis.grossMarginPercent !== null &&
          summary?.kpis.grossMarginPercent !== undefined
        ? `${summary.kpis.grossMarginPercent.toFixed(1)}%`
        : '暂不可用';

  return (
    <div className="finance-page finance-ios finance-overview-page">
      <Page
      title={title}
      description="现金实收、退款、订阅与 AI 成本口径集中核对"
      right={
        <div className="finance-period-switch" role="group" aria-label="财务统计周期">
          {rangeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              className={days === option.value ? 'active' : undefined}
              aria-pressed={days === option.value}
              onClick={() => setDays(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      {query.isPending ? <LoadingFinance /> : null}
      {query.isError && !(query.error instanceof ApiError && query.error.status === 403) ? (
        <section className="panel finance-error-panel" role="alert">
          <div>
            <h2>财务数据加载失败</h2>
            <p>当前周期数据未能读取，请检查后端摘要接口或稍后重试。</p>
            <ErrorBanner error={query.error} />
          </div>
          <button
            type="button"
            className="ghost-button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={15} />
            重试
          </button>
        </section>
      ) : null}
      {summary ? (
        <>
          {metricIsEmpty(summary.kpis) && !summary.trends.length ? (
            <section className="finance-empty-banner" role="status">
              <Clock3 size={18} aria-hidden="true" />
              <div>
                <strong>当前周期暂无财务活动</strong>
                <span>可切换统计周期，或前往订单流水核对更早记录。</span>
              </div>
            </section>
          ) : null}

          <section className="finance-kpi-grid" aria-label="核心财务指标">
            <KpiCard
              label="实收"
              value={formatMoney(summary.kpis.paidRevenue, summary.currency)}
              unit="金额"
              note="已支付订单的现金流入"
              tone="cash"
              icon={Banknote}
            />
            <KpiCard
              label="待支付"
              value={formatMoney(summary.kpis.pendingAmount, summary.currency)}
              unit="金额"
              note="等待支付结果或人工确认"
              tone="warning"
              icon={Clock3}
            />
            <KpiCard
              label="退款"
              value={formatMoney(summary.kpis.refundAmount, summary.currency)}
              unit="金额"
              note="周期内退款订单金额"
              tone="danger"
              icon={ShieldAlert}
            />
            <KpiCard
              label="订阅活跃"
              value={formatCount(summary.kpis.activeSubscriptions)}
              unit="订阅"
              note="当前生效或试用中的订阅"
              tone="subscription"
              icon={WalletCards}
            />
            <KpiCard
              label="到期 7 天"
              value={formatCount(summary.kpis.expiring7d)}
              unit="订阅"
              note="未来 7 天内到期，需续费跟进"
              tone="warning"
              icon={AlertTriangle}
            />
            <KpiCard
              label="AI 成本"
              value={
                summary.availability.aiCost.available
                  ? formatMoney(summary.kpis.aiCost, summary.currency)
                  : '暂不可用'
              }
              unit="成本"
              note="模型调用与用量归集成本"
              tone="neutral"
              icon={Banknote}
              unavailableReason={availabilityReason(summary.availability.aiCost)}
            />
            <KpiCard
              label="毛利"
              value={grossProfitAvailable ? grossProfitValue : '暂不可用'}
              unit={grossProfitAvailable ? '利润' : '口径'}
              note="实收扣减已归集成本"
              tone={grossProfitAvailable ? 'cash' : 'neutral'}
              icon={WalletCards}
              unavailableReason={grossProfitAvailable ? undefined : grossProfitReason}
            />
          </section>

          <div className="finance-content-grid">
            <section className="panel finance-trend-panel">
              <div className="panel-heading">
                <div>
                  <h2>收入、退款与订单趋势</h2>
                  <p>按日汇总，金额单位为 {summary.currency}</p>
                </div>
                {query.isFetching ? <span className="finance-live-status">更新中</span> : null}
              </div>
              <FinanceTrendChart points={summary.trends} currency={summary.currency} />
            </section>

            <div className="finance-side-stack">
              <section className="panel finance-attention-panel">
                <div className="panel-heading">
                  <div>
                    <h2>待处置提示</h2>
                    <p>需要财务或运营关注的异常与临期事项</p>
                  </div>
                </div>
                <div className="finance-alert-list">
                  {buildAlerts(summary).length ? (
                    buildAlerts(summary).map((alert) => (
                      <article
                        key={alert.id}
                        className={`finance-alert finance-alert-${alert.severity}`}
                      >
                        <span aria-hidden="true" />
                        <div>
                          <strong>{alert.title}</strong>
                          <p>{alert.description}</p>
                        </div>
                        {alert.href ? (
                          <Link to={alert.href} aria-label={`查看${alert.title}`}>
                            <ArrowRight size={16} />
                          </Link>
                        ) : null}
                      </article>
                    ))
                  ) : (
                    <div className="finance-clear-state">
                      <WalletCards size={22} aria-hidden="true" />
                      <strong>暂无待处置事项</strong>
                      <span>当前周期的支付、退款与订阅风险已清零。</span>
                    </div>
                  )}
                </div>
              </section>

              <section className="panel finance-quick-panel">
                <div className="panel-heading">
                  <div>
                    <h2>快捷入口</h2>
                    <p>继续处理订单、订阅与租户账单</p>
                  </div>
                </div>
                <div className="finance-quick-grid">
                  {quickLinks.map(({ path, label, description, icon: Icon }) => (
                    <Link key={path} to={path} className="finance-quick-link">
                      <span className="finance-quick-icon" aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <span>
                        <strong>{label}</strong>
                        <small>{description}</small>
                      </span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </>
      ) : null}
      </Page>
    </div>
  );
}
