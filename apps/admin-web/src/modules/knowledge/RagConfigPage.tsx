import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  debugRagQuery,
  getRagConfig,
  listKnowledgeBases,
  saveRagConfig,
} from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { Page } from '../../shared/ui/Page';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  RagConfigValues,
  RagDebugResult,
  RagScope,
} from '../../types/rag';
import { KnowledgeIndexPanel } from './KnowledgeIndexPanel';
import './knowledge-ios.css';

const scopeOptions: Array<{
  value: RagScope;
  label: string;
  description: string;
}> = [
  {
    value: 'platform',
    label: '平台默认',
    description: '当前 App 的全局基线，供未设置租户覆盖的知识库继承。',
  },
  {
    value: 'tenant',
    label: '租户覆盖',
    description: '只覆盖当前租户，平台默认与知识库覆盖仍按层级生效。',
  },
  {
    value: 'knowledge_base',
    label: '知识库覆盖',
    description: '对单个知识库设置最高优先级参数。',
  },
];

const emptyConfig: RagConfigValues = {
  chunkSize: 1000,
  overlap: 100,
  topK: 5,
  minScore: 0,
  rerank: true,
  searchDepth: 3,
};

function formatPercent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function ConfigFields({
  values,
  onChange,
  disabled = false,
  showIndexFields = true,
}: {
  values: RagConfigValues;
  onChange(next: RagConfigValues): void;
  disabled?: boolean;
  showIndexFields?: boolean;
}) {
  function update<K extends keyof RagConfigValues>(
    key: K,
    value: RagConfigValues[K],
  ) {
    onChange({ ...values, [key]: value });
  }

  return (
    <div className="rag-controls-grid">
      {showIndexFields ? (
        <>
          <label className="rag-slider-field">
            Chunk Size
            <span className="rag-slider-row">
              <input
                type="range"
                min={200}
                max={4000}
                step={50}
                value={values.chunkSize}
                disabled={disabled}
                onChange={(event) =>
                  update('chunkSize', Number(event.target.value))
                }
              />
              <input
                type="number"
                min={200}
                max={4000}
                value={values.chunkSize}
                disabled={disabled}
                onChange={(event) =>
                  update('chunkSize', Number(event.target.value))
                }
              />
            </span>
          </label>
          <label className="rag-slider-field">
            Overlap
            <span className="rag-slider-row">
              <input
                type="range"
                min={0}
                max={1000}
                step={10}
                value={values.overlap}
                disabled={disabled}
                onChange={(event) =>
                  update('overlap', Number(event.target.value))
                }
              />
              <input
                type="number"
                min={0}
                max={1000}
                value={values.overlap}
                disabled={disabled}
                onChange={(event) =>
                  update('overlap', Number(event.target.value))
                }
              />
            </span>
          </label>
        </>
      ) : null}
      <label className="rag-slider-field">
        Top K
        <span className="rag-slider-row">
          <input
            type="range"
            min={1}
            max={20}
            value={values.topK}
            disabled={disabled}
            onChange={(event) => update('topK', Number(event.target.value))}
          />
          <input
            type="number"
            min={1}
            max={20}
            value={values.topK}
            disabled={disabled}
            onChange={(event) => update('topK', Number(event.target.value))}
          />
        </span>
      </label>
      <label className="rag-slider-field">
        最低分数
        <span className="rag-slider-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={values.minScore}
            disabled={disabled}
            onChange={(event) => update('minScore', Number(event.target.value))}
          />
          <input
            type="number"
            min={0}
            max={1}
            step={0.01}
            value={values.minScore}
            disabled={disabled}
            onChange={(event) => update('minScore', Number(event.target.value))}
          />
        </span>
      </label>
      <label className="rag-slider-field">
        检索深度
        <span className="rag-slider-row">
          <input
            type="range"
            min={1}
            max={10}
            value={values.searchDepth}
            disabled={disabled}
            onChange={(event) => update('searchDepth', Number(event.target.value))}
          />
          <input
            type="number"
            min={1}
            max={10}
            value={values.searchDepth}
            disabled={disabled}
            onChange={(event) => update('searchDepth', Number(event.target.value))}
          />
        </span>
      </label>
      <label className="rag-toggle-field">
        <span>Rerank</span>
        <input
          type="checkbox"
          checked={values.rerank}
          disabled={disabled}
          onChange={(event) => update('rerank', event.target.checked)}
        />
        <small>开启后融合向量分数与关键词匹配。</small>
      </label>
    </div>
  );
}

