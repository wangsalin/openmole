import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Boxes,
  CalendarClock,
  CheckCircle2,
  Clock,
  LifeBuoy,
  RefreshCw,
  ShieldAlert,
  Wallet,
  Webhook,
  Workflow,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDashboard, getDashboardInsights, getHealth } from '../../api';
import { useAuth } from '../../AuthContext';
import { useI18n } from '../../shared/i18n/I18nContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { HeroBanner, HeroKpiItem } from '../../shared/ui/HeroBanner';
import { formatCell } from '../../shared/utils/format';
import { DashboardTrendPoint } from '../../types';
import './overview-ios.css';

const alertCopy = {
  'zh-CN': {
    lowBalanceTenants: '低余额租户',
    lowBalanceHint: '可用点数低于预警阈值',
    expiringTenants: '7 日内到期租户',
    expiringTenantsHint: '检查套餐与续费安排',
    pendingVerifications: '待审核资质',
    pendingVerificationsHint: '等待资质材料审核',
    openSupportTickets: '待处理工单',
    openSupportTicketsHint: '待处理或处理中',
    workflowHealth: '工作流异常',
    workflowHealthHint: '停用 {disabled} · 24h 失败/阻断 {failed}',
    highFailureProviders: '高失败率 Provider',
    highFailureProvidersHint: '近 24h 至少 5 次调用且失败率 ≥ 30%',
  },
  'en-US': {
    lowBalanceTenants: 'Low-balance tenants',
    lowBalanceHint: 'Available points below threshold',
    expiringTenants: 'Tenants expiring in 7 days',
    expiringTenantsHint: 'Review plans and renewals',
    pendingVerifications: 'Pending verifications',
    pendingVerificationsHint: 'Awaiting material review',
    openSupportTickets: 'Open support tickets',
    openSupportTicketsHint: 'Open or in progress',
    workflowHealth: 'Workflow health',
    workflowHealthHint: '{disabled} disabled · {failed} failed/blocked in 24h',
    highFailureProviders: 'High-failure providers',
    highFailureProvidersHint: 'At least 5 calls in 24h with ≥ 30% failures',
  },
} as const;

