import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  Check,
  CircleDollarSign,
  Coins,
  Image,
  Info,
  ListFilter,
  PieChart,
  Plus,
  RefreshCw,
  Route,
  Save,
  ShieldCheck,
  Sparkles,
  Video,
  Volume2,
  Workflow,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { ApiError } from '../../api';
import {
  createAiCostRule,
  disableAiCostRule,
  getAiCostCatalog,
  getProviderCostSummary,
  listAiCostRules,
  listProviderCostDetails,
  reviewAiCostRule,
} from '../../api/modules/finops';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import {
  AiCostModality,
  AiCostRule,
  AiCostRuleStatus,
  CreateAiCostRuleInput,
  FinOpsBreakdown,
  FinOpsMetric,
  FinOpsRoutePromptBreakdown,
  FinOpsWorkflowAttribution,
  FinOpsWorkflowBreakdown,
  ProviderCostDetail,
  ProviderCostQuery,
} from '../../types/finops';
import './provider-costs.css';
import './finance-ios.css';

type FinOpsTab = 'overview' | 'rules' | 'details';
type DistributionDisplayRow = {
  key: string;
  label: string;
  totalCost: number;
  sharePercent: number;
};

const UNSPECIFIED_CURRENCY = 'UNSPECIFIED';

const modalityOptions: Array<{ value: AiCostModality; label: string }> = [
  { value: 'text', label: '文本' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'embedding', label: '向量' },
  { value: 'multimodal', label: '多模态' },
];

const statusLabels: Record<AiCostRuleStatus, string> = {
  draft: '待复核',
  active: '生效中',
  retired: '已停用',
  rejected: '已驳回',
};

const modalityLabels: Record<AiCostModality, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  audio: '音频',
  embedding: '向量',
  multimodal: '多模态',
};

function periodForDays(days: number) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  from.setHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

function currencyIsUnspecified(currency?: string) {
  return !currency || currency === UNSPECIFIED_CURRENCY;
}

function currencyUnit(currency?: string) {
  return currencyIsUnspecified(currency)
    ? '原始成本单位（未标注币种）'
    : currency ?? UNSPECIFIED_CURRENCY;
}

function modalityLabel(modality?: string) {
  if (!modality) return '文本';
  return modalityLabels[modality as AiCostModality] ?? modality;
}