function RetrievalResult({ result }: { result: RagDebugResult }) {
  const citations =
    result.citations?.length
      ? result.citations
      : result.sources.map((source, index) => ({
          citationId: source.citationId ?? `c${index + 1}`,
          sourceType: source.sourceType ?? 'unknown',
          title: source.title ?? source.fileName ?? null,
          publicDocumentVersion: source.publicDocumentVersion ?? null,
          chunkIndex: source.chunkIndex ?? null,
          score: source.score,
        }));

  function citationLabel(citationId: string, fallbackIndex: number) {
    return citationId.startsWith('c')
      ? `[${citationId.slice(1)}]`
      : `[${fallbackIndex + 1}]`;
  }

  function sourceTypeLabel(sourceType?: string) {
    if (sourceType === 'knowledge_file') return '知识文件';
    if (sourceType === 'public_document') return '公共文档';
    return '未知来源';
  }

  return (
    <section className="panel rag-result-panel" aria-live="polite">
      <div className="panel-heading">
        <div>
          <h2>在线召回结果</h2>
          <p>
            候选 {result.candidateCount} 个，命中 {result.hitCount} 个，耗时{' '}
            {result.latencyMs} ms
          </p>
        </div>
        <span className="status-badge badge-success">
          Top K {result.effectiveConfig.topK}
        </span>
      </div>
      {result.answer ? (
        <div className="rag-answer">
          <strong>抽取式答案</strong>
          <p>{result.answer}</p>
        </div>
      ) : null}
      {citations.length ? (
        <div className="rag-citation-list" aria-label="召回引用列表">
          {citations.map((citation, index) => (
            <span className="rag-citation-chip" key={citation.citationId}>
              <b>{citationLabel(citation.citationId, index)}</b>
              {citation.title ?? '未命名来源'}
              {citation.publicDocumentVersion
                ? ` · v${citation.publicDocumentVersion}`
                : ''}
            </span>
          ))}
        </div>
      ) : null}
      {result.sources.length ? (
        <div className="rag-hit-list">
          {result.sources.map((source, index) => (
            <article className="rag-hit-card" key={source.chunkId ?? index}>
              <div className="rag-hit-head">
                <strong>
                  {citationLabel(source.citationId ?? `c${index + 1}`, index)}{' '}
                  {source.title ?? source.fileName ?? '未命名来源'}
                </strong>
                <span className="status-badge badge-neutral">
                  score {source.score.toFixed(4)}
                </span>
              </div>
              <div className="rag-source-meta">
                <span>{sourceTypeLabel(source.sourceType)}</span>
                <span>Chunk {source.chunkIndex ?? '—'}</span>
                <span>知识库 {source.knowledgeBaseId ?? '—'}</span>
                {source.publicDocumentVersion ? (
                  <span>文档版本 v{source.publicDocumentVersion}</span>
                ) : null}
                <span>{source.mimeType ?? '未知类型'}</span>
              </div>
              <p className="rag-hit-content">{source.content}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          当前参数下没有命中 Chunk。可降低最低分数或提高检索深度后重试。
        </div>
      )}
    </section>
  );
}

export function RagConfigPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const canReadConfig = permissions.can('knowledge.config.read');
  const canUpdateConfig = permissions.can('knowledge.config.update');
  const canTestRag = permissions.can('knowledge.rag.test');
  const canReadBases = permissions.can('knowledge.base.read');
  const hasTenantContext = Boolean(auth.activeContext?.tenantId);
  const [scope, setScope] = useState<RagScope>(
    hasTenantContext ? 'tenant' : 'platform',
  );
  const [knowledgeBaseId, setKnowledgeBaseId] = useState('');
  const [values, setValues] = useState<RagConfigValues>(emptyConfig);
  const [savedMessage, setSavedMessage] = useState<string>();
  const [query, setQuery] = useState('');
  const [debugValues, setDebugValues] =
    useState<RagConfigValues>(emptyConfig);
  const canLoadConfig =
    scope === 'knowledge_base'
      ? Boolean(knowledgeBaseId)
      : scope !== 'tenant' || hasTenantContext;

  const bases = useQuery({
    queryKey: ['rag-bases', auth.activeContext],
    queryFn: () => listKnowledgeBases(auth.activeContext, { status: 'active' }),
    enabled: canReadBases,
  });
  const configQuery = useQuery({
    queryKey: ['rag-config', auth.activeContext, scope, knowledgeBaseId],
    queryFn: () =>
      getRagConfig(
        auth.activeContext,
        scope === 'knowledge_base' ? { knowledgeBaseId } : {},
      ),
    enabled: canLoadConfig && canReadConfig,
  });

  useEffect(() => {
    if (!configQuery.data) return;
    setValues(configQuery.data.effective);
    setDebugValues(configQuery.data.effective);
  }, [configQuery.data]);

  const dirty = useMemo(
    () =>
      Boolean(configQuery.data) &&
      JSON.stringify(values) !== JSON.stringify(configQuery.data?.effective),
    [configQuery.data, values],
  );
  const validationError = useMemo(() => {
    if (values.overlap >= values.chunkSize) {
      return 'Overlap 必须小于 Chunk Size。';
    }
    if (
      !Number.isFinite(values.chunkSize) ||
      !Number.isFinite(values.overlap) ||
      !Number.isFinite(values.topK) ||
      !Number.isFinite(values.minScore) ||
      !Number.isFinite(values.searchDepth) ||
      values.chunkSize < 200 ||
      values.chunkSize > 4000 ||
      values.overlap < 0 ||
      values.overlap > 1000 ||
      values.topK < 1 ||
      values.topK > 20 ||
      values.minScore < 0 ||
      values.minScore > 1 ||
      values.searchDepth < 1 ||
      values.searchDepth > 10
    ) {
      return '配置超出允许范围，请检查数值。';
    }
    return undefined;
  }, [values]);
  const debugValidationError = useMemo(() => {
    if (
      !Number.isFinite(debugValues.topK) ||
      !Number.isFinite(debugValues.minScore) ||
      !Number.isFinite(debugValues.searchDepth) ||
      debugValues.topK < 1 ||
      debugValues.topK > 20 ||
      debugValues.minScore < 0 ||
      debugValues.minScore > 1 ||
      debugValues.searchDepth < 1 ||
      debugValues.searchDepth > 10
    ) {
      return '测试参数超出允许范围。';
    }
    return undefined;
  }, [debugValues]);

  const save = useMutation({
    mutationFn: () =>
      saveRagConfig(
        {
          scope,
          ...(scope === 'knowledge_base' ? { knowledgeBaseId } : {}),
          ...values,
        },
        auth.activeContext,
      ),
    onSuccess: async () => {
      setSavedMessage(
        scope === 'platform'
          ? '平台默认配置已保存'
          : scope === 'tenant'
            ? '租户覆盖配置已保存'
            : '知识库覆盖配置已保存',
      );
      await configQuery.refetch();
    },
  });

  const debug = useMutation({
    mutationFn: () =>
      debugRagQuery(
        {
          query: query.trim(),
          ...(scope === 'knowledge_base' ? { knowledgeBaseId } : {}),
          topK: debugValues.topK,
          minScore: debugValues.minScore,
          rerank: debugValues.rerank,
          searchDepth: debugValues.searchDepth,
        },
        auth.activeContext,
      ),
  });

  if (!canReadConfig) {
    return (
      <AccessState
        title="无权查看 RAG 配置"
        message="当前角色缺少 knowledge.config.read 权限。"
      />
    );
  }

  const selectedScope = scopeOptions.find((option) => option.value === scope);

  return (
    <Page
      title="RAG 调优与召回测试"
      description="按平台、租户和知识库层级查看实际生效参数，并用临时参数在线验证召回质量。"
    >
      <section className="panel rag-layout">
        <div className="rag-scope-grid">
          {scopeOptions.map((option) => {
            const disabled =
              (option.value === 'tenant' && !hasTenantContext) ||
              (option.value === 'platform' && hasTenantContext);
            return (
              <label
                className={`rag-scope-card${scope === option.value ? ' selected' : ''}${disabled ? ' disabled' : ''}`}
                key={option.value}
              >
                <input
                  type="radio"
                  name="rag-scope"
                  value={option.value}
                  checked={scope === option.value}
                  disabled={disabled}
                  onChange={() => {
                    setScope(option.value);
                    setSavedMessage(undefined);
                    save.reset();
                  }}
                />
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </label>
            );
          })}
        </div>
        <div className="rag-context-note">
          <strong>当前工作空间</strong>
          <span>
            {auth.activeContext?.tenantId
              ? '租户级上下文'
              : 'App / 平台级上下文'}
          </span>
          {!hasTenantContext ? (
            <span>租户覆盖需切换到具体租户后编辑。</span>
          ) : (
            <span>平台默认需切换到 App 级工作空间后编辑。</span>
          )}
        </div>
        {scope === 'knowledge_base' ? (
          <label className="rag-select-field">
            知识库
            <select
              value={knowledgeBaseId}
              disabled={!canReadBases}
              onChange={(event) => {
                setKnowledgeBaseId(event.target.value);
                setSavedMessage(undefined);
              }}
            >
              <option value="">请选择知识库</option>
              {(bases.data ?? []).map((base) => (
                <option value={base.id} key={base.id}>
                  {base.name}
                </option>
              ))}
            </select>
            {!canReadBases ? (
              <p className="permission-note">
                当前角色缺少 knowledge.base.read 权限，无法读取知识库列表。
              </p>
            ) : null}
            {canReadBases && bases.error ? (
              <ErrorBanner error={bases.error} />
            ) : null}
          </label>
        ) : null}
      </section>

      {configQuery.error ? (
        <section className="panel">
          <ErrorBanner error={configQuery.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void configQuery.refetch()}
          >
            重试
          </button>
        </section>
      ) : null}
      {!canLoadConfig ? (
        <section className="panel empty-state">
          请选择知识库后查看该层的实际生效参数。
        </section>
      ) : null}
      {canLoadConfig ? (
        <ExplicitSaveSection
          title={`${selectedScope?.label ?? 'RAG'} 配置`}
          description="参数会按平台 → 租户 → 知识库顺序覆盖。保存前不会写入配置。"
          dirty={dirty}
          saving={save.isPending}
          disabled={
            !canUpdateConfig ||
            Boolean(validationError) ||
            configQuery.isLoading
          }
          readOnly={!canUpdateConfig}
          saveLabel="保存当前层级"
          onSave={() => {
            if (canUpdateConfig) save.mutate();
          }}
          onReset={() => {
            if (configQuery.data) setValues(configQuery.data.effective);
          }}
          error={save.error}
          savedMessage={savedMessage}
          onClearSaved={() => setSavedMessage(undefined)}
        >
          {configQuery.isLoading ? (
            <div className="empty-state">正在读取实际生效参数…</div>
          ) : (
            <>
              {!canUpdateConfig ? (
                <p className="permission-note">
                  当前角色缺少 knowledge.config.update 权限，RAG 配置为只读。
                </p>
              ) : null}
              <div className="rag-effective-summary">
                <span>
                  生效层：
                  {configQuery.data?.layers.length
                    ? configQuery.data.layers.join(' → ')
                    : '内置默认'}
                </span>
                <span>
                  分数阈值 {formatPercent(values.minScore)} · Top K {values.topK}
                </span>
              </div>
              <ConfigFields
                values={values}
                onChange={setValues}
                disabled={!canUpdateConfig}
              />
              {validationError ? (
                <p className="field-error">{validationError}</p>
              ) : null}
            </>
          )}
        </ExplicitSaveSection>
      ) : null}

      {scope === 'knowledge_base' && knowledgeBaseId ? (
        <KnowledgeIndexPanel
          key={`${auth.activeContext?.appId ?? ''}:${auth.activeContext?.tenantId ?? ''}:${knowledgeBaseId}`}
          knowledgeBaseId={knowledgeBaseId}
        />
      ) : null}

      <section className="panel rag-test-panel">
        <div className="panel-heading">
          <div>
            <h2>在线召回测试</h2>
            <p>
              测试参数只用于本次请求，不会更新 RAG 配置；查询记录会进入调用分析。
            </p>
          </div>
          <span className="status-badge badge-warning">临时参数</span>
        </div>
        {!canTestRag ? (
          <p className="permission-note">
            当前角色缺少 knowledge.rag.test 权限，无法执行在线召回测试。
          </p>
        ) : (
          <form
            className="rag-test-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                canTestRag &&
                query.trim() &&
                canLoadConfig &&
                !debugValidationError
              ) {
                debug.mutate();
              }
            }}
          >
          <label>
            测试问题
            <textarea
              rows={3}
              maxLength={2000}
              value={query}
              placeholder="输入一个真实用户问题，例如：如何申请企业版退款？"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <ConfigFields
            values={debugValues}
            onChange={setDebugValues}
            showIndexFields={false}
          />
          {debugValidationError ? (
            <p className="field-error">{debugValidationError}</p>
          ) : null}
          <div className="rag-test-actions">
            <span>
              当前测试范围：{selectedScope?.label ?? '—'}
              {scope === 'knowledge_base'
                ? ` · ${bases.data?.find((base) => base.id === knowledgeBaseId)?.name ?? knowledgeBaseId}`
                : ''}
            </span>
            <button
              type="submit"
              className="primary-button"
              disabled={
                !query.trim() ||
                !canLoadConfig ||
                Boolean(debugValidationError) ||
                debug.isPending
              }
            >
              {debug.isPending ? '检索中…' : '运行召回测试'}
            </button>
          </div>
          {debug.error ? <ErrorBanner error={debug.error} /> : null}
          </form>
        )}
        {debug.data ? <RetrievalResult result={debug.data} /> : null}
        {save.data ? (
          <SuccessBanner
            message="配置已保存，新的解析和召回请求将使用更新后的参数。"
            onClose={() => save.reset()}
          />
        ) : null}
      </section>
    </Page>
  );
}
