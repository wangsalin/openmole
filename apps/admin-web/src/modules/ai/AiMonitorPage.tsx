import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../AuthContext';
import {
  getAiCall,
  getAiMonitorSummary,
  listAiCalls,
} from '../../api/modules/ai';
import { AiCall, AiCallDiagnosticEvent } from '../../types/ai';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { AiCallOperationsPanel } from './AiCallOperationsPanel';
import { AiQueueHealthPanel } from './AiQueueHealthPanel';
import './aiWorkbench.css';
import './ai-ios.css';

const PAGE_SIZE = 25;

interface MonitorFilters {
  status: string;
  from: string;
  to: string;
  providerKey: string;
  modelKey: string;
  routeKey: string;
  promptKey: string;
  sourceType: string;
  sourceId: string;
  tenantId: string;
}

const EMPTY_FILTERS: MonitorFilters = {
  status: '',
  from: '',
  to: '',
  providerKey: '',
  modelKey: '',
  routeKey: '',
  promptKey: '',
  sourceType: '',
  sourceId: '',
  tenantId: '',
};

const FILTER_FIELDS: Array<{
  key: keyof MonitorFilters;
  label: string;
}> = [
  { key: 'status', label: '状态' },
  { key: 'providerKey', label: 'Provider' },
  { key: 'modelKey', label: 'Model' },
  { key: 'routeKey', label: 'Route' },
  { key: 'promptKey', label: 'Prompt' },
  { key: 'sourceType', label: '来源类型' },
  { key: 'sourceId', label: '来源 ID' },
  { key: 'tenantId', label: '租户 ID' },
  { key: 'from', label: '开始日期' },
  { key: 'to', label: '结束日期' },
];

const ERROR_CLASSIFICATION_LABELS: Record<string, string> = {
  none: '无错误',
  policy_rejected: '配额或策略拒绝',
  timeout: '供应商超时',
  provider_auth: '供应商认证失败',
  rate_limit: '供应商限流',
  provider_unavailable: '供应商不可用',
  invalid_response: '响应格式异常',
  provider_configuration: '供应商配置异常',
  provider_error: '供应商调用失败',
};

const value = (input: unknown) =>
  input === undefined || input === null || input === ''
    ? '—'
    : String(input);

const finiteNumber = (input: unknown) => {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : undefined;
  }
  if (typeof input === 'string' && input.trim() !== '') {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const formatNumber = (input: unknown, maximumFractionDigits = 2) => {
  const number = finiteNumber(input);
  return number === undefined
    ? '—'
    : new Intl.NumberFormat('zh-CN', { maximumFractionDigits }).format(number);
};

const formatDate = (input: unknown) => {
  if (typeof input !== 'string' || !input.trim()) return '—';
  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) return input;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(parsed);
};

const isFailedStatus = (status?: string) =>
  ['failed', 'error', 'timeout', 'rejected'].includes(
    String(status ?? '').toLowerCase(),
  );

function buildQueryFilters(filters: MonitorFilters, canFilterTenant: boolean) {
  const result: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(filters)) {
    if (key === 'tenantId' && !canFilterTenant) continue;
    const normalized = rawValue.trim();
    if (normalized) result[key] = normalized;
  }
  return result;
}

function usageState(item: AiCall, ledgers: Array<Record<string, unknown>>) {
  const status = String(item.usageStatus ?? '').toLowerCase();
  if (
    item.usageReconciled === false ||
    ['mismatch', 'anomaly', 'failed'].includes(status)
  ) {
    return { label: '异常', className: 'is-danger' };
  }
  if (
    item.usageReconciled === true ||
    status === 'reconciled' ||
    ledgers.length > 0
  ) {
    return { label: '已对账', className: 'is-success' };
  }
  return { label: '待确认', className: 'is-pending' };
}