function money(value: number, currency = UNSPECIFIED_CURRENCY) {
  if (currencyIsUnspecified(currency)) {
    return new Intl.NumberFormat('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(value);
  }
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 4,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(4)}`;
  }
}

function percent(value: number) {
  if (!Number.isFinite(value)) return '0%';
  if (value > 0 && value < 0.01) return '<0.01%';
  return `${new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: 2,
  }).format(value)}%`;
}

function shareOf(
  row: { totalCost: number; sharePercent?: number },
  totalCost: number,
) {
  if (typeof row.sharePercent === 'number' && Number.isFinite(row.sharePercent)) {
    return row.sharePercent;
  }
  return totalCost > 0 ? (row.totalCost / totalCost) * 100 : 0;
}

function failedCostRate(row: FinOpsMetric) {
  return row.totalCost > 0 ? (row.failedSunkCost / row.totalCost) * 100 : 0;
}

function count(value: number) {
  return new Intl.NumberFormat('zh-CN').format(value);
}

function dateTime(value: string | null) {
  if (!value) return '长期有效';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

function localDateTime(value = new Date()) {
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 16);
}

function modalityIcon(modality: AiCostModality) {
  if (modality === 'image') return Image;
  if (modality === 'video') return Video;
  if (modality === 'audio') return Volume2;
  if (modality === 'text') return Sparkles;
  return Coins;
}

function KpiCard({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: 'danger' | 'positive';
}) {
  return (
    <article className={`finops-kpi ${tone ? `finops-kpi-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

function BreakdownTable({
  rows,
  currency,
  totalCost,
  empty,
}: {
  rows: FinOpsBreakdown[];
  currency: string;
  totalCost: number;
  empty: string;
}) {
  return rows.length ? (
    <div className="table-wrap finops-table-scroll">
      <table>
        <thead>
          <tr>
            <th>维度</th>
            <th>调用</th>
            <th>失败</th>
            <th>Token</th>
            <th>成本</th>
            <th>占比</th>
            <th>失败沉没成本</th>
            <th>平均单次</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const share = shareOf(row, totalCost);
            const modalityIsPrimary =
              Boolean(row.modality) && row.key === row.modality;
            const primaryLabel = modalityIsPrimary
              ? modalityLabel(row.modality)
              : row.label;
            return (
              <tr key={row.key}>
                <td>
                  {primaryLabel}
                  {row.modality && !modalityIsPrimary ? (
                    <small className="finops-subline">
                      {modalityLabel(row.modality)}
                    </small>
                  ) : null}
                </td>
                <td>{count(row.callCount)}</td>
                <td>{count(row.failedCount)}</td>
                <td>{count(row.totalTokens)}</td>
                <td>{money(row.totalCost, currency)}</td>
                <td>
                  <ShareCell share={share} />
                </td>
                <td
                  className={
                    row.failedSunkCost > 0 ? 'finops-danger-text' : ''
                  }
                >
                  {money(row.failedSunkCost, currency)}
                  {row.failedSunkCost > 0 ? (
                    <small className="finops-subline">
                      占本行 {percent(failedCostRate(row))}
                    </small>
                  ) : null}
                </td>
                <td>{money(row.averageCallCost, currency)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : (
    <div className="empty-state">{empty}</div>
  );
}

function ShareCell({ share }: { share: number }) {
  const bounded = Math.max(0, Math.min(100, share));
  return (
    <div className="finops-share-cell">
      <span>{percent(share)}</span>
      <span className="finops-share-track" aria-hidden="true">
        <i style={{ width: `${bounded}%` }} />
      </span>
    </div>
  );
}

function CurrencyNotice({ note }: { note?: string }) {
  return (
    <div className="finops-currency-notice" role="note" title={note}>
      <Info size={17} />
      <div>
        <strong>成本币种未标注</strong>
        <span>
          调用日志未保存币种快照，金额按账单原始数值显示，不做 USD 硬编码或汇率换算；成本规则中的币种仅用于规则治理。
        </span>
      </div>
    </div>
  );
}

function TrendChart({
  points,
  currency,
}: {
  points: Array<{ date: string; totalCost: number; failedSunkCost: number }>;
  currency: string;
}) {
  const max = Math.max(
    ...points.map((point) => Math.max(point.totalCost, point.failedSunkCost)),
    0,
  );
  return points.length ? (
    <div className="finops-trend" role="img" aria-label="每日 AI 成本趋势">
      <div className="finops-trend-bars">
        {points.map((point) => {
          const totalHeight = max
            ? Math.max(2, (point.totalCost / max) * 100)
            : 2;
          const failedHeight = max
            ? Math.max(0, (point.failedSunkCost / max) * 100)
            : 0;
          return (
            <div
              className="finops-trend-column"
              key={point.date}
              title={`${point.date}：${money(point.totalCost, currency)}，失败 ${money(point.failedSunkCost, currency)}`}
            >
              <span
                className="finops-trend-total"
                style={{ height: `${totalHeight}%` }}
              >
                <i
                  className="finops-trend-failed"
                  style={{
                    height: `${point.totalCost ? (failedHeight / totalHeight) * 100 : 0}%`,
                  }}
                />
              </span>
              <small>{point.date.slice(5)}</small>
            </div>
          );
        })}
      </div>
      <div className="finops-chart-legend">
        <span><i />总成本</span>
        <span><i className="failed" />失败沉没成本</span>
      </div>
    </div>
  ) : (
    <div className="empty-state">当前周期没有成本趋势数据。</div>
  );
}

function DistributionCard({
  title,
  rows,
  totalCost,
  currency,
  empty,
}: {
  title: string;
  rows: FinOpsBreakdown[];
  totalCost: number;
  currency: string;
  empty: string;
}) {
  const topRows = rows.slice(0, 5);
  const remaining = rows.slice(5);
  const remainingCost = remaining.reduce(
    (sum, row) => sum + row.totalCost,
    0,
  );
  const displayRows: DistributionDisplayRow[] = topRows.map((row) => ({
    key: row.key,
    label: row.label,
    totalCost: row.totalCost,
    sharePercent: shareOf(row, totalCost),
  }));
  if (remaining.length) {
    displayRows.push({
      key: '__other__',
      label: `其他 ${remaining.length} 项`,
      totalCost: remainingCost,
      sharePercent: totalCost > 0 ? (remainingCost / totalCost) * 100 : 0,
    });
  }

  return (
    <article className="finops-distribution-card">
      <div className="finops-distribution-head">
        <h3>{title}</h3>
        <span>{rows.length} 项</span>
      </div>
      {rows.length ? (
        <>
          <div
            className="finops-stack-bar"
            role="img"
            aria-label={`${title}成本占比`}
          >
            {displayRows.map((row, index) => (
              <span
                key={row.key}
                className={`finops-stack-segment finops-tone-${index % 6}`}
                style={{
                  width: `${Math.max(0, Math.min(100, row.sharePercent))}%`,
                }}
                title={`${row.label}：${percent(row.sharePercent)}`}
              />
            ))}
          </div>
          <div className="finops-distribution-list">
            {displayRows.map((row, index) => (
              <div className="finops-distribution-row" key={row.key}>
                <span className="finops-distribution-label">
                  <i className={`finops-tone-${index % 6}`} />
                  {row.label}
                </span>
                <strong>{percent(row.sharePercent)}</strong>
                <small>{money(row.totalCost, currency)}</small>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="finops-mini-empty">{empty}</div>
      )}
    </article>
  );
}

function WorkflowRanking({
  rows,
  attribution,
  totalCost,
  currency,
}: {
  rows: FinOpsWorkflowBreakdown[];
  attribution?: FinOpsWorkflowAttribution;
  totalCost: number;
  currency: string;
}) {
  const attributedShare =
    attribution?.attributedCostSharePercent ??
    rows
      .filter((row) => row.attribution === 'workflow')
      .reduce((sum, row) => sum + shareOf(row, totalCost), 0);

  return (
    <section className="panel finops-ranking-panel">
      <div className="finops-section-head">
        <div>
          <h2>工作流成本排行</h2>
          <p>
            通过 sourceType=workflow_test_run 与 sourceId=WorkflowTestRun.id
            关联工作流；未关联运行记录的调用单列为未归因。
          </p>
        </div>
        <span className="finops-coverage-chip">
          <Workflow size={14} />
          工作流归因 {percent(attributedShare)}
        </span>
      </div>
      {rows.length ? (
        <div className="table-wrap finops-table-scroll">
          <table>
            <thead>
              <tr>
                <th>工作流</th>
                <th>运行</th>
                <th>调用</th>
                <th>Token</th>
                <th>成本</th>
                <th>占比</th>
                <th>失败沉没成本</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const unattributed = row.attribution === 'unattributed';
                return (
                  <tr
                    key={row.key}
                    className={unattributed ? 'finops-unattributed-row' : ''}
                  >
                    <td>
                      {unattributed
                        ? '未归因调用'
                        : row.workflowName ??
                          row.workflowKey ??
                          row.workflowId ??
                          '未命名工作流'}
                      <small className="finops-subline">
                        {unattributed
                          ? '非工作流或缺少运行记录'
                          : row.workflowKey ?? `ID ${row.workflowId}`}
                      </small>
                    </td>
                    <td>{unattributed ? '—' : count(row.runCount)}</td>
                    <td>{count(row.callCount)}</td>
                    <td>{count(row.totalTokens)}</td>
                    <td>{money(row.totalCost, currency)}</td>
                    <td>
                      <ShareCell share={shareOf(row, totalCost)} />
                    </td>
                    <td
                      className={
                        row.failedSunkCost > 0 ? 'finops-danger-text' : ''
                      }
                    >
                      {money(row.failedSunkCost, currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">当前周期没有工作流调用成本。</div>
      )}
    </section>
  );
}

function RoutePromptRanking({
  rows,
  totalCost,
  currency,
}: {
  rows: FinOpsRoutePromptBreakdown[];
  totalCost: number;
  currency: string;
}) {
  return (
    <section className="panel finops-ranking-panel">
      <div className="finops-section-head">
        <div>
          <h2>Prompt / 路由入口排行</h2>
          <p>
            Prompt 场景未写入 scenarioId，因此按 routeKey / promptKey
            聚合为入口维度，不推断具体场景名称。
          </p>
        </div>
        <span className="finops-coverage-chip finops-coverage-muted">
          <Route size={14} />
          {rows.length} 个入口
        </span>
      </div>
      {rows.length ? (
        <div className="table-wrap finops-table-scroll">
          <table>
            <thead>
              <tr>
                <th>路由 / Prompt</th>
                <th>调用</th>
                <th>Token</th>
                <th>成本</th>
                <th>占比</th>
                <th>失败沉没成本</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.attribution === 'unattributed' ? (
                      <>
                        未标记入口
                        <small className="finops-subline">
                          调用日志没有 routeKey / promptKey
                        </small>
                      </>
                    ) : (
                      <>
                        {row.routeKey ?? row.promptKey ?? '未命名入口'}
                        {row.routeKey && row.promptKey ? (
                          <small className="finops-subline">
                            Prompt: {row.promptKey}
                          </small>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td>{count(row.callCount)}</td>
                  <td>{count(row.totalTokens)}</td>
                  <td>{money(row.totalCost, currency)}</td>
                  <td>
                    <ShareCell share={shareOf(row, totalCost)} />
                  </td>
                  <td
                    className={
                      row.failedSunkCost > 0 ? 'finops-danger-text' : ''
                    }
                  >
                    {money(row.failedSunkCost, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          当前周期没有 Prompt 或路由入口调用记录。
        </div>
      )}
    </section>
  );
}

function RuleStatus({ status }: { status: AiCostRuleStatus }) {
  return (
    <span className={`finops-status finops-status-${status}`}>
      {statusLabels[status]}
    </span>
  );
}

function RulesPanel({
  rules,
  loading,
  error,
  page,
  total,
  status,
  onStatus,
  onPage,
  onChanged,
}: {
  rules: AiCostRule[];
  loading: boolean;
  error: unknown;
  page: number;
  total: number;
  status: AiCostRuleStatus | '';
  onStatus: (value: AiCostRuleStatus | '') => void;
  onPage: (value: number) => void;
  onChanged: () => void;
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canUpdate = permissions.can('billing.provider_cost.update');
  const canReview = permissions.can('billing.provider_cost.review');
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [form, setForm] = useState({
    providerKey: '',
    modelKey: '',
    modality: 'text' as AiCostModality,
    currency: '',
    inputTokenPricePerMillion: '',
    outputTokenPricePerMillion: '',
    unitPrice: '',
    effectiveFrom: localDateTime(),
    effectiveTo: '',
    notes: '',
  });
  const catalog = useQuery({
    queryKey: ['finops', 'catalog', activeContext],
    queryFn: ({ signal }) => getAiCostCatalog(activeContext, signal),
    staleTime: 60_000,
  });
  const create = useMutation({
    mutationFn: (input: CreateAiCostRuleInput) =>
      createAiCostRule(input, activeContext),
    onSuccess: () => {
      setShowForm(false);
      setFormError(undefined);
      setForm((current) => ({
        ...current,
        inputTokenPricePerMillion: '',
        outputTokenPricePerMillion: '',
        unitPrice: '',
        notes: '',
      }));
      onChanged();
    },
    onError: (mutationError) => {
      setFormError(
        mutationError instanceof Error
          ? mutationError.message
          : '成本规则创建失败',
      );
    },
  });
  const review = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string;
      decision: 'approve' | 'reject';
    }) =>
      reviewAiCostRule(
        id,
        decision,
        decision === 'approve'
          ? 'Approved from FinOps console'
          : 'Rejected from FinOps console',
        activeContext,
      ),
    onSuccess: onChanged,
  });
  const disable = useMutation({
    mutationFn: (id: string) =>
      disableAiCostRule(id, 'Disabled from FinOps console', activeContext),
    onSuccess: onChanged,
  });
  const provider =
    catalog.data?.providers.find(
      (item) => item.providerKey === form.providerKey,
    );
  const models = catalog.data?.models.filter(
    (item) => !provider || item.providerId === provider.id,
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(undefined);
    if (!form.providerKey.trim() || !form.modelKey.trim()) {
      setFormError('请填写供应商和模型 Key');
      return;
    }
    const normalizedCurrency = form.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
      setFormError('请填写 3 位 ISO 币种代码，如 CNY 或 USD');
      return;
    }
    const input: CreateAiCostRuleInput = {
      providerKey: form.providerKey.trim(),
      modelKey: form.modelKey.trim(),
      modality: form.modality,
      currency: normalizedCurrency,
      effectiveFrom: new Date(form.effectiveFrom).toISOString(),
      ...(form.effectiveTo
        ? { effectiveTo: new Date(form.effectiveTo).toISOString() }
        : {}),
      ...(form.inputTokenPricePerMillion !== ''
        ? {
            inputTokenPricePerMillion: Number(
              form.inputTokenPricePerMillion,
            ),
          }
        : {}),
      ...(form.outputTokenPricePerMillion !== ''
        ? {
            outputTokenPricePerMillion: Number(
              form.outputTokenPricePerMillion,
            ),
          }
        : {}),
      ...(form.unitPrice !== ''
        ? { unitPrice: Number(form.unitPrice) }
        : {}),
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };
    if (
      input.inputTokenPricePerMillion === undefined &&
      input.outputTokenPricePerMillion === undefined &&
      input.unitPrice === undefined
    ) {
      setFormError('至少填写一个 Token 单价或按次单价');
      return;
    }
    create.mutate(input);
  }

  return (
    <section className="panel finops-rules-panel">
      <div className="finops-section-head">
        <div>
          <h2>版本化成本规则</h2>
          <p>
            新规则先进入待复核状态。审批时只调整上一版本的生效结束边界，不改写历史单价；规则币种独立保存，不推断账单币种。
          </p>
        </div>
        {canUpdate ? (
          <button
            type="button"
            className="primary-button"
            onClick={() => setShowForm((value) => !value)}
          >
            <Plus size={15} />
            新建规则
          </button>
        ) : null}
      </div>
      {showForm && canUpdate ? (
        <form className="finops-rule-form" onSubmit={submit}>
          <label>
            <span>供应商 Key</span>
            <input
              list="finops-provider-options"
              value={form.providerKey}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  providerKey: event.target.value,
                  modelKey: '',
                }))
              }
              placeholder="openai"
              required
            />
            <datalist id="finops-provider-options">
              {catalog.data?.providers.map((item) => (
                <option key={item.id} value={item.providerKey}>
                  {item.name}
                </option>
              ))}
            </datalist>
          </label>
          <label>
            <span>模型 Key</span>
            <input
              list="finops-model-options"
              value={form.modelKey}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  modelKey: event.target.value,
                }))
              }
              placeholder="gpt-5 或 *"
              required
            />
            <datalist id="finops-model-options">
              {models?.map((item) => (
                <option key={item.id} value={item.modelKey}>
                  {item.name}
                </option>
              ))}
            </datalist>
          </label>
          <label>
            <span>模态</span>
            <select
              value={form.modality}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  modality: event.target.value as AiCostModality,
                }))
              }
            >
              {modalityOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>规则币种</span>
            <input
              value={form.currency}
              maxLength={3}
              placeholder="如 CNY / USD"
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  currency: event.target.value.toUpperCase(),
                }))
              }
              required
            />
          </label>
          <label>
            <span>输入 / 百万 Token</span>
            <input
              type="number"
              min="0"
              step="0.00000001"
              value={form.inputTokenPricePerMillion}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  inputTokenPricePerMillion: event.target.value,
                }))
              }
            />
          </label>
          <label>
            <span>输出 / 百万 Token</span>
            <input
              type="number"
              min="0"
              step="0.00000001"
              value={form.outputTokenPricePerMillion}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  outputTokenPricePerMillion: event.target.value,
                }))
              }
            />
          </label>
          <label>
            <span>按次单价</span>
            <input
              type="number"
              min="0"
              step="0.00000001"
              value={form.unitPrice}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  unitPrice: event.target.value,
                }))
              }
            />
          </label>
          <label>
            <span>生效时间</span>
            <input
              type="datetime-local"
              value={form.effectiveFrom}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  effectiveFrom: event.target.value,
                }))
              }
              required
            />
          </label>
          <label>
            <span>结束时间（可选）</span>
            <input
              type="datetime-local"
              value={form.effectiveTo}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  effectiveTo: event.target.value,
                }))
              }
            />
          </label>
          <label className="finops-rule-notes">
            <span>复核说明</span>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  notes: event.target.value,
                }))
              }
              placeholder="说明价格来源、合同或变更原因"
            />
          </label>
          {formError ? <div className="error-banner">{formError}</div> : null}
          <div className="finops-form-actions">
            <button type="button" className="ghost-button" onClick={() => setShowForm(false)}>
              取消
            </button>
            <button type="submit" className="primary-button" disabled={create.isPending}>
              <Save size={15} />
              {create.isPending ? '创建中…' : '创建草稿'}
            </button>
          </div>
        </form>
      ) : null}
      <div className="finops-table-tools">
        <label>
          <ListFilter size={15} />
          <select
            value={status}
            onChange={(event) =>
              onStatus(event.target.value as AiCostRuleStatus | '')
            }
          >
            <option value="">全部状态</option>
            {Object.entries(statusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <button type="button" className="ghost-button" onClick={onChanged}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      {error ? <ErrorBanner error={error} /> : null}
      {review.error ? <ErrorBanner error={review.error} /> : null}
      {disable.error ? <ErrorBanner error={disable.error} /> : null}
      {loading ? <div className="empty-state">正在加载成本规则…</div> : null}
      {!loading && !rules.length ? (
        <div className="empty-state">当前筛选条件下没有成本规则。</div>
      ) : null}
      {rules.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>版本</th>
                <th>供应商 / 模型</th>
                <th>价格</th>
                <th>有效期</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td>v{rule.version}<small className="finops-subline">{rule.modality}</small></td>
                  <td>{rule.providerKey}<small className="finops-subline">{rule.modelKey}</small></td>
                  <td>
                    {rule.inputTokenPricePerMillion !== null
                      ? `输入 ${rule.currency} ${rule.inputTokenPricePerMillion}/M`
                      : null}
                    {rule.outputTokenPricePerMillion !== null ? (
                      <small className="finops-subline">
                        输出 {rule.currency} {rule.outputTokenPricePerMillion}/M
                      </small>
                    ) : null}
                    {rule.unitPrice !== null ? (
                      <small className="finops-subline">
                        按次 {rule.currency} {rule.unitPrice}
                      </small>
                    ) : null}
                  </td>
                  <td>
                    {dateTime(rule.effectiveFrom)}
                    <small className="finops-subline">
                      至 {dateTime(rule.effectiveTo)}
                    </small>
                  </td>
                  <td><RuleStatus status={rule.status} /></td>
                  <td>
                    {rule.status === 'draft' && canReview ? (
                      <div className="finops-row-actions">
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => review.mutate({ id: rule.id, decision: 'approve' })}
                          disabled={review.isPending}
                        >
                          <Check size={14} />
                          通过
                        </button>
                        <button
                          type="button"
                          className="danger-button"
                          onClick={() => review.mutate({ id: rule.id, decision: 'reject' })}
                          disabled={review.isPending}
                        >
                          驳回
                        </button>
                      </div>
                    ) : rule.status === 'active' && canUpdate ? (
                      <button
                        type="button"
                        className="danger-button"
                        onClick={() => {
                          if (window.confirm('停用后该规则将从当前时间起失效，历史成本不变。')) {
                            disable.mutate(rule.id);
                          }
                        }}
                        disabled={disable.isPending}
                      >
                        <Ban size={14} />
                        停用
                      </button>
                    ) : rule.status === 'draft' ? (
                      <span className="finops-muted">等待复核</span>
                    ) : rule.status === 'active' ? (
                      <span className="finops-muted">已生效</span>
                    ) : (
                      <span className="finops-muted">历史记录</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="pagination-bar">
        <span>共 {count(total)} 条</span>
        <div>
          <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            上一页
          </button>
          <span>第 {page} 页</span>
          <button type="button" disabled={page * 20 >= total} onClick={() => onPage(page + 1)}>
            下一页
          </button>
        </div>
      </div>
    </section>
  );
}

function DetailsTable({
  items,
  currency,
  disabled,
  loading,
  error,
  page,
  total,
  onPage,
}: {
  items: ProviderCostDetail[];
  currency: string;
  disabled?: boolean;
  loading: boolean;
  error: unknown;
  page: number;
  total: number;
  onPage: (value: number) => void;
}) {
  return (
    <section className="panel">
      <div className="finops-section-head">
        <div>
          <h2>调用成本明细</h2>
          <p>
            金额来自调用发生时写入的账单，不使用当前成本规则回算。
            {currencyIsUnspecified(currency)
              ? ' 调用日志未保存币种快照，金额按原始数值展示，不做汇率换算。'
              : ''}
          </p>
        </div>
      </div>
      {error ? <ErrorBanner error={error} /> : null}
      {loading ? <div className="empty-state">正在加载成本明细…</div> : null}
      {!loading && disabled ? (
        <div className="empty-state">
          AI 模块未启用，调用明细已安全返回空数据。
        </div>
      ) : null}
      {!loading && !disabled && !items.length ? (
        <div className="empty-state">当前筛选条件下没有调用记录。</div>
      ) : null}
      {items.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>状态</th>
                <th>供应商 / 模型</th>
                <th>路由 / Prompt</th>
                <th>Token</th>
                <th>
                  {currencyIsUnspecified(currency)
                    ? '成本（原始单位）'
                    : `成本（${currency}）`}
                </th>
                <th>耗时</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{dateTime(item.createdAt)}</td>
                  <td>
                    <span className={`finops-status ${item.status === 'succeeded' ? 'finops-status-active' : 'finops-status-rejected'}`}>
                      {item.status}
                    </span>
                  </td>
                  <td>
                    {item.providerKey ?? 'unknown'}
                    <small className="finops-subline">
                      {item.modelKey ?? 'unknown'} · {item.modality}
                    </small>
                  </td>
                  <td>
                    {item.routeKey ?? '—'}
                    <small className="finops-subline">{item.promptKey ?? '无 Prompt'}</small>
                  </td>
                  <td>{count(item.totalTokens)}</td>
                  <td>{money(item.costAmount, currency)}</td>
                  <td>{item.latencyMs === null ? '—' : `${item.latencyMs} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="pagination-bar">
        <span>共 {count(total)} 条</span>
        <div>
          <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            上一页
          </button>
          <span>第 {page} 页</span>
          <button type="button" disabled={page * 20 >= total} onClick={() => onPage(page + 1)}>
            下一页
          </button>
        </div>
      </div>
    </section>
  );
}