function RuntimeItem({
  label,
  value,
  tone = 'normal',
}: {
  label: string;
  value: string;
  tone?: 'normal' | 'danger';
}) {
  return (
    <div className={`runtime-item${tone === 'danger' ? ' runtime-item-error' : ''}`}>
      <Boxes size={16} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function SevenDayTrendChart({
  data,
  showAiMetric,
  days,
}: {
  data: DashboardTrendPoint[];
  showAiMetric: boolean;
  days: 7 | 30;
}) {
  const { t } = useI18n();
  const chart = useMemo(() => {
    const width = 560;
    const height = 190;
    const padLeft = 34;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 28;
    const innerWidth = width - padLeft - padRight;
    const innerHeight = height - padTop - padBottom;

    const maxVal = Math.max(
      1,
      ...data.flatMap((point) => [
        point.orders,
        showAiMetric ? point.aiCalls : 0,
        point.failedTasks,
      ]),
    );

    const xFor = (index: number) =>
      data.length <= 1
        ? padLeft + innerWidth / 2
        : padLeft + (index / (data.length - 1)) * innerWidth;
    const yFor = (val: number) => padTop + innerHeight - (val / maxVal) * innerHeight;

    const buildPath = (getter: (point: DashboardTrendPoint) => number) =>
      data
        .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(index).toFixed(1)} ${yFor(getter(point)).toFixed(1)}`)
        .join(' ');

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      innerHeight,
      maxVal,
      xFor,
      yFor,
      ordersPath: buildPath((p) => p.orders),
      aiPath: showAiMetric ? buildPath((p) => p.aiCalls) : '',
      failedPath: buildPath((p) => p.failedTasks),
    };
  }, [data, showAiMetric]);

  if (!data.length) {
    return (
      <div className="empty-state">
        {t('overview.noTrendData', { days })}
      </div>
    );
  }

  const totalRevenue = data.reduce((sum, item) => sum + (item.revenueCents ?? 0), 0);
  const totalAiCost = data.reduce((sum, item) => sum + (item.aiCostAmount ?? 0), 0);

  return (
    <div className="trend-chart-wrap">
      <div className="trend-legend">
        <span className="trend-legend-item">
          <span className="legend-dot legend-dot-orders" />
          {t('overview.ordersLegend')}
        </span>
        {showAiMetric ? (
          <span className="trend-legend-item">
            <span className="legend-dot legend-dot-ai" />
            {t('overview.aiCallsLegend')}
          </span>
        ) : null}
        <span className="trend-legend-item">
          <span className="legend-dot legend-dot-failed" />
          {t('overview.failedTasksLegend')}
        </span>
        <span className="trend-legend-item trend-legend-summary tabular-nums">
          {t('overview.revenueSummary', {
            days,
            amount: (totalRevenue / 100).toFixed(2),
          })}
        </span>
        {showAiMetric ? (
          <span className="trend-legend-item tabular-nums">
            {t('overview.aiCostSummary', {
              amount: totalAiCost.toFixed(4),
            })}
          </span>
        ) : null}
      </div>

      <svg
        className="trend-svg"
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        role="img"
        aria-label={t('overview.trendAria', { days })}
      >
        {[0, 0.5, 1].map((ratio) => {
          const y = chart.padTop + chart.innerHeight * (1 - ratio);
          const tick = Math.round(chart.maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={chart.padLeft}
                y1={y}
                x2={chart.width - chart.padRight}
                y2={y}
                stroke="var(--ios-separator)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={chart.padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--ios-secondary-label)"
              >
                {tick}
              </text>
            </g>
          );
        })}

        <path
          d={chart.ordersPath}
          fill="none"
          stroke="var(--ios-accent)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        {showAiMetric ? (
          <path d={chart.aiPath} fill="none" stroke="var(--ios-blue)" strokeWidth="2" strokeLinejoin="round" />
        ) : null}
        <path d={chart.failedPath} fill="none" stroke="var(--ios-red)" strokeWidth="2" strokeDasharray="4 2" />

        {data.map((point, index) => {
          const x = chart.xFor(index);
          const label = point.date.slice(5);
          const showLabel =
            days === 7 ||
            index === 0 ||
            index === data.length - 1 ||
            index % 5 === 0;
          return (
            <g key={point.date}>
              <circle
                cx={x}
                cy={chart.yFor(point.orders)}
                r="3.5"
                fill="var(--ios-accent)"
              >
                <title>
                  {t('overview.orderTooltip', {
                    date: point.date,
                    count: point.orders,
                  })}
                </title>
              </circle>
              {showAiMetric ? (
                <circle cx={x} cy={chart.yFor(point.aiCalls)} r="3" fill="var(--ios-blue)">
                  <title>
                    {t('overview.aiCallTooltip', {
                      date: point.date,
                      count: point.aiCalls,
                    })}
                  </title>
                </circle>
              ) : null}
              <circle cx={x} cy={chart.yFor(point.failedTasks)} r="3" fill="var(--ios-red)">
                <title>
                  {t('overview.failedTaskTooltip', {
                    date: point.date,
                    count: point.failedTasks,
                  })}
                </title>
              </circle>
              {showLabel ? (
                <text
                  x={x}
                  y={chart.height - 6}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--ios-secondary-label)"
                >
                  {label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function OverviewPage({
  showAiMetric,
  visiblePaths,
}: {
  showAiMetric: boolean;
  visiblePaths: Set<string>;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const copy = alertCopy[locale];
  const canRead = permissions.can('dashboard.read');
  const [trendRange, setTrendRange] = useState<7 | 30>(7);

  const summary = useQuery({
    queryKey: ['dashboard', auth.activeContext],
    queryFn: () => getDashboard(auth.activeContext),
    enabled: canRead,
  });
  const insights = useQuery({
    queryKey: ['dashboard-insights', auth.activeContext],
    queryFn: () => getDashboardInsights(auth.activeContext),
    enabled: canRead && Boolean(summary.data && !summary.data.todos),
    retry: false,
  });
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: 30_000,
  });

  if (!canRead) {
    return (
      <AccessState
        title="经营总览"
        message="当前角色缺少 dashboard.read 权限。"
      />
    );
  }

  const checks = [
    { key: 'postgres', label: 'PostgreSQL' },
    { key: 'redis', label: 'Redis' },
    { key: 'minio', label: 'MinIO' },
  ] as const;

  const todos = summary.data?.todos ?? insights.data?.todos;
  const trends7d = summary.data?.trends7d ?? insights.data?.trends7d ?? [];
  const trends30d = summary.data?.trends30d ?? insights.data?.trends30d ?? [];
  const activeTrend = trendRange === 7 ? trends7d : trends30d;
  const recentExceptions =
    summary.data?.recentExceptions ?? insights.data?.recentExceptions ?? [];
  const canNavigate = (path: string) => visiblePaths.has(path);

  const attentionCount = [
    {
      path: '/system/tasks',
      count: (todos?.pendingTasks ?? 0) + (todos?.failedTasks ?? 0),
    },
    {
      path: '/ai',
      count: showAiMetric ? todos?.aiFailures24h ?? 0 : 0,
    },
    {
      path: '/billing/subscriptions',
      count: todos?.expiringSubscriptions7d ?? 0,
    },
    {
      path: '/developer',
      count: todos?.failedWebhooks ?? 0,
    },
    {
      path: '/finance/wallets',
      count: todos?.lowBalanceTenants ?? 0,
    },
    {
      path: '/tenants',
      count: todos?.expiringTenants7d ?? 0,
    },
    {
      path: '/verifications',
      count: todos?.pendingVerifications ?? 0,
    },
    {
      path: '/support',
      count: todos?.openSupportTickets ?? 0,
    },
    {
      path: '/ai/workflows',
      count: showAiMetric
        ? (todos?.disabledWorkflows ?? 0) +
          (todos?.workflowFailures24h ?? 0)
        : 0,
    },
    {
      path: '/ai/monitor',
      count: showAiMetric ? todos?.highFailureProviders ?? 0 : 0,
    },
  ]
    .filter(({ path }) => canNavigate(path))
    .reduce((sum, item) => sum + item.count, 0);

  const hasCritical =
    health.data?.status === 'degraded' ||
    (canNavigate('/system/tasks') && (todos?.failedTasks ?? 0) > 0) ||
    (showAiMetric &&
      canNavigate('/ai') &&
      (todos?.aiFailures24h ?? 0) > 0) ||
    (showAiMetric &&
      canNavigate('/ai/workflows') &&
      (todos?.workflowFailures24h ?? 0) > 0) ||
    (showAiMetric &&
      canNavigate('/ai/monitor') &&
      (todos?.highFailureProviders ?? 0) > 0);
  const statusTone = hasCritical ? 'critical' : attentionCount > 0 ? 'attention' : 'normal';
  const statusLabel = hasCritical
    ? t('overview.statusCritical')
    : attentionCount > 0
      ? t('overview.statusAttention', { count: attentionCount })
      : t('overview.statusStable');

  const heroKpis: HeroKpiItem[] = [
    {
      key: 'todayRevenue',
      label: t('overview.todayRevenue'),
      value:
        summary.data?.todayRevenueCents === undefined
          ? '—'
          : `¥${(summary.data.todayRevenueCents / 100).toFixed(2)}`,
      hint: t('overview.paidOrders'),
      tone: 'success',
      onClick: canNavigate('/billing/orders')
        ? () => navigate('/billing/orders')
        : undefined,
    },
    ...(showAiMetric
      ? [
          {
            key: 'todayAiCost',
            label: t('overview.todayAiCost'),
            value:
              summary.data?.todayAiCostAmount === undefined
                ? '—'
                : `$${summary.data.todayAiCostAmount.toFixed(4)}`,
            hint: t('overview.aiCostHint'),
            tone: 'warning' as const,
            onClick: canNavigate('/ai/monitor')
              ? () => navigate('/ai/monitor')
              : undefined,
          },
          {
            key: 'workflowSuccess',
            label: t('overview.workflowSuccess'),
            value:
              summary.data?.workflowSuccessRate24h === null ||
              summary.data?.workflowSuccessRate24h === undefined
                ? '—'
                : `${summary.data.workflowSuccessRate24h.toFixed(1)}%`,
            hint: t('overview.testWindow'),
            tone:
              summary.data?.workflowSuccessRate24h !== null &&
              summary.data?.workflowSuccessRate24h !== undefined &&
              summary.data.workflowSuccessRate24h < 90
                ? ('danger' as const)
                : ('success' as const),
            onClick: canNavigate('/ai/workflows')
              ? () => navigate('/ai/workflows')
              : undefined,
          },
        ]
      : []),
    {
      key: 'tenants',
      label: t('overview.tenants'),
      value: summary.data?.tenants ?? '—',
      hint: t('overview.tenantsHint'),
      onClick: canNavigate('/tenants') ? () => navigate('/tenants') : undefined,
    },
    {
      key: 'orders',
      label: t('overview.orders'),
      value: summary.data?.orders ?? '—',
      hint: t('overview.ordersHint'),
      onClick: canNavigate('/billing/orders')
        ? () => navigate('/billing/orders')
        : undefined,
    },
    {
      key: 'tasks',
      label: t('overview.tasks'),
      value: summary.data?.tasks ?? '—',
      hint: todos?.failedTasks
        ? t('overview.failedCount', { count: todos.failedTasks })
        : t('overview.tasksHint'),
      tone: todos?.failedTasks ? 'danger' : 'neutral',
      onClick: canNavigate('/system/tasks')
        ? () => navigate('/system/tasks')
        : undefined,
    },
  ];
  if (showAiMetric) {
    heroKpis.push({
      key: 'aiCalls',
      label: t('overview.aiCalls'),
      value: summary.data?.aiCalls ?? '—',
      hint: todos?.aiFailures24h
        ? t('overview.aiFailuresHint', { count: todos.aiFailures24h })
        : t('overview.aiCallsHint'),
      tone: todos?.aiFailures24h ? 'warning' : 'neutral',
      onClick: canNavigate('/ai') ? () => navigate('/ai') : undefined,
    });
  }

  const todoCards = [
    {
      key: 'pendingTasks',
      label: t('overview.pendingTasks'),
      value: todos?.pendingTasks ?? '—',
      sub: t('overview.asyncQueued'),
      path: '/system/tasks',
      icon: Clock,
      tone: (todos?.pendingTasks ?? 0) > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'failedTasks',
      label: t('overview.failedTasks'),
      value: todos?.failedTasks ?? '—',
      sub: t('overview.manualInvestigation'),
      path: '/system/tasks',
      icon: AlertCircle,
      tone: (todos?.failedTasks ?? 0) > 0 ? 'danger' : 'success',
    },
    ...(showAiMetric
      ? [
          {
            key: 'aiFailures24h',
            label: t('overview.aiFailures24h'),
            value: todos?.aiFailures24h ?? '—',
            sub: t('overview.modelErrors'),
            path: '/ai',
            icon: ShieldAlert,
            tone: (todos?.aiFailures24h ?? 0) > 0 ? 'danger' : 'success',
          },
        ]
      : []),
    {
      key: 'expiringSubscriptions7d',
      label: t('overview.expiringSubscriptions'),
      value: todos?.expiringSubscriptions7d ?? '—',
      sub: t('overview.renewalFollowUp'),
      path: '/billing/subscriptions',
      icon: CheckCircle2,
      tone: (todos?.expiringSubscriptions7d ?? 0) > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'failedWebhooks',
      label: t('overview.failedWebhooks'),
      value: todos?.failedWebhooks ?? '—',
      sub: t('overview.deliveryFailures'),
      path: '/developer',
      icon: Webhook,
      tone: (todos?.failedWebhooks ?? 0) > 0 ? 'danger' : 'neutral',
    },
    {
      key: 'lowBalanceTenants',
      label: copy.lowBalanceTenants,
      value: todos === undefined ? '—' : todos.lowBalanceTenants ?? 0,
      sub: copy.lowBalanceHint,
      path: '/finance/wallets',
      icon: Wallet,
      tone: (todos?.lowBalanceTenants ?? 0) > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'expiringTenants7d',
      label: copy.expiringTenants,
      value: todos === undefined ? '—' : todos.expiringTenants7d ?? 0,
      sub: copy.expiringTenantsHint,
      path: '/tenants',
      icon: CalendarClock,
      tone: (todos?.expiringTenants7d ?? 0) > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'pendingVerifications',
      label: copy.pendingVerifications,
      value: todos === undefined ? '—' : todos.pendingVerifications ?? 0,
      sub: copy.pendingVerificationsHint,
      path: '/verifications',
      icon: BadgeCheck,
      tone: (todos?.pendingVerifications ?? 0) > 0 ? 'warning' : 'success',
    },
    {
      key: 'openSupportTickets',
      label: copy.openSupportTickets,
      value: todos === undefined ? '—' : todos.openSupportTickets ?? 0,
      sub: copy.openSupportTicketsHint,
      path: '/support',
      icon: LifeBuoy,
      tone: (todos?.openSupportTickets ?? 0) > 0 ? 'warning' : 'success',
    },
    ...(showAiMetric
      ? [
          {
            key: 'workflowHealth',
            label: copy.workflowHealth,
            value:
              todos === undefined
                ? '—'
                : (todos.disabledWorkflows ?? 0) +
                  (todos.workflowFailures24h ?? 0),
            sub: copy.workflowHealthHint
              .replace(
                '{disabled}',
                String(todos?.disabledWorkflows ?? 0),
              )
              .replace(
                '{failed}',
                String(todos?.workflowFailures24h ?? 0),
              ),
            path: '/ai/workflows',
            icon: Workflow,
            tone:
              (todos?.disabledWorkflows ?? 0) > 0 ||
              (todos?.workflowFailures24h ?? 0) > 0
                ? 'danger'
                : 'success',
          },
          {
            key: 'highFailureProviders',
            label: copy.highFailureProviders,
            value:
              todos === undefined
                ? '—'
                : todos.highFailureProviders ?? 0,
            sub: copy.highFailureProvidersHint,
            path: '/ai/monitor',
            icon: Activity,
            tone:
              (todos?.highFailureProviders ?? 0) > 0
                ? 'danger'
                : 'success',
          },
        ]
      : []),
  ].filter(({ path }) => canNavigate(path));

  return (
    <div className="overview-page overview-ios">
      <HeroBanner
        eyebrow={t('overview.eyebrow')}
        title={
          attentionCount > 0
            ? t('overview.titleAttention', { count: attentionCount })
            : t('overview.titleStable')
        }
        description={t('overview.description')}
        statusLabel={statusLabel}
        statusTone={statusTone}
        actions={
          <>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                void summary.refetch();
                void insights.refetch();
                void health.refetch();
              }}
            >
              <RefreshCw size={15} />
              {t('overview.refresh')}
            </button>
            {canNavigate('/tenants') ? (
              <button type="button" className="primary-button" onClick={() => navigate('/tenants')}>
                {t('overview.manageTenants')}
                <ArrowRight size={15} />
              </button>
            ) : null}
          </>
        }
        kpis={heroKpis}
      />

      {summary.isError ? (
        <section className="panel query-error" role="alert">
          <ErrorBanner error={summary.error} />
          <button type="button" className="ghost-button" onClick={() => void summary.refetch()}>
            {t('overview.retryStats')}
          </button>
        </section>
      ) : null}

      <section aria-label={t('overview.todayTodoAria')}>
        <div className="todo-strip">
          {todoCards.map(({ key, label, value, sub, path, icon: Icon, tone }) => (
            <button
              key={key}
              type="button"
              className="todo-card"
              onClick={() => navigate(path)}
            >
              <div className="todo-card-top">
                <span>{label}</span>
                <span className={`status-badge badge-${tone}`}>
                  <Icon size={13} aria-hidden="true" />
                </span>
              </div>
              <strong className="tabular-nums">{value}</strong>
              <span className="todo-card-sub">{sub}</span>
            </button>
          ))}
        </div>
      </section>

      <div className="overview-split-grid">
        <section
          className="panel"
          aria-label={t('overview.trendPanelAria', { days: trendRange })}
        >
          <div className="panel-heading">
            <h2>{t('overview.trendTitle', { days: trendRange })}</h2>
            <div
              className="segmented-control"
              role="group"
              aria-label={t('overview.trendRangeAria')}
            >
              <button
                type="button"
                className={trendRange === 7 ? 'active' : ''}
                onClick={() => setTrendRange(7)}
              >
                {t('overview.days7')}
              </button>
              <button
                type="button"
                className={trendRange === 30 ? 'active' : ''}
                onClick={() => setTrendRange(30)}
              >
                {t('overview.days30')}
              </button>
            </div>
          </div>
          <SevenDayTrendChart
            data={activeTrend}
            showAiMetric={showAiMetric}
            days={trendRange}
          />
        </section>

        <section className="panel" aria-label={t('overview.exceptionsAria')}>
          <div className="panel-heading">
            <h2>{t('overview.recentExceptions')}</h2>
            {canNavigate('/system/tasks') ? (
              <button
                type="button"
                className="ghost-button overview-inline-action"
                onClick={() => navigate('/system/tasks')}
              >
                {t('overview.allTasks')}
              </button>
            ) : null}
          </div>
          {recentExceptions.length ? (
            <ul className="exception-list">
              {recentExceptions.slice(0, 8).map((item) => (
                <li key={item.id} className="exception-item">
                  <div className="exception-item-head">
                    <strong>{item.title}</strong>
                    <span className="status-badge badge-danger">{item.source}</span>
                  </div>
                  {item.reason ? (
                    <span className="exception-item-reason">
                      {item.reason}
                    </span>
                  ) : null}
                  <div className="exception-item-meta">
                    <span>{formatCell(item.createdAt)}</span>
                    {item.requestId ? <code>req: {item.requestId}</code> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty-state">{t('overview.noExceptions')}</div>
          )}
        </section>
      </div>

      <section className="panel" aria-label={t('overview.healthAria')}>
        <div className="panel-heading">
          <h2>{t('overview.healthTitle')}</h2>
          <button
            type="button"
            className="ghost-button"
            disabled={health.isFetching}
            onClick={() => void health.refetch()}
          >
            {health.isFetching
              ? t('overview.checking')
              : t('overview.refreshStatus')}
          </button>
        </div>
        {health.isError ? (
          <div role="alert">
            <ErrorBanner error={health.error} />
          </div>
        ) : health.data ? (
          <>
            <p className="runtime-caption">
              {health.data.status === 'ok'
                ? t('overview.allDependenciesNormal')
                : t('overview.someServicesAbnormal')}{' '}
              ·{' '}
              {t('overview.lastChecked', {
                time: formatCell(health.data.timestamp),
              })}
            </p>
            <div className="runtime-grid">
              <RuntimeItem
                label={t('overview.apiResponse')}
                value={`${health.data.latencyMs} ms`}
              />
              {checks.map(({ key, label }) => {
                const check = health.data?.checks[key];
                return (
                  <RuntimeItem
                    key={key}
                    label={label}
                    tone={check?.status === 'ok' ? 'normal' : 'danger'}
                    value={
                      check
                        ? `${
                            check.status === 'ok'
                              ? t('overview.normal')
                              : t('overview.abnormal')
                          } · ${check.latencyMs} ms`
                        : t('overview.unknownStatus')
                    }
                  />
                );
              })}
            </div>
          </>
        ) : (
          <div className="empty-state" role="status">
            {t('overview.checkingServices')}
          </div>
        )}
      </section>
    </div>
  );
}
