import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarChart3, Clock3, Layers, SearchCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getPublicKnowledgeDocumentUsage } from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import {
  KnowledgeBaseSummary,
  PublicKnowledgeUsageResponse,
} from '../../types/rag';

const usageStatusLabels: Record<string, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function defaultRange(days: number) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  return { from: dateInputValue(from), to: dateInputValue(to) };
}

function formatNumber(value?: number | null) {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return '—';
  }
  return new Intl.NumberFormat('zh-CN').format(value);
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(parsed));
}

export function PublicKnowledgeUsagePanel({
  base,
}: {
  base: KnowledgeBaseSummary;
}) {
  const auth = useAuth();
  const initial = useMemo(() => defaultRange(30), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [preset, setPreset] = useState<number | 'all' | undefined>(30);
  const invalidRange = Boolean(from && to && from > to);

  const usageQuery = useQuery({
    queryKey: [
      'public-knowledge-usage',
      base.id,
      auth.activeContext,
      from,
      to,
    ],
    queryFn: () =>
      getPublicKnowledgeDocumentUsage(base.id, auth.activeContext, {
        from: from || undefined,
        to: to || undefined,
      }),
    enabled: !invalidRange,
    placeholderData: keepPreviousData,
  });

  const data: PublicKnowledgeUsageResponse | undefined =
    !invalidRange &&
    usageQuery.data &&
    !Array.isArray(usageQuery.data)
      ? usageQuery.data
      : undefined;
  const hitRate = Number.isFinite(data?.hitRate) ? Number(data?.hitRate) : 0;
  const topDocuments = Array.isArray(data?.topDocuments)
    ? data.topDocuments
    : [];
  const recentHits = Array.isArray(data?.recentHits) ? data.recentHits : [];
  const maxHits = Math.max(1, ...topDocuments.map((item) => item.hits));

  function applyPreset(days: number | 'all') {
    setPreset(days);
    if (days === 'all') {
      setFrom('');
      setTo('');
      return;
    }
    const range = defaultRange(days);
    setFrom(range.from);
    setTo(range.to);
  }

  return (
    <div className="public-usage-panel">
      <section className="panel knowledge-filter-panel">
        <div className="finance-period-switch" aria-label="时间范围快捷选择">
          {(
            [
              [7, '近 7 天'],
              [30, '近 30 天'],
              [90, '近 90 天'],
              ['all', '全部'],
            ] as const
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={preset === value ? 'active' : ''}
              aria-pressed={preset === value}
              onClick={() => applyPreset(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="knowledge-date-fields">
          <label>
            开始日期
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => {
                setPreset(undefined);
                setFrom(event.target.value);
              }}
            />
          </label>
          <label>
            结束日期
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => {
                setPreset(undefined);
                setTo(event.target.value);
              }}
            />
          </label>
          <button
            type="button"
            className="primary-button"
            disabled={usageQuery.isFetching || invalidRange}
            onClick={() => void usageQuery.refetch()}
          >
            {usageQuery.isFetching ? '分析中…' : '刷新分析'}
          </button>
        </div>
      </section>

      {invalidRange ? (
        <div className="public-knowledge-inline-note" role="alert">
          开始日期不能晚于结束日期，请调整时间范围后重新分析。
        </div>
      ) : null}
      {usageQuery.error ? (
        <section className="panel">
          <ErrorBanner error={usageQuery.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void usageQuery.refetch()}
          >
            重试
          </button>
        </section>
      ) : null}
      {data?.sampleTruncated ? (
        <div className="knowledge-sample-warning" role="status">
          <strong>统计样本已截断</strong>
          <span>
            当前时间范围共 {formatNumber(data.totalQueries)} 次查询，本次基于最近{' '}
            {formatNumber(data.sampledQueries)} 条样本计算。缩短时间范围可获得更精确的结果。
          </span>
        </div>
      ) : null}

      <section className="knowledge-kpi-grid">
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <BarChart3 size={18} />
          </span>
          <div>
            <span>查询总量</span>
            <strong>{formatNumber(data?.totalQueries)}</strong>
            <small>样本 {formatNumber(data?.sampledQueries)} 条</small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <SearchCheck size={18} />
          </span>
          <div>
            <span>命中查询</span>
            <strong>{formatNumber(data?.hitQueries)}</strong>
            <small>至少命中一篇该库公共文档</small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <Clock3 size={18} />
          </span>
          <div>
            <span>命中率</span>
            <strong>{data ? `${hitRate.toFixed(2)}%` : '—'}</strong>
            <small>命中查询 / 统计样本</small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <Layers size={18} />
          </span>
          <div>
            <span>公共分片命中</span>
            <strong>{formatNumber(data?.publicChunkHits)}</strong>
            <small>返回的公共文档片段总数</small>
          </div>
        </article>
      </section>

      {usageQuery.isLoading ? (
        <section className="panel empty-state">
          正在统计公共知识命中情况…
        </section>
      ) : null}
      {!usageQuery.isLoading && data && data.totalQueries === 0 ? (
        <section className="panel empty-state">
          当前时间范围内还没有查询记录。公共文档被 RAG 召回命中后会在这里显示统计。
        </section>
      ) : null}

      {data && data.totalQueries > 0 ? (
        <>
          <div className="knowledge-split-grid">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>热门公共文档</h2>
                  <p>按命中该文档的查询记录次数排序。</p>
                </div>
                <span className="status-badge badge-neutral">
                  {topDocuments.length} 篇
                </span>
              </div>
              {topDocuments.length ? (
                <div className="public-usage-rank">
                  {topDocuments.map((document) => {
                    const meta = [
                      document.slug,
                      document.version ? `v${document.version}` : null,
                      document.status
                        ? usageStatusLabels[document.status] ??
                          document.status
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <div
                        className="public-usage-rank-item"
                        key={document.documentId}
                      >
                        <div className="public-usage-rank-head">
                          <div>
                            <strong>
                              {document.title || '未命名文档'}
                            </strong>
                            <small>{meta || document.documentId}</small>
                          </div>
                          <span>{formatNumber(document.hits)} 次</span>
                        </div>
                        <div
                          className="knowledge-rank-track"
                          aria-hidden="true"
                        >
                          <span
                            className="knowledge-rank-fill"
                            style={{
                              width: `${Math.max(
                                4,
                                (document.hits / maxHits) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">
                  当前范围内没有命中该知识库公共文档的查询。
                </div>
              )}
            </section>
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>最近命中记录</h2>
                  <p>按查询时间倒序展示最近的公共文档召回。</p>
                </div>
                <span className="status-badge badge-neutral">
                  {recentHits.length} 条
                </span>
              </div>
              {recentHits.length ? (
                <div className="public-usage-hit-list">
                  {recentHits.map((hit) => (
                    <article key={hit.id}>
                      <p>{hit.query}</p>
                      <div className="public-usage-hit-meta">
                        <span>
                          {hit.documentTitle || hit.documentId}
                        </span>
                        {Number.isFinite(hit.score) ? (
                          <span>得分 {hit.score.toFixed(3)}</span>
                        ) : null}
                        {hit.latencyMs !== undefined &&
                        hit.latencyMs !== null ? (
                          <span>{formatNumber(hit.latencyMs)} ms</span>
                        ) : null}
                        <span>{formatDate(hit.createdAt)}</span>
                        {hit.tenantId ? (
                          <span>租户 {hit.tenantId}</span>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">当前范围内没有最近命中记录。</div>
              )}
            </section>
          </div>
          <p className="public-usage-footnote">
            统计口径：当前 App 在所选时间范围内命中该公共知识库文档的查询记录。
          </p>
        </>
      ) : null}
    </div>
  );
}