function fallbackTimeline(item: AiCall): AiCallDiagnosticEvent[] {
  const events: AiCallDiagnosticEvent[] = [
    {
      at: item.createdAt ?? null,
      type: 'created',
      label: '调用记录',
      status: item.status ?? null,
      detail: isFailedStatus(item.status)
        ? '调用未成功完成'
        : '调用已记录',
    },
  ];
  if (item.errorMessage || item.error) {
    events.push({
      at: item.createdAt ?? null,
      type: 'error',
      label: '脱敏错误',
      status: item.status ?? null,
      detail: String(item.errorMessage ?? item.error),
    });
  }
  return events;
}

function CallDetailDrawer({
  call,
  onClose,
  onChanged,
}: {
  call: AiCall;
  onClose(): void;
  onChanged(): void;
}) {
  const auth = useAuth();
  const detail = useQuery({
    queryKey: ['ai-call', auth.activeContext, call.id],
    queryFn: () => getAiCall(call.id, auth.activeContext),
  });
  const item = detail.data ?? call;
  const ledgers = item.usageLedger ?? [];
  const reconciliation = usageState(item, ledgers);
  const timeline =
    Array.isArray(item.diagnosticTimeline) &&
    item.diagnosticTimeline.length > 0
      ? item.diagnosticTimeline
      : fallbackTimeline(item);
  const classification = String(item.errorClassification ?? '').trim();

  return (
    <DrawerFrame
      title="AI 调用详情"
      subtitle={item.id}
      panelClassName="drawer-panel ai-monitor-drawer"
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="AI 调用详情"
      closeAriaLabel="关闭详情"
      closeAutoFocus
    >
      <div className="ai-drawer-content">
        {detail.error ? <ErrorBanner error={detail.error} /> : null}
        {isFailedStatus(item.status) ? (
          <div className="ai-alert">
            调用失败：{value(item.errorMessage ?? item.error)}
          </div>
        ) : null}
        {reconciliation.className === 'is-danger' ? (
          <div className="ai-alert">Usage 对账异常，请核对调用成本与入账记录。</div>
        ) : null}

        <section>
          <h3>调用信息</h3>
          <div className="ai-kv">
            <span>状态</span>
            <strong>{value(item.status)}</strong>
            <span>错误分类</span>
            <strong>
              {classification
                ? (ERROR_CLASSIFICATION_LABELS[classification] ?? classification)
                : '—'}
            </strong>
            <span>Provider / Model</span>
            <strong>
              {value(item.providerName ?? item.providerKey ?? item.provider)} ·{' '}
              {value(item.modelName ?? item.modelKey ?? item.model)}
            </strong>
            <span>Route / Prompt</span>
            <strong>
              {value(item.routeKey)} ·{' '}
              {item.promptKey
                ? `${item.promptKey} v${item.promptVersion ?? '—'}`
                : '—'}
            </strong>
            <span>来源</span>
            <strong>
              {item.sourceType
                ? `${item.sourceType}${item.sourceId ? ` / ${item.sourceId}` : ''}`
                : '—'}
            </strong>
            {item.tenantId ? (
              <>
                <span>租户 ID</span>
                <strong>{item.tenantId}</strong>
              </>
            ) : null}
            <span>创建时间</span>
            <strong>{formatDate(item.createdAt)}</strong>
          </div>
        </section>

        <section>
          <h3>用量与成本</h3>
          <div className="ai-kv">
            <span>Input Tokens</span>
            <strong>{formatNumber(item.inputTokens ?? item.requestTokens)}</strong>
            <span>Output Tokens</span>
            <strong>
              {formatNumber(item.outputTokens ?? item.responseTokens)}
            </strong>
            <span>Total Tokens</span>
            <strong>{formatNumber(item.totalTokens)}</strong>
            <span>耗时</span>
            <strong>
              {finiteNumber(item.durationMs ?? item.latencyMs) === undefined
                ? '—'
                : `${formatNumber(item.durationMs ?? item.latencyMs)} ms`}
            </strong>
            <span>成本</span>
            <strong>
              {formatNumber(item.costAmount ?? item.cost ?? item.totalCostAmount, 6)}
            </strong>
            <span>Usage 对账</span>
            <strong className={`ai-usage-state ${reconciliation.className}`}>
              {reconciliation.label}
            </strong>
          </div>
        </section>

        <section>
          <h3>诊断时间线</h3>
          <ol className="ai-timeline">
            {timeline.map((event, index) => (
              <li key={`${event.type}-${event.at ?? index}-${index}`}>
                <div className="ai-timeline-marker" aria-hidden="true" />
                <div>
                  <div className="ai-timeline-head">
                    <strong>{event.label}</strong>
                    <span className="ai-badge">{value(event.status)}</span>
                  </div>
                  <p>{formatDate(event.at)}</p>
                  {event.detail ? <small>{event.detail}</small> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {item.errorMessage || item.error ? (
          <section>
            <h3>脱敏错误</h3>
            <pre className="ai-code">
              {String(item.errorMessage ?? item.error)}
            </pre>
          </section>
        ) : null}

        {ledgers.length ? (
          <section>
            <h3>Usage 对账记录</h3>
            <p className="ai-inline-hint">
              已关联 {ledgers.length} 条 Usage 入账记录。
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>功能 / 指标</th>
                    <th>数量</th>
                    <th>成本</th>
                    <th>扣点</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgers.map((ledger, index) => (
                    <tr key={String(ledger.id ?? index)}>
                      <td>{formatDate(ledger.occurredAt)}</td>
                      <td>
                        {value(ledger.featureKey)} / {value(ledger.metric)}
                      </td>
                      <td>{formatNumber(ledger.quantity)}</td>
                      <td>{formatNumber(ledger.costAmount, 6)}</td>
                      <td>{formatNumber(ledger.chargeAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section>
            <h3>Usage 对账记录</h3>
            <p className="ai-inline-hint">
              当前调用尚未关联 Usage 入账记录。
            </p>
          </section>
        )}

        <AiCallOperationsPanel call={item} onChanged={onChanged} />
      </div>
    </DrawerFrame>
  );
}

export function AiMonitorPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const isPlatformUser =
    permissions.isPlatformSuperAdmin ||
    auth.roles.some(
      (role) =>
        role.dataScope === 'platform' || role.roleKey.startsWith('platform_'),
    );
  const canFilterTenant =
    permissions.isPlatformSuperAdmin ||
    (isPlatformUser && !auth.activeContext?.tenantId);
  const [filters, setFilters] = useState<MonitorFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AiCall>();

  const queryFilters = useMemo(
    () => buildQueryFilters(filters, canFilterTenant),
    [canFilterTenant, filters],
  );
  const activeFilters = useMemo(
    () =>
      FILTER_FIELDS.filter(
        ({ key }) =>
          (key !== 'tenantId' || canFilterTenant) &&
          Boolean(filters[key].trim()),
      ),
    [canFilterTenant, filters],
  );
  const summary = useQuery({
    queryKey: ['ai-call-summary', auth.activeContext, queryFilters],
    queryFn: () =>
      getAiMonitorSummary(auth.activeContext, queryFilters),
  });
  const calls = useQuery({
    queryKey: ['ai-calls', auth.activeContext, queryFilters, page],
    queryFn: () =>
      listAiCalls(auth.activeContext, {
        ...queryFilters,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      }),
  });
  const rows = calls.data?.items ?? [];
  const invalidDateRange = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );

  const setFilter = (key: keyof MonitorFilters, nextValue: string) => {
    setFilters((current) => ({ ...current, [key]: nextValue }));
    setPage(1);
  };
  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const rawSuccessRate =
    summary.data?.successRate ?? summary.data?.metrics?.successRate;
  const successRate = finiteNumber(rawSuccessRate);
  const kpis = [
    { label: '总调用', value: formatNumber(summary.data?.metrics?.total, 0) },
    {
      label: '成功率',
      value: successRate === undefined ? '—' : `${successRate.toFixed(1)}%`,
    },
    {
      label: '失败调用',
      value: formatNumber(summary.data?.failures ?? summary.data?.metrics?.failed, 0),
    },
    {
      label: 'P95 耗时',
      value:
        finiteNumber(summary.data?.p95DurationMs ?? summary.data?.metrics?.p95DurationMs) ===
        undefined
          ? '—'
          : `${formatNumber(summary.data?.p95DurationMs ?? summary.data?.metrics?.p95DurationMs)} ms`,
    },
    {
      label: '成本',
      value: formatNumber(summary.data?.cost ?? summary.data?.metrics?.totalCostAmount, 6),
    },
    {
      label: '对账异常',
      value: formatNumber(
        summary.data?.reconciliationAnomalies ??
          summary.data?.reconciliation?.statusMismatchCount,
        0,
      ),
    },
  ];

  return (
    <Page
      title="AI 任务监控"
      description="按 Provider、模型、路由、Prompt、来源和租户定位调用，并核对耗时、成本与 Usage 入账。"
    >
      <AiQueueHealthPanel />
      {summary.error ? (
        <div className="panel ai-monitor-error">
          <ErrorBanner error={summary.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void summary.refetch()}
          >
            重试摘要
          </button>
        </div>
      ) : null}
      <section className="ai-kpi-grid">
        {kpis.map((item) => (
          <div className="panel ai-kpi" key={item.label}>
            <span>{item.label}</span>
            <strong>{item.value}</strong>
          </div>
        ))}
      </section>

      <section className="panel ai-monitor-filter-panel">
        <div className="ai-monitor-filter-head">
          <div>
            <h2>调用筛选</h2>
            <p>
              摘要与调用列表共用同一组服务端筛选条件。
              {isPlatformUser && !canFilterTenant
                ? ' 当前上下文已限定到租户，切换至 App 级上下文后可跨租户筛选。'
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="ghost-button"
            disabled={activeFilters.length === 0}
            onClick={resetFilters}
          >
            重置筛选
          </button>
        </div>
        <div className="ai-monitor-filter-grid">
          <label>
            状态
            <select
              value={filters.status}
              onChange={(event) => setFilter('status', event.target.value)}
            >
              <option value="">全部状态</option>
              <option value="succeeded">成功</option>
              <option value="failed">失败</option>
              <option value="running">运行中</option>
              <option value="queued">排队中</option>
              <option value="rejected">已拒绝</option>
              <option value="timeout">超时</option>
              <option value="fallback">Fallback</option>
            </select>
          </label>
          <label>
            Provider Key
            <input
              value={filters.providerKey}
              placeholder="例如 openai"
              onChange={(event) =>
                setFilter('providerKey', event.target.value)
              }
            />
          </label>
          <label>
            Model Key
            <input
              value={filters.modelKey}
              placeholder="例如 gpt-4.1-mini"
              onChange={(event) => setFilter('modelKey', event.target.value)}
            />
          </label>
          <label>
            Route Key
            <input
              value={filters.routeKey}
              placeholder="例如 support-chat"
              onChange={(event) => setFilter('routeKey', event.target.value)}
            />
          </label>
          <label>
            Prompt Key
            <input
              value={filters.promptKey}
              placeholder="例如 support.answer"
              onChange={(event) => setFilter('promptKey', event.target.value)}
            />
          </label>
          <label>
            来源类型
            <input
              list="ai-monitor-source-types"
              value={filters.sourceType}
              placeholder="例如 workflow_test_run"
              onChange={(event) =>
                setFilter('sourceType', event.target.value)
              }
            />
            <datalist id="ai-monitor-source-types">
              <option value="workflow_test_run">
                Workflow 测试或异步运行
              </option>
            </datalist>
          </label>
          <label>
            来源 ID
            <input
              value={filters.sourceId}
              placeholder="Workflow 运行 ID 或业务来源 ID"
              onChange={(event) => setFilter('sourceId', event.target.value)}
            />
          </label>
          {canFilterTenant ? (
            <label>
              租户 ID
              <input
                value={filters.tenantId}
                placeholder="输入当前 App 下的租户 ID"
                onChange={(event) =>
                  setFilter('tenantId', event.target.value)
                }
              />
            </label>
          ) : null}
          <label>
            开始日期
            <input
              type="date"
              value={filters.from}
              onChange={(event) => setFilter('from', event.target.value)}
            />
          </label>
          <label>
            结束日期
            <input
              type="date"
              value={filters.to}
              onChange={(event) => setFilter('to', event.target.value)}
            />
          </label>
        </div>
        {activeFilters.length ? (
          <div className="ai-active-filters" aria-label="当前生效筛选">
            {activeFilters.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className="ai-filter-chip"
                title={`移除 ${label} 筛选`}
                onClick={() => setFilter(key, '')}
              >
                {label}: {filters[key]}
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        ) : null}
        {invalidDateRange ? (
          <p className="ai-inline-warning" role="alert">
            开始日期晚于结束日期，请调整日期范围后再查看结果。
          </p>
        ) : null}

        {calls.error ? (
          <div className="ai-monitor-error">
            <ErrorBanner error={calls.error} />
            <button
              type="button"
              className="ghost-button"
              onClick={() => void calls.refetch()}
            >
              重试列表
            </button>
          </div>
        ) : null}
        {calls.isLoading ? (
          <div className="empty-state">正在加载调用记录…</div>
        ) : rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>状态</th>
                  <th>Provider / Model</th>
                  <th>Route / Prompt</th>
                  <th>来源</th>
                  <th>Tokens</th>
                  <th>耗时</th>
                  <th>成本</th>
                  <th>Usage</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((call) => {
                  const reconciliation = usageState(call, call.usageLedger ?? []);
                  const failed = isFailedStatus(call.status);
                  const anomaly = reconciliation.className === 'is-danger';
                  return (
                    <tr
                      key={call.id}
                      className={failed || anomaly ? 'ai-row-alert' : ''}
                    >
                      <td>{formatDate(call.createdAt)}</td>
                      <td>
                        <span
                          className={`ai-badge ${failed ? 'danger' : ''}`}
                        >
                          {value(call.status)}
                        </span>
                        {failed && (call.errorMessage ?? call.error) ? (
                          <small className="ai-subline">
                            {String(call.errorMessage ?? call.error)}
                          </small>
                        ) : null}
                      </td>
                      <td>
                        {value(
                          call.providerName ?? call.providerKey ?? call.provider,
                        )}
                        <small className="ai-subline">
                          {value(call.modelName ?? call.modelKey ?? call.model)}
                        </small>
                      </td>
                      <td>
                        {value(call.routeKey)}
                        <small className="ai-subline">
                          {call.promptKey
                            ? `${call.promptKey} v${call.promptVersion ?? '—'}`
                            : '—'}
                        </small>
                      </td>
                      <td>
                        {value(call.sourceType)}
                        <small className="ai-subline">
                          {value(call.sourceId)}
                        </small>
                      </td>
                      <td>{formatNumber(call.totalTokens)}</td>
                      <td>
                        {finiteNumber(call.durationMs ?? call.latencyMs) ===
                        undefined
                          ? '—'
                          : `${formatNumber(call.durationMs ?? call.latencyMs)} ms`}
                      </td>
                      <td>
                        {formatNumber(
                          call.costAmount ?? call.cost ?? call.totalCostAmount,
                          6,
                        )}
                      </td>
                      <td>
                        <span
                          className={`ai-badge ai-usage-state ${reconciliation.className}`}
                        >
                          {reconciliation.label}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => setSelected(call)}
                        >
                          详情
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            当前筛选条件下没有 AI 调用记录。
          </div>
        )}
        <PaginationBar
          page={calls.data?.page ?? page}
          pageSize={calls.data?.pageSize ?? PAGE_SIZE}
          itemCount={rows.length}
          showCount
          disablePrev={page <= 1}
          disableNext={
            calls.data?.hasMore === false ||
            (calls.data?.total !== undefined &&
              page * PAGE_SIZE >= calls.data.total)
          }
          onPageChange={setPage}
        />
      </section>

      {selected ? (
        <CallDetailDrawer
          call={selected}
          onClose={() => setSelected(undefined)}
          onChanged={() => {
            void calls.refetch();
            void summary.refetch();
          }}
        />
      ) : null}
    </Page>
  );
}