export function ProviderCostsPage({ title }: { title: string }) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canRead = permissions.can('billing.provider_cost.read');
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<FinOpsTab>('overview');
  const [days, setDays] = useState(30);
  const [modality, setModality] = useState<AiCostModality | ''>('');
  const [providerKey, setProviderKey] = useState('');
  const [modelKey, setModelKey] = useState('');
  const [detailPage, setDetailPage] = useState(1);
  const [rulePage, setRulePage] = useState(1);
  const [ruleStatus, setRuleStatus] = useState<AiCostRuleStatus | ''>('');
  const period = useMemo(() => periodForDays(days), [days]);
  const filters = useMemo<ProviderCostQuery>(
    () => ({
      ...period,
      providerKey: providerKey.trim() || undefined,
      modelKey: modelKey.trim() || undefined,
      modality: modality || undefined,
    }),
    [modelKey, modality, period, providerKey],
  );
  const summary = useQuery({
    queryKey: ['finops', 'summary', activeContext, filters],
    queryFn: ({ signal }) =>
      getProviderCostSummary(filters, activeContext, signal),
    enabled: canRead,
    staleTime: 60_000,
  });
  const details = useQuery({
    queryKey: ['finops', 'details', activeContext, filters, detailPage],
    queryFn: ({ signal }) =>
      listProviderCostDetails(
        { ...filters, page: detailPage, pageSize: 20 },
        activeContext,
        signal,
      ),
    enabled: canRead && (tab === 'details' || tab === 'overview'),
    staleTime: 30_000,
  });
  const rules = useQuery({
    queryKey: ['finops', 'rules', activeContext, rulePage, ruleStatus],
    queryFn: ({ signal }) =>
      listAiCostRules(
        {
          page: rulePage,
          pageSize: 20,
          status: ruleStatus,
        },
        activeContext,
        signal,
      ),
    enabled: canRead && tab === 'rules',
  });
  const forbidden =
    (summary.error instanceof ApiError && summary.error.status === 403) ||
    (rules.error instanceof ApiError && rules.error.status === 403);

  if (!canRead) {
    return (
      <AccessState
        title="无权查看 AI 成本中心"
        message="当前角色缺少 billing.provider_cost.read 权限。"
      />
    );
  }

  if (forbidden) {
    return (
      <AccessState
        title="无权查看 AI 成本中心"
        message="当前角色缺少 billing.provider_cost.read 权限。"
        error={summary.error ?? rules.error}
      />
    );
  }

  const data = summary.data;
  const currency =
    data?.currency ?? details.data?.currency ?? UNSPECIFIED_CURRENCY;
  const modalityRows = data?.byModality ?? [];
  const modalityDistributionRows = modalityRows.map((row) => ({
    ...row,
    label: modalityLabel(row.modality ?? row.key),
  }));
  const modalityCost = (key: AiCostModality) =>
    modalityRows.find((row) => row.modality === key)?.totalCost ?? 0;
  const textCost =
    modalityCost('text') +
    modalityCost('embedding') +
    modalityCost('multimodal');
  const totalCost = data?.metrics.totalCost ?? 0;
  const failedShare =
    totalCost > 0
      ? ((data?.metrics.failedSunkCost ?? 0) / totalCost) * 100
      : 0;
  const textShare = totalCost > 0 ? (textCost / totalCost) * 100 : 0;
  const workflowRows = data?.byWorkflow ?? [];
  const routePromptRows = data?.byRoutePrompt ?? [];

  return (
    <div className="finance-page finance-ios provider-costs-page">
      <Page
      title={title}
      description="按实际调用账单核对供应商成本、失败沉没成本与版本化单价"
      right={
        <div className="finops-period-switch" role="group" aria-label="成本统计周期">
          {[7, 30, 90].map((value) => (
            <button
              key={value}
              type="button"
              className={days === value ? 'active' : undefined}
              onClick={() => {
                setDays(value);
                setDetailPage(1);
              }}
            >
              近 {value} 天
            </button>
          ))}
        </div>
      }
    >
      <div className="finops-tabs" role="tablist" aria-label="FinOps 视图">
        <button
          type="button"
          className={tab === 'overview' ? 'active' : undefined}
          onClick={() => setTab('overview')}
        >
          <CircleDollarSign size={16} />
          成本总览
        </button>
        <button
          type="button"
          className={tab === 'rules' ? 'active' : undefined}
          onClick={() => setTab('rules')}
        >
          <ShieldCheck size={16} />
          成本规则
        </button>
        <button
          type="button"
          className={tab === 'details' ? 'active' : undefined}
          onClick={() => setTab('details')}
        >
          <ListFilter size={16} />
          调用明细
        </button>
      </div>
      <section className="panel finops-filter-panel">
        <label>
          <span>供应商</span>
          <input
            value={providerKey}
            onChange={(event) => {
              setProviderKey(event.target.value);
              setDetailPage(1);
            }}
            placeholder="全部供应商"
          />
        </label>
        <label>
          <span>模型</span>
          <input
            value={modelKey}
            onChange={(event) => {
              setModelKey(event.target.value);
              setDetailPage(1);
            }}
            placeholder="全部模型"
          />
        </label>
        <label>
          <span>模态</span>
          <select
            value={modality}
            onChange={(event) => {
              setModality(event.target.value as AiCostModality | '');
              setDetailPage(1);
            }}
          >
            <option value="">全部模态</option>
            {modalityOptions.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            setProviderKey('');
            setModelKey('');
            setModality('');
            setDetailPage(1);
            void queryClient.invalidateQueries({ queryKey: ['finops'] });
          }}
        >
          <RefreshCw size={15} />
          重置并刷新
        </button>
      </section>
      {summary.isError && tab !== 'rules' ? <ErrorBanner error={summary.error} /> : null}
      {summary.isPending && tab !== 'rules' ? (
        <div className="empty-state">正在聚合供应商成本…</div>
      ) : null}
      {data && tab === 'overview' ? (
        data.aiEnabled === false ? (
          <section className="panel finops-disabled-state">
            <Info size={22} />
            <div>
              <h2>AI 成本分析当前不可用</h2>
              <p>
                当前部署配置或 App / Tenant 模块设置已关闭 AI Center，系统已安全返回空数据。
              </p>
            </div>
          </section>
        ) : (
          <>
            {currencyIsUnspecified(currency) ? (
              <CurrencyNotice note={data.currencyNote} />
            ) : null}
            <section className="finops-kpi-grid">
              <KpiCard
                label="总成本"
                value={money(data.metrics.totalCost, currency)}
                note={`${count(data.metrics.callCount)} 次调用 · ${count(data.metrics.totalTokens)} Tokens`}
              />
              <KpiCard
                label="失败沉没成本"
                value={money(data.metrics.failedSunkCost, currency)}
                note={`${count(data.metrics.failedCount)} 次失败 · 占总成本 ${percent(failedShare)}`}
                tone="danger"
              />
              <KpiCard
                label="平均单次成本"
                value={money(data.metrics.averageCallCost, currency)}
                note="按全部调用计算"
              />
              <KpiCard
                label="文本类成本"
                value={money(textCost, currency)}
                note={`文本、向量与多模态 · 占 ${percent(textShare)}`}
              />
            </section>
            <section className="finops-modality-grid">
              {modalityOptions.slice(0, 4).map((item) => {
                const Icon = modalityIcon(item.value);
                const row = modalityRows.find(
                  (entry) => entry.modality === item.value,
                );
                return (
                  <article key={item.value}>
                    <span><Icon size={17} />{item.label}</span>
                    <strong>{money(row?.totalCost ?? 0, currency)}</strong>
                    <small>
                      {count(row?.callCount ?? 0)} 次
                      {(row?.failedSunkCost ?? 0) > 0
                        ? ` · 失败 ${money(row?.failedSunkCost ?? 0, currency)}`
                        : ''}
                    </small>
                  </article>
                );
              })}
            </section>
            <section className="panel finops-chart-panel">
              <div className="finops-section-head">
                <div>
                  <h2>每日成本趋势</h2>
                  <p>红色部分为失败调用产生的沉没成本。</p>
                </div>
                {data.metrics.failedSunkCost > 0 ? (
                  <span className="finops-alert-chip">
                    <AlertTriangle size={14} />
                    存在失败成本
                  </span>
                ) : null}
              </div>
              <TrendChart points={data.dailyTrend} currency={currency} />
            </section>
            <section className="panel finops-distribution-panel">
              <div className="finops-section-head">
                <div>
                  <h2 className="finops-heading-with-icon">
                    <PieChart size={17} />
                    成本结构占比
                  </h2>
                  <p>
                    按供应商、模态和模型拆分；占比以当前筛选周期总成本为分母。
                  </p>
                </div>
                <span className="finops-unit-chip">
                  {currencyUnit(currency)}
                </span>
              </div>
              <div className="finops-distribution-grid">
                <DistributionCard
                  title="供应商"
                  rows={data.byProvider}
                  totalCost={totalCost}
                  currency={currency}
                  empty="暂无供应商成本。"
                />
                <DistributionCard
                  title="模态"
                  rows={modalityDistributionRows}
                  totalCost={totalCost}
                  currency={currency}
                  empty="暂无模态成本。"
                />
                <DistributionCard
                  title="模型"
                  rows={data.byModel}
                  totalCost={totalCost}
                  currency={currency}
                  empty="暂无模型成本。"
                />
              </div>
            </section>
            <section className="finops-ranking-section">
              <div className="finops-ranking-grid">
                <WorkflowRanking
                  rows={workflowRows}
                  attribution={data.workflowAttribution}
                  totalCost={totalCost}
                  currency={currency}
                />
                <RoutePromptRanking
                  rows={routePromptRows}
                  totalCost={totalCost}
                  currency={currency}
                />
              </div>
            </section>
            <div className="finops-breakdown-grid">
              <section className="panel">
                <h2>供应商成本</h2>
                <BreakdownTable
                  rows={data.byProvider}
                  currency={currency}
                  totalCost={totalCost}
                  empty="当前周期没有供应商成本记录。"
                />
              </section>
              <section className="panel">
                <h2>模态成本</h2>
                <BreakdownTable
                  rows={modalityDistributionRows}
                  currency={currency}
                  totalCost={totalCost}
                  empty="当前周期没有模态成本记录。"
                />
              </section>
            </div>
            <section className="panel finops-model-detail-panel">
              <div className="finops-section-head">
                <div>
                  <h2>模型成本明细</h2>
                  <p>
                    按供应商、模型与模态聚合调用量、Token、成本、占比和失败沉没成本。
                  </p>
                </div>
                <span className="finops-unit-chip">
                  {currencyUnit(currency)}
                </span>
              </div>
              <BreakdownTable
                rows={data.byModel}
                currency={currency}
                totalCost={totalCost}
                empty="当前周期没有模型成本记录。"
              />
            </section>
          </>
        )
      ) : null}
      {tab === 'rules' ? (
        <RulesPanel
          rules={rules.data?.items ?? []}
          loading={rules.isPending}
          error={rules.error}
          page={rulePage}
          total={rules.data?.total ?? 0}
          status={ruleStatus}
          onStatus={(value) => {
            setRuleStatus(value);
            setRulePage(1);
          }}
          onPage={setRulePage}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ['finops', 'rules'] });
          }}
        />
      ) : null}
      {tab === 'details' ? (
        <DetailsTable
          items={details.data?.items ?? []}
          currency={currency}
          disabled={details.data?.aiEnabled === false}
          loading={details.isPending}
          error={details.error}
          page={detailPage}
          total={details.data?.total ?? 0}
          onPage={setDetailPage}
        />
      ) : null}
      </Page>
    </div>
  );
}
