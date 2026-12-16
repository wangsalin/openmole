import { useQuery } from '@tanstack/react-query';
import { BarChart3, Clock3, SearchCheck, SearchX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getKnowledgeUsage } from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import './knowledge-ios.css';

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

function formatDate(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(parsed));
}

function RankList({
  items,
  empty,
}: {
  items: Array<{ id: string; label: string; count: number }>;
  empty: string;
}) {
  const maximum = Math.max(1, ...items.map((item) => item.count));
  if (!items.length) return <div className="empty-state">{empty}</div>;
  return (
    <div className="knowledge-rank-list">
      {items.map((item) => (
        <div className="knowledge-rank-item" key={item.id}>
          <div>
            <strong>{item.label}</strong>
            <span>{formatNumber(item.count)} 次</span>
          </div>
          <div className="knowledge-rank-track" aria-hidden="true">
            <span
              className="knowledge-rank-fill"
              style={{ width: `${Math.max(4, (item.count / maximum) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function KnowledgeUsagePage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const canRead = permissions.can('knowledge.analytics.read');
  const initial = useMemo(() => defaultRange(30), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const usage = useQuery({
    queryKey: ['knowledge-usage', auth.activeContext, from, to],
    queryFn: () => getKnowledgeUsage(auth.activeContext, { from, to }),
    enabled: canRead && (!from || !to || from <= to),
  });
  const data = usage.data;
  const hitRate = data?.hitRate ?? 0;

  if (!canRead) {
    return (
      <AccessState
        title="知识调用分析"
        message="当前角色缺少 knowledge.analytics.read 权限。"
      />
    );
  }

  function setPreset(days: number | null) {
    if (days === null) {
      setFrom('');
      setTo('');
      return;
    }
    const range = defaultRange(days);
    setFrom(range.from);
    setTo(range.to);
  }

  return (
    <Page
      title="知识调用分析"
      description="观察 RAG 命中质量、响应延迟、热门知识来源和长期未命中的内容。"
    >
      <section className="panel knowledge-filter-panel">
        <div className="finance-period-switch" aria-label="时间范围快捷选择">
          <button type="button" onClick={() => setPreset(7)}>
            近 7 天
          </button>
          <button type="button" onClick={() => setPreset(30)}>
            近 30 天
          </button>
          <button type="button" onClick={() => setPreset(90)}>
            近 90 天
          </button>
          <button type="button" onClick={() => setPreset(null)}>
            全部
          </button>
        </div>
        <div className="knowledge-date-fields">
          <label>
            开始日期
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            结束日期
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="primary-button"
            disabled={usage.isFetching || Boolean(from && to && from > to)}
            onClick={() => void usage.refetch()}
          >
            {usage.isFetching ? '分析中…' : '刷新分析'}
          </button>
        </div>
      </section>

      {usage.error ? (
        <section className="panel">
          <ErrorBanner error={usage.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void usage.refetch()}
          >
            重试
          </button>
        </section>
      ) : null}
      {data?.sampleTruncated ? (
        <div className="knowledge-sample-warning" role="status">
          <strong>统计样本已截断</strong>
          <span>
            当前时间范围共 {formatNumber(data.total)} 次查询，本次基于最近{' '}
            {formatNumber(data.sampled)} 条样本计算。缩短时间范围可获得更精确的结果。
          </span>
        </div>
      ) : null}

      <section className="knowledge-kpi-grid">
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <SearchCheck size={18} />
          </span>
          <div>
            <span>命中率</span>
            <strong>{data ? `${hitRate.toFixed(2)}%` : '—'}</strong>
            <small>
              {formatNumber(data?.hits)} 命中 / {formatNumber(data?.misses)} 未命中
            </small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <BarChart3 size={18} />
          </span>
          <div>
            <span>查询总量</span>
            <strong>{formatNumber(data?.total)}</strong>
            <small>样本 {formatNumber(data?.sampled)} 条</small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <Clock3 size={18} />
          </span>
          <div>
            <span>P95 耗时</span>
            <strong>
              {data?.p95LatencyMs === null || data?.p95LatencyMs === undefined
                ? '—'
                : `${formatNumber(data.p95LatencyMs)} ms`}
            </strong>
            <small>平均 {formatNumber(data?.avgLatencyMs)} ms</small>
          </div>
        </article>
        <article className="knowledge-kpi-card">
          <span className="knowledge-kpi-icon">
            <SearchX size={18} />
          </span>
          <div>
            <span>未命中查询</span>
            <strong>{formatNumber(data?.misses)}</strong>
            <small>优先补充对应知识内容</small>
          </div>
        </article>
      </section>

      {usage.isLoading ? (
        <section className="panel empty-state">正在计算知识调用指标…</section>
      ) : null}
      {!usage.isLoading && data && data.total === 0 ? (
        <section className="panel empty-state">
          当前时间范围内还没有 RAG 查询记录。可先到“RAG 调优与召回测试”运行一次测试。
        </section>
      ) : null}

      {data && data.total > 0 ? (
        <>
          <div className="knowledge-split-grid">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>热门知识库</h2>
                  <p>按被召回查询数排序。</p>
                </div>
              </div>
              <RankList
                items={data.topKnowledgeBases.map((item) => ({
                  id: item.id,
                  label: item.name ?? item.id,
                  count: item.count,
                }))}
                empty="当前范围内没有可统计的知识库来源。"
              />
            </section>
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>热门文件</h2>
                  <p>被召回次数最多的知识文件。</p>
                </div>
              </div>
              <RankList
                items={data.topFiles.map((item) => ({
                  id: item.knowledgeFileId,
                  label: item.fileName ?? item.knowledgeFileId,
                  count: item.count,
                }))}
                empty="当前范围内没有文件级召回记录。"
              />
            </section>
          </div>

          <div className="knowledge-split-grid">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>冷文件</h2>
                  <p>在当前统计样本中从未被召回的文件。</p>
                </div>
                <span className="status-badge badge-warning">
                  {data.coldFiles.length} 个
                </span>
              </div>
              {data.coldFiles.length ? (
                <div className="knowledge-cold-list">
                  {data.coldFiles.map((file) => (
                    <div key={file.knowledgeFileId}>
                      <strong>{file.fileName ?? '未命名文件'}</strong>
                      <span>{file.knowledgeFileId}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state">样本内所有文件都至少被召回一次。</div>
              )}
            </section>
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>最近未命中查询</h2>
                  <p>这些查询没有达到分数阈值或没有匹配内容。</p>
                </div>
              </div>
              {data.recentMisses.length ? (
                <div className="knowledge-miss-list">
                  {data.recentMisses.map((miss) => (
                    <article key={miss.id}>
                      <p>{miss.query}</p>
                      <span>
                        {formatDate(miss.createdAt)}
                        {miss.knowledgeBaseId
                          ? ` · 知识库 ${miss.knowledgeBaseId}`
                          : ''}
                      </span>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">当前样本没有未命中查询。</div>
              )}
            </section>
          </div>
        </>
      ) : null}
    </Page>
  );
}
