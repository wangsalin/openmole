import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../../AuthContext';
import {
  createAiPrompt,
  createAiPromptVersion,
  getAiPrompt,
  listAiPromptVersions,
  listAiPrompts,
  publishAiPromptVersion,
  testAiPrompt,
  updateAiPromptMetadata,
} from '../../api/modules/ai';
import {
  AiPrompt,
  AiPromptMetadata,
  AiPromptTestResult,
  AiPromptVersion,
} from '../../types/ai';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import {
  buildPromptLineDiff,
  buildPromptMetadataFromDraft,
  buildPromptSampleVariables,
  createPromptMetadataDraft,
  extractPromptVariables,
  normalizePromptContextPolicy,
  normalizePromptSchema,
  PROMPT_CATEGORY_OPTIONS,
  PROMPT_CONTEXT_SOURCE_OPTIONS,
  PROMPT_CONTEXT_STRATEGY_OPTIONS,
  PROMPT_METADATA_LIMITS,
  parsePromptSchema,
  promptCategoryLabel,
  splitPromptSections,
  summarizePromptSchema,
  tokenizePrompt,
  type PromptMetadataDraft,
} from './promptWorkbench';
import './aiWorkbench.css';
import './ai-ios.css';

const PAGE_SIZE = 20;

const ROLE_LABELS: Record<string, string> = {
  system: 'System 指令',
  user: 'User 输入',
  assistant: 'Assistant 示例',
  content: '模板内容',
};

const STATUS_LABELS: Record<string, string> = {
  published: '已发布',
  draft: '草稿',
  archived: '已归档',
  active: '启用',
  inactive: '停用',
  disabled: '禁用',
};

interface PromptSaveValues {
  promptKey: string;
  name: string;
  description: string;
  content: string;
  variableSchema: Record<string, unknown>;
  metadata?: AiPromptMetadata;
}

interface PromptSaveResult {
  createdPrompt?: AiPrompt;
  initialVersionError?: string;
}

interface PromptTestPayload {
  [key: string]: unknown;
  content: string;
  variables: Record<string, unknown>;
  dryRun: boolean;
  routeKey?: string;
  promptVersionId?: string;
}

const asText = (value: unknown) =>
  value === undefined || value === null || value === '' ? '—' : String(value);

const statusLabel = (status?: string) =>
  status ? (STATUS_LABELS[status] ?? status) : '—';

function formatDate(input: unknown) {
  if (typeof input !== 'string' || !input.trim()) return '—';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return input;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function normalizeVersionSchema(
  version?: AiPromptVersion,
  prompt?: AiPrompt,
): Record<string, unknown> {
  if (!version) {
    return normalizePromptSchema(prompt?.variableSchema ?? prompt?.variables);
  }
  return normalizePromptSchema(version.variables ?? version.variableSchema);
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试';
}

function PromptMetadataSummary({ prompt }: { prompt: AiPrompt }) {
  const category = prompt.category?.trim() || 'general';
  const tags = Array.isArray(prompt.tags)
    ? prompt.tags.filter((tag): tag is string => typeof tag === 'string' && Boolean(tag))
    : [];
  const scenarioKeys = Array.isArray(prompt.applicableScenarioKeys)
    ? prompt.applicableScenarioKeys.filter(
        (key): key is string => typeof key === 'string' && Boolean(key),
      )
    : [];
  const policy = normalizePromptContextPolicy(prompt.contextPolicy);
  const contextSources = PROMPT_CONTEXT_SOURCE_OPTIONS.filter(
    (option) => policy[option.key],
  ).map((option) => option.label);
  const strategyLabel = PROMPT_CONTEXT_STRATEGY_OPTIONS.find(
    (option) => option.value === policy.strategy,
  )?.label;

  return (
    <div className="ai-prompt-metadata-summary">
      <span className="ai-badge">{promptCategoryLabel(category)}</span>
      {tags.map((tag) => (
        <span className="ai-prompt-meta-chip" key={tag}>
          #{tag}
        </span>
      ))}
      {scenarioKeys.length ? (
        <span className="ai-prompt-meta-note">
          场景：{scenarioKeys.join('、')}
        </span>
      ) : null}
      <span className="ai-prompt-meta-note">
        上下文：{contextSources.length ? contextSources.join('、') : '未启用'}
      </span>
      {policy.maxContextTokens !== undefined ? (
        <span className="ai-prompt-meta-note">
          ≤ {policy.maxContextTokens} tokens
        </span>
      ) : null}
      {strategyLabel ? (
        <span className="ai-prompt-meta-note">策略：{strategyLabel}</span>
      ) : null}
    </div>
  );
}

function PromptTokens({ content }: { content: string }) {
  return (
    <>
      {tokenizePrompt(content).map((token, index) =>
        token.type === 'variable' ? (
          <mark
            key={`${index}-${token.text}`}
            className="ai-prompt-token"
            title={`变量 ${token.variable ?? ''}`}
          >
            {token.text}
          </mark>
        ) : (
          <span key={`${index}-text`}>{token.text}</span>
        ),
      )}
    </>
  );
}

function PromptSectionsPreview({ content }: { content: string }) {
  if (!content.trim()) {
    return <p className="ai-inline-hint">暂无 Prompt 内容。</p>;
  }
  const sections = splitPromptSections(content);
  return (
    <div className="ai-prompt-section-list">
      {sections.map((section, index) => (
        <article
          key={`${section.role}-${index}`}
          className={`ai-prompt-section-card is-${section.role}`}
        >
          <div className="ai-prompt-section-head">
            <strong>{ROLE_LABELS[section.role] ?? section.label}</strong>
            <span className="ai-badge">{section.role}</span>
          </div>
          <p className="ai-prompt-section-content">
            <PromptTokens content={section.content} />
          </p>
        </article>
      ))}
    </div>
  );
}

function VariableSchemaSummary({
  content,
  schema,
}: {
  content: string;
  schema: Record<string, unknown>;
}) {
  const templateVariables = useMemo(
    () => extractPromptVariables(content),
    [content],
  );
  const summary = useMemo(
    () => summarizePromptSchema(content, schema),
    [content, schema],
  );
  const missingSet = new Set(summary.missingInSchema);
  const unusedSet = new Set(summary.unusedInSchema);

  return (
    <div className="ai-variable-summary">
      {templateVariables.length ? (
        <div>
          <p className="ai-inline-hint">
            模板变量（{templateVariables.length}）
          </p>
          <div className="ai-variable-chip-list">
            {templateVariables.map((variable) => (
              <span
                key={variable}
                className={`ai-variable-chip ${
                  missingSet.has(variable) ? 'is-missing' : ''
                }`}
                title={
                  missingSet.has(variable)
                    ? '未在变量 Schema 中声明'
                    : '已在变量 Schema 中声明'
                }
              >
                {`{{${variable}}}`}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="ai-inline-hint">模板中未使用 {'{{variable}}'} 变量。</p>
      )}

      {summary.declaredVariables.length ? (
        <div>
          <p className="ai-inline-hint">
            已声明 Schema（{summary.declaredVariables.length}）
          </p>
          <div className="ai-variable-chip-list">
            {summary.declaredVariables.map((variable) => (
              <span
                key={variable}
                className={`ai-variable-chip ${
                  unusedSet.has(variable) ? 'is-unused' : ''
                }`}
                title={
                  unusedSet.has(variable)
                    ? 'Schema 已声明但模板未使用'
                    : '模板已使用'
                }
              >
                {variable}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {summary.missingInSchema.length ? (
        <p className="ai-inline-warning">
          缺少 Schema 声明：{summary.missingInSchema.join('、')}
        </p>
      ) : null}
      {summary.unusedInSchema.length ? (
        <p className="ai-inline-hint">
          Schema 中未使用的变量：{summary.unusedInSchema.join('、')}
        </p>
      ) : null}

      <details className="ai-schema-details">
        <summary>查看变量 Schema JSON</summary>
        <pre className="ai-code">{JSON.stringify(schema, null, 2)}</pre>
      </details>
    </div>
  );
}

function PromptEditor({
  prompt,
  initialVersion,
  onClose,
  onSave,
  busy,
}: {
  prompt?: AiPrompt;
  initialVersion?: AiPromptVersion;
  onClose(): void;
  onSave(values: PromptSaveValues): void;
  busy: boolean;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const canEditMetadata = prompt
    ? permissions.can('ai.prompt.update')
    : permissions.can('ai.prompt.create');
  const canEditVersion = permissions.can('ai.prompt.version.create');
  const canSave = prompt
    ? canEditMetadata || canEditVersion
    : canEditMetadata && canEditVersion;
  const initialContent =
    initialVersion?.content ??
    (typeof prompt?.content === 'string' ? prompt.content : '');
  const [promptKey, setPromptKey] = useState(prompt?.promptKey ?? '');
  const [name, setName] = useState(prompt?.name ?? '');
  const [description, setDescription] = useState(prompt?.description ?? '');
  const [metadataDraft, setMetadataDraft] = useState<PromptMetadataDraft>(() =>
    createPromptMetadataDraft(prompt),
  );
  const [content, setContent] = useState(initialContent);
  const [schemaText, setSchemaText] = useState(
    JSON.stringify(
      normalizeVersionSchema(initialVersion, prompt),
      null,
      2,
    ),
  );
  const [draftTouched, setDraftTouched] = useState(false);
  const [initializedFromVersions, setInitializedFromVersions] = useState(
    Boolean(initialVersion || initialContent),
  );
  const [error, setError] = useState('');
  const versions = useQuery({
    queryKey: ['ai-prompt-versions', auth.activeContext, prompt?.id],
    queryFn: () => listAiPromptVersions(prompt!.id, auth.activeContext),
    enabled: Boolean(prompt?.id),
  });

  useEffect(() => {
    if (
      !prompt ||
      draftTouched ||
      initializedFromVersions ||
      !versions.data?.length
    ) {
      return;
    }
    const base =
      versions.data.find((item) => item.version === prompt.currentVersion) ??
      versions.data[0];
    setContent(base.content ?? '');
    setSchemaText(
      JSON.stringify(normalizeVersionSchema(base, prompt), null, 2),
    );
    setInitializedFromVersions(true);
  }, [
    draftTouched,
    initializedFromVersions,
    prompt,
    versions.data,
  ]);

  const schemaParse = useMemo(
    () => parsePromptSchema(schemaText),
    [schemaText],
  );
  const vars = useMemo(() => extractPromptVariables(content), [content]);
  const sampleVariables = useMemo(
    () => buildPromptSampleVariables(content, schemaParse.schema),
    [content, schemaParse.schema],
  );

  const setContextSource = (
    key:
      | 'privateKnowledge'
      | 'publicKnowledge'
      | 'structuredAssets'
      | 'runtimeParameters',
    checked: boolean,
  ) => {
    setMetadataDraft((current) => ({
      ...current,
      contextPolicy: {
        ...current.contextPolicy,
        [key]: checked,
      },
    }));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!canSave) return;
    if (!prompt && (!promptKey.trim() || !name.trim())) {
      setError('请填写 Prompt Key 和名称');
      return;
    }
    let metadata: AiPromptMetadata | undefined;
    if (canEditMetadata) {
      const metadataResult = buildPromptMetadataFromDraft(metadataDraft);
      if (metadataResult.error || !metadataResult.metadata) {
        setError(metadataResult.error ?? 'Prompt 元数据无效');
        return;
      }
      metadata = metadataResult.metadata;
    }
    if (canEditVersion && !content.trim()) {
      setError('请填写 Prompt Key、名称和 Prompt 内容');
      return;
    }
    if (canEditVersion && schemaParse.error) {
      setError(schemaParse.error);
      return;
    }
    onSave({
      promptKey: promptKey.trim(),
      name: name.trim(),
      description: description.trim(),
      content,
      variableSchema: schemaParse.schema,
      metadata,
    });
  };

  return (
    <DrawerFrame
      title={
        prompt
          ? !canEditVersion
            ? '编辑 Prompt 元数据'
            : initialVersion
            ? `基于 v${initialVersion.version ?? '—'} 创建新版本`
            : '编辑并创建新版本'
          : '创建 Prompt'
      }
      subtitle={prompt ? prompt.promptKey : '先创建 Prompt，再保存首个版本'}
      panelClassName="drawer-panel ai-prompt-editor-drawer"
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="Prompt 编辑器"
      closeAriaLabel="关闭编辑器"
      closeAutoFocus
    >
      <form className="ai-form ai-prompt-editor-form" onSubmit={submit}>
        <div className="ai-prompt-field-row">
          <label>
            Prompt Key
            <input
              required
              value={promptKey}
              disabled={Boolean(prompt)}
              onChange={(event) => setPromptKey(event.target.value)}
            />
          </label>
          <label>
            名称
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        </div>
        <label>
          描述
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <section
          className="ai-prompt-metadata-section"
          aria-label="Prompt 元数据"
        >
          <div className="ai-prompt-section-head">
            <h3>元数据与上下文注入策略</h3>
            <span className={`ai-badge ${canEditMetadata ? 'success' : ''}`}>
              {canEditMetadata ? '可编辑' : '只读'}
            </span>
          </div>
          {!canEditMetadata ? (
            <p className="ai-inline-hint">
              当前角色缺少 ai.prompt.update 权限，元数据仅可查看。
            </p>
          ) : null}
          <div className="ai-prompt-metadata-grid">
            <label>
              分类
              <input
                aria-label="Prompt 分类"
                list="ai-prompt-editor-categories"
                placeholder="general"
                value={metadataDraft.category}
                disabled={!canEditMetadata}
                onChange={(event) =>
                  setMetadataDraft((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
              />
              <datalist id="ai-prompt-editor-categories">
                {PROMPT_CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </datalist>
            </label>
            <label>
              标签（逗号分隔）
              <input
                aria-label="Prompt 标签"
                placeholder="客服, rag, 高频"
                value={metadataDraft.tagsText}
                disabled={!canEditMetadata}
                onChange={(event) =>
                  setMetadataDraft((current) => ({
                    ...current,
                    tagsText: event.target.value,
                  }))
                }
              />
            </label>
            <label>
              适用场景 Key（逗号分隔）
              <input
                aria-label="适用场景 Key"
                placeholder="support.answer, customer-service"
                value={metadataDraft.scenarioKeysText}
                disabled={!canEditMetadata}
                onChange={(event) =>
                  setMetadataDraft((current) => ({
                    ...current,
                    scenarioKeysText: event.target.value,
                  }))
                }
              />
            </label>
            <label>
              最大上下文 Token（可选）
              <input
                aria-label="最大上下文 Token"
                type="number"
                min={PROMPT_METADATA_LIMITS.minContextTokens}
                max={PROMPT_METADATA_LIMITS.maxContextTokens}
                step={1}
                placeholder={`${PROMPT_METADATA_LIMITS.minContextTokens}–${PROMPT_METADATA_LIMITS.maxContextTokens}`}
                value={metadataDraft.contextPolicy.maxContextTokens}
                disabled={!canEditMetadata}
                onChange={(event) =>
                  setMetadataDraft((current) => ({
                    ...current,
                    contextPolicy: {
                      ...current.contextPolicy,
                      maxContextTokens: event.target.value,
                    },
                  }))
                }
              />
            </label>
            <label>
              上下文策略（可选）
              <select
                aria-label="上下文策略"
                value={metadataDraft.contextPolicy.strategy}
                disabled={!canEditMetadata}
                onChange={(event) =>
                  setMetadataDraft((current) => ({
                    ...current,
                    contextPolicy: {
                      ...current.contextPolicy,
                      strategy: event.target
                        .value as PromptMetadataDraft['contextPolicy']['strategy'],
                    },
                  }))
                }
              >
                <option value="">默认策略</option>
                {PROMPT_CONTEXT_STRATEGY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset
            className="ai-prompt-context-sources"
            disabled={!canEditMetadata}
          >
            <legend>允许自动注入的知识源</legend>
            <div className="ai-prompt-context-source-grid">
              {PROMPT_CONTEXT_SOURCE_OPTIONS.map((option) => (
                <label
                  className="ai-prompt-context-source"
                  key={option.key}
                >
                  <input
                    type="checkbox"
                    checked={metadataDraft.contextPolicy[option.key]}
                    onChange={(event) =>
                      setContextSource(option.key, event.target.checked)
                    }
                  />
                  <span className="ai-prompt-context-source-copy">
                    <strong>{option.label}</strong>
                    <small>{option.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="ai-inline-hint">
            运行时由服务端按当前租户权限、知识源开关与 Token 上限校验注入内容。
          </p>
        </section>

        <div className="ai-prompt-editor-grid">
          <div className="ai-prompt-editor-panel">
            <div className="ai-prompt-section-head">
              <h3>Prompt 内容</h3>
              <span className="ai-badge">
                {canEditVersion ? `${vars.length} 个变量` : '只读'}
              </span>
            </div>
            <textarea
              required={canEditVersion}
              aria-label="Prompt 内容"
              className="ai-prompt-textarea"
              rows={10}
              value={content}
              disabled={!canEditVersion}
              onChange={(event) => {
                setContent(event.target.value);
                setDraftTouched(true);
              }}
            />
            <p className="ai-inline-hint">
              使用 {'{{variable}}'} 占位符。可用 {'<system>'}、{'<user>'}、{'<assistant>'}
              标签，或对应 Markdown 标题区分内容角色。
            </p>
          </div>
          <div className="ai-prompt-editor-panel">
            <div className="ai-prompt-section-head">
              <h3>实时预览</h3>
              <span className="ai-badge">变量高亮</span>
            </div>
            <div className="ai-prompt-preview" aria-label="Prompt 内容预览">
              <PromptSectionsPreview content={content} />
            </div>
          </div>
        </div>

        <div className="ai-prompt-editor-grid">
          <div className="ai-prompt-editor-panel">
            <div className="ai-prompt-section-head">
              <h3>变量 Schema（JSON）</h3>
              <span
                className={`ai-badge ${
                  !canEditVersion
                    ? ''
                    : schemaParse.error
                      ? 'danger'
                      : 'success'
                }`}
              >
                {!canEditVersion
                  ? '只读'
                  : schemaParse.error
                    ? 'JSON 无效'
                    : 'JSON 有效'}
              </span>
            </div>
            <textarea
              aria-label="变量 Schema JSON"
              className="ai-prompt-textarea"
              rows={8}
              value={schemaText}
              disabled={!canEditVersion}
              onChange={(event) => {
                setSchemaText(event.target.value);
                setDraftTouched(true);
              }}
            />
            {canEditVersion && schemaParse.error ? (
              <p className="ai-error" role="alert">
                {schemaParse.error}
              </p>
            ) : null}
            <p className="ai-inline-hint">
              Schema 仅描述变量类型与示例值，不会执行任意 JSON Schema 规则。
            </p>
          </div>
          <div className="ai-prompt-editor-panel">
            <div className="ai-prompt-section-head">
              <h3>变量检查</h3>
              <span className="ai-badge">{vars.length} 个模板变量</span>
            </div>
            <VariableSchemaSummary
              content={content}
              schema={schemaParse.schema}
            />
            <details className="ai-schema-details">
              <summary>示例变量 JSON</summary>
              <pre className="ai-code">
                {JSON.stringify(sampleVariables, null, 2)}
              </pre>
            </details>
          </div>
        </div>

        {versions.isError ? <ErrorBanner error={versions.error} /> : null}
        {error ? (
          <p className="ai-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="ai-actions">
          {canSave ? (
            <button
              type="submit"
              className="primary-button"
              disabled={
                busy || (canEditVersion && Boolean(schemaParse.error))
              }
            >
              {busy
                ? '保存中…'
                : prompt
                  ? canEditVersion
                    ? '创建新版本'
                    : '保存元数据'
                  : '创建 Prompt'}
            </button>
          ) : null}
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

function PromptWorkbenchDrawer({
  prompt,
  onClose,
  onCreateVersion,
}: {
  prompt: AiPrompt;
  onClose(): void;
  onCreateVersion(prompt: AiPrompt, version: AiPromptVersion): void;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const qc = useQueryClient();
  const canPublish = permissions.can('ai.prompt.publish');
  const canTestRun = permissions.can('ai.prompt.test-run');
  const canCreateVersion = permissions.can('ai.prompt.version.create');
  const [selectedVersionId, setSelectedVersionId] = useState<string>();
  const [values, setValues] = useState('{}');
  const [routeKey, setRouteKey] = useState('');
  const [live, setLive] = useState(false);
  const [result, setResult] = useState<AiPromptTestResult>();
  const [testInputError, setTestInputError] = useState('');
  const [diffOnly, setDiffOnly] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [publishNotice, setPublishNotice] = useState('');

  const detail = useQuery({
    queryKey: ['ai-prompt', auth.activeContext, prompt.id],
    queryFn: () => getAiPrompt(prompt.id, auth.activeContext),
  });
  const versionsQuery = useQuery({
    queryKey: ['ai-prompt-versions', auth.activeContext, prompt.id],
    queryFn: () => listAiPromptVersions(prompt.id, auth.activeContext),
  });
  const activePrompt = detail.data?.prompt ?? prompt;
  const versions = useMemo(() => {
    const source = versionsQuery.data ?? detail.data?.versions ?? [];
    return [...source].sort(
      (left, right) =>
        Number(right.version ?? 0) - Number(left.version ?? 0) ||
        String(right.createdAt ?? '').localeCompare(
          String(left.createdAt ?? ''),
        ),
    );
  }, [detail.data?.versions, versionsQuery.data]);
  const currentVersion = useMemo(
    () =>
      versions.find(
        (version) => version.version === activePrompt.currentVersion,
      ) ??
      versions.find((version) => version.status === 'published') ??
      versions[0],
    [activePrompt.currentVersion, versions],
  );

  useEffect(() => {
    if (!versions.length) return;
    if (
      selectedVersionId &&
      versions.some((version) => version.id === selectedVersionId)
    ) {
      return;
    }
    setSelectedVersionId(currentVersion?.id ?? versions[0]?.id);
  }, [currentVersion?.id, selectedVersionId, versions]);

  const selectedVersion =
    versions.find((version) => version.id === selectedVersionId) ??
    currentVersion ??
    versions[0];
  const selectedContent = selectedVersion?.content ?? '';
  const selectedSchema = useMemo(
    () => normalizeVersionSchema(selectedVersion, activePrompt),
    [activePrompt, selectedVersion],
  );
  const sampleVariables = useMemo(
    () => buildPromptSampleVariables(selectedContent, selectedSchema),
    [selectedContent, selectedSchema],
  );
  const diff = useMemo(
    () =>
      buildPromptLineDiff(currentVersion?.content ?? '', selectedContent),
    [currentVersion?.content, selectedContent],
  );
  const visibleDiff = diffOnly
    ? diff.filter((line) => line.type !== 'same')
    : diff;
  const addedCount = diff.filter((line) => line.type === 'added').length;
  const removedCount = diff.filter(
    (line) => line.type === 'removed',
  ).length;
  const isCurrentVersion = Boolean(
    selectedVersion &&
      ((currentVersion?.id && selectedVersion.id === currentVersion.id) ||
        (activePrompt.currentVersion !== undefined &&
          selectedVersion.version === activePrompt.currentVersion)),
  );
  const isRollback = Boolean(
    selectedVersion?.version !== undefined &&
      activePrompt.currentVersion !== undefined &&
      selectedVersion.version < activePrompt.currentVersion,
  );
  const publishLabel = isRollback
    ? `回滚并发布 v${selectedVersion?.version}`
    : `发布 v${selectedVersion?.version ?? '—'}`;

  useEffect(() => {
    if (!selectedVersion) return;
    setValues(
      JSON.stringify(
        buildPromptSampleVariables(
          selectedVersion.content ?? '',
          normalizeVersionSchema(selectedVersion, activePrompt),
        ),
        null,
        2,
      ),
    );
    setResult(undefined);
    setTestInputError('');
    setConfirmPublish(false);
    setPublishNotice('');
  }, [selectedVersion?.id]);

  const publish = useMutation({
    mutationFn: (version: number) =>
      publishAiPromptVersion(prompt.id, version, auth.activeContext),
    onSuccess: async (_data, version) => {
      setConfirmPublish(false);
      setPublishNotice(`已发布 v${version}，当前线上版本已更新。`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['ai-prompts'] }),
        qc.invalidateQueries({
          queryKey: ['ai-prompt', auth.activeContext, prompt.id],
        }),
        qc.invalidateQueries({
          queryKey: ['ai-prompt-versions', auth.activeContext, prompt.id],
        }),
      ]);
    },
  });

  const test = useMutation({
    mutationFn: (payload: PromptTestPayload) =>
      testAiPrompt(prompt.id, payload, auth.activeContext),
    onSuccess: (data) => setResult(data),
  });

  const runTest = () => {
    setTestInputError('');
    if (!selectedVersion) {
      setTestInputError('请先选择要测试的 Prompt 版本');
      return;
    }
    if (live && !routeKey.trim()) {
      setTestInputError('真实调用需要填写 Route Key');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(values || '{}');
    } catch {
      setTestInputError('变量必须是有效 JSON 对象');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setTestInputError('变量必须是 JSON 对象');
      return;
    }
    test.mutate({
      content: selectedVersion.content ?? '',
      variables: parsed as Record<string, unknown>,
      dryRun: !live,
      routeKey: live ? routeKey.trim() : undefined,
      promptVersionId: selectedVersion.id,
    });
  };

  const outputText =
    typeof result?.output === 'string'
      ? result.output
      : JSON.stringify(result?.output ?? null, null, 2);
  const resultMode =
    result?.mode === 'dry_run'
      ? 'Dry-run（未调用 Provider）'
      : result?.mode === 'live'
        ? '真实调用'
        : result?.ok === false
          ? '失败'
          : '测试结果';

  return (
    <DrawerFrame
      title="Prompt 工作台"
      subtitle={`${activePrompt.name ?? activePrompt.promptKey} · ${activePrompt.promptKey}`}
      panelClassName="drawer-panel ai-prompt-drawer"
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="Prompt 工作台"
      closeAriaLabel="关闭工作台"
      closeAutoFocus
    >
      <div className="ai-drawer-content ai-prompt-workbench">
        {detail.error ? (
          <div>
            <ErrorBanner error={detail.error} />
            <button
              type="button"
              className="ghost-button"
              onClick={() => void detail.refetch()}
            >
              重试加载详情
            </button>
          </div>
        ) : null}

        <div className="ai-prompt-meta">
          <span
            className={`ai-badge ${
              activePrompt.status === 'active' ||
              activePrompt.status === 'published'
                ? 'success'
                : ''
            }`}
          >
            {statusLabel(activePrompt.status)}
          </span>
          <span>
            当前版本 <strong>v{activePrompt.currentVersion ?? '—'}</strong>
          </span>
          <span>更新时间 {formatDate(activePrompt.updatedAt)}</span>
        </div>
        {activePrompt.description ? (
          <p className="ai-inline-hint">{activePrompt.description}</p>
        ) : null}
        <PromptMetadataSummary prompt={activePrompt} />

        <section>
          <div className="ai-prompt-compare-head">
            <h3>版本历史</h3>
            <span className="ai-inline-hint">
              共 {versions.length} 个版本，点击切换查看
            </span>
          </div>
          {versionsQuery.isError ? (
            <ErrorBanner error={versionsQuery.error} />
          ) : null}
          {versionsQuery.isLoading && !versions.length ? (
            <p className="ai-inline-hint">正在加载版本历史…</p>
          ) : versions.length ? (
            <div className="ai-version-list">
              {versions.map((version) => {
                const selected = selectedVersion?.id === version.id;
                const current =
                  version.id === currentVersion?.id ||
                  version.version === activePrompt.currentVersion;
                return (
                  <button
                    key={version.id}
                    type="button"
                    className={`ai-version-option ${
                      selected ? 'is-active' : ''
                    }`}
                    aria-pressed={selected}
                    onClick={() => setSelectedVersionId(version.id)}
                  >
                    <span className="ai-version-option-main">
                      <strong>v{version.version ?? '—'}</strong>
                      <span
                        className={`ai-badge ${
                          version.status === 'published' ? 'success' : ''
                        }`}
                      >
                        {statusLabel(version.status)}
                      </span>
                      {current ? (
                        <span className="ai-badge">当前发布</span>
                      ) : null}
                    </span>
                    <span className="ai-version-option-meta">
                      {formatDate(version.createdAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="ai-inline-hint">
              暂无版本。具有版本创建权限的成员可以基于模板创建首个版本。
            </p>
          )}
        </section>

        {selectedVersion ? (
          <section>
            <div className="ai-prompt-compare-head">
              <div>
                <h3>
                  查看 v{selectedVersion.version ?? '—'}
                  <span className="ai-badge ai-prompt-heading-badge">
                    {statusLabel(selectedVersion.status)}
                  </span>
                </h3>
                <p className="ai-inline-hint">
                  创建时间 {formatDate(selectedVersion.createdAt)}
                </p>
              </div>
              <div className="ai-publish-actions">
                {canCreateVersion ? (
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => onCreateVersion(activePrompt, selectedVersion)}
                  >
                    基于此版本新建版本
                  </button>
                ) : null}
                {canPublish && !isCurrentVersion ? (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={publish.isPending}
                    onClick={() => setConfirmPublish(true)}
                  >
                    {publishLabel}
                  </button>
                ) : null}
              </div>
            </div>

            {!isCurrentVersion ? (
              <div className="ai-version-notice">
                {isRollback
                  ? `当前线上版本为 v${activePrompt.currentVersion ?? '—'}。回滚并发布 v${selectedVersion.version ?? '—'} 会归档其他版本并恢复该版本内容。`
                  : `当前线上版本为 v${activePrompt.currentVersion ?? '—'}。发布 v${selectedVersion.version ?? '—'} 后将成为新的线上版本，其他版本会归档。`}
              </div>
            ) : null}

            {publishNotice ? (
              <p className="ai-inline-hint" role="status">
                {publishNotice}
              </p>
            ) : null}
            {publish.error ? <ErrorBanner error={publish.error} /> : null}

            {confirmPublish && !isCurrentVersion ? (
              <div className="ai-publish-confirm">
                <div>
                  <strong>
                    {isRollback
                      ? `确认回滚并发布 v${selectedVersion.version ?? '—'}？`
                      : `确认发布 v${selectedVersion.version ?? '—'}？`}
                  </strong>
                  发布后当前线上版本会切换为 v
                  {selectedVersion.version ?? '—'}，其他版本将归档，并记录审计日志。
                </div>
                <div className="ai-publish-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={
                      publish.isPending ||
                      selectedVersion.version === undefined
                    }
                    onClick={() => {
                      if (selectedVersion.version !== undefined) {
                        publish.mutate(selectedVersion.version);
                      }
                    }}
                  >
                    {publish.isPending
                      ? '发布中…'
                      : isRollback
                        ? '确认回滚并发布'
                        : '确认发布'}
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={publish.isPending}
                    onClick={() => setConfirmPublish(false)}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : null}

            <div className="ai-prompt-compare">
              <div className="ai-prompt-editor-panel">
                <div className="ai-prompt-section-head">
                  <h4>内容预览与角色分区</h4>
                  <span className="ai-badge">
                    {extractPromptVariables(selectedContent).length} 个变量
                  </span>
                </div>
                <div className="ai-prompt-preview">
                  <PromptSectionsPreview content={selectedContent} />
                </div>
              </div>

              <div className="ai-prompt-editor-panel">
                <div className="ai-prompt-section-head">
                  <h4>变更预览</h4>
                  <div className="ai-diff-toolbar">
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        checked={diffOnly}
                        onChange={(event) => setDiffOnly(event.target.checked)}
                      />
                      仅显示变更行
                    </label>
                  </div>
                </div>
                {isCurrentVersion ? (
                  <p className="ai-inline-hint">
                    当前选中版本即线上发布版本。
                  </p>
                ) : (
                  <>
                    <p className="ai-inline-hint">
                      当前 v{currentVersion?.version ?? '—'} → 选中 v
                      {selectedVersion.version ?? '—'}：绿色为发布/回滚后新增，红色为移除。
                    </p>
                    <div className="ai-diff-view" aria-label="版本差异">
                      {visibleDiff.length ? (
                        visibleDiff.map((line, index) => (
                          <div
                            key={`${line.type}-${index}-${line.line}`}
                            className={`ai-diff-line is-${line.type}`}
                          >
                            <span className="ai-diff-prefix" aria-hidden="true">
                              {line.type === 'added'
                                ? '+'
                                : line.type === 'removed'
                                  ? '-'
                                  : ' '}
                            </span>
                            <span>{line.line || ' '}</span>
                          </div>
                        ))
                      ) : (
                        <p className="ai-inline-hint ai-prompt-empty-diff">
                          内容与当前发布版本一致，仅版本号或状态不同。
                        </p>
                      )}
                    </div>
                    <div className="ai-diff-summary">
                      <span>新增 {addedCount} 行</span>
                      <span>移除 {removedCount} 行</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="ai-prompt-editor-panel ai-prompt-schema-panel">
              <div className="ai-prompt-section-head">
                <h4>变量 Schema 与检查</h4>
                <span className="ai-badge">
                  {Object.keys(selectedSchema).length} 个声明
                </span>
              </div>
              <VariableSchemaSummary
                content={selectedContent}
                schema={selectedSchema}
              />
              <details className="ai-schema-details">
                <summary>示例变量 JSON</summary>
                <pre className="ai-code">
                  {JSON.stringify(sampleVariables, null, 2)}
                </pre>
              </details>
            </div>
          </section>
        ) : null}

        {canTestRun && selectedVersion ? (
          <section>
            <div className="ai-prompt-compare-head">
              <div>
                <h3>测试运行</h3>
                <p className="ai-inline-hint">
                  默认 Dry-run 只渲染提示词，不调用 Provider、不消耗配额。只有显式启用真实调用并填写 Route Key，才会经过配额预占、模型路由、调用日志与 Usage 对账。
                </p>
              </div>
              <button
                type="button"
                className="ghost-button"
                onClick={() =>
                  setValues(JSON.stringify(sampleVariables, null, 2))
                }
              >
                填充示例变量
              </button>
            </div>
            <div className="ai-prompt-test-grid">
              <label>
                变量 JSON
                <textarea
                  rows={8}
                  className="ai-prompt-textarea"
                  value={values}
                  onChange={(event) => setValues(event.target.value)}
                />
              </label>
              <div
                className={`ai-prompt-editor-panel ai-prompt-test-mode ${
                  live ? 'is-live' : ''
                }`}
              >
                <div className="ai-prompt-test-mode-head">
                  <strong>运行模式</strong>
                  <span
                    className={`ai-run-mode-badge ${
                      live ? 'is-live' : 'is-dry'
                    }`}
                  >
                    {live ? 'Live · 真实调用' : 'Dry-run · 不调用 Provider'}
                  </span>
                </div>
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={live}
                    onChange={(event) => setLive(event.target.checked)}
                  />
                  显式启用真实模型调用
                </label>
                {live ? (
                  <label>
                    Route Key
                    <input
                      required
                      value={routeKey}
                      onChange={(event) => setRouteKey(event.target.value)}
                      placeholder="填写当前 App/Tenant 可用的 routeKey"
                    />
                  </label>
                ) : (
                  <p className="ai-inline-hint">
                    Dry-run 模式不会调用外部模型供应商。
                  </p>
                )}
                <p className="ai-inline-warning">
                  真实调用会占用当前租户配额，并记录调用日志、Token 与成本。
                </p>
              </div>
            </div>
            {testInputError ? (
              <p className="ai-error" role="alert">
                {testInputError}
              </p>
            ) : null}
            {test.error ? <ErrorBanner error={test.error} /> : null}
            <div className="ai-prompt-test-actions">
              <button
                type="button"
                className="primary-button"
                disabled={
                  test.isPending ||
                  !selectedVersion ||
                  (live && !routeKey.trim())
                }
                onClick={runTest}
              >
                {test.isPending
                  ? '测试中…'
                  : live
                    ? '真实调用测试'
                    : 'Dry-run 测试'}
              </button>
              <span className="ai-inline-hint">
                测试版本：v{selectedVersion.version ?? '—'}
              </span>
            </div>

            {result ? (
              <div className="ai-test-result">
                <div className="ai-prompt-compare-head">
                  <h4>测试结果</h4>
                  <span
                    className={`ai-badge ${
                      result.ok === false || result.error
                        ? 'danger'
                        : 'success'
                    }`}
                  >
                    {resultMode}
                  </span>
                </div>
                <div className="ai-kv">
                  <span>缺失变量</span>
                  <strong>{result.missingVariables?.join(', ') || '无'}</strong>
                  <span>未使用变量</span>
                  <strong>{result.unusedVariables?.join(', ') || '无'}</strong>
                  <span>Token</span>
                  <strong>
                    {asText(
                      result.totalTokens ??
                        result.usage?.totalTokens ??
                        (result.usage?.requestTokens ?? 0) +
                          (result.usage?.responseTokens ?? 0),
                    )}
                  </strong>
                  <span>耗时</span>
                  <strong>
                    {result.durationMs === undefined &&
                    result.latencyMs === undefined
                      ? '—'
                      : `${result.durationMs ?? result.latencyMs} ms`}
                  </strong>
                  {result.fallbackUsed ? (
                    <>
                      <span>Fallback</span>
                      <strong>已触发模型回退</strong>
                    </>
                  ) : null}
                  {typeof result.diagnostic === 'string' ? (
                    <>
                      <span>诊断</span>
                      <strong>{result.diagnostic}</strong>
                    </>
                  ) : null}
                </div>
                {result.error || result.errorMessage ? (
                  <p className="ai-error">
                    {String(result.error ?? result.errorMessage)}
                  </p>
                ) : null}
                <h4>Rendered Prompt</h4>
                <pre className="ai-code ai-prompt-output">
                  {result.renderedPrompt ?? '—'}
                </pre>
                <h4>模型输出</h4>
                <pre className="ai-code ai-prompt-output">{outputText}</pre>
                {result.modelAttempts?.length ? (
                  <details className="ai-schema-details">
                    <summary>
                      模型尝试记录（{result.modelAttempts.length}）
                    </summary>
                    <pre className="ai-code">
                      {JSON.stringify(result.modelAttempts, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </DrawerFrame>
  );
}

export function AiPromptsPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const qc = useQueryClient();
  const canCreate =
    permissions.can('ai.prompt.create') &&
    permissions.can('ai.prompt.version.create');
  const canCreateVersion = permissions.can('ai.prompt.version.create');
  const canUpdateMetadata = permissions.can('ai.prompt.update');
  const canTestRun = permissions.can('ai.prompt.test-run');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [tag, setTag] = useState('');
  const [scenarioKey, setScenarioKey] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<
    { prompt?: AiPrompt; baseVersion?: AiPromptVersion } | null | undefined
  >();
  const [selected, setSelected] = useState<AiPrompt>();
  const [saveNotice, setSaveNotice] = useState('');

  const query = useQuery({
    queryKey: [
      'ai-prompts',
      auth.activeContext,
      search,
      status,
      category,
      tag,
      scenarioKey,
      page,
    ],
    queryFn: () =>
      listAiPrompts(auth.activeContext, {
        search: search.trim(),
        status,
        category: category.trim(),
        tag: tag.trim(),
        scenarioKey: scenarioKey.trim(),
        page: String(page),
        pageSize: String(PAGE_SIZE),
      }),
  });

  const save = useMutation<PromptSaveResult, Error, PromptSaveValues>({
    mutationFn: async (values) => {
      if (editing?.prompt) {
        if (canUpdateMetadata && values.metadata) {
          await updateAiPromptMetadata(
            editing.prompt.id,
            values.metadata,
            auth.activeContext,
          );
        }
        if (canCreateVersion) {
          await createAiPromptVersion(
            editing.prompt.id,
            {
              content: values.content,
              variables: values.variableSchema,
            },
            auth.activeContext,
          );
        }
        return {};
      }
      const created = await createAiPrompt(
        {
          promptKey: values.promptKey,
          name: values.name,
          description: values.description,
          ...(values.metadata ?? {}),
        },
        auth.activeContext,
      );
      try {
        await createAiPromptVersion(
          created.id,
          {
            content: values.content,
            variables: values.variableSchema,
          },
          auth.activeContext,
        );
        return { createdPrompt: created };
      } catch (error) {
        return {
          createdPrompt: created,
          initialVersionError: errorText(error),
        };
      }
    },
    onSuccess: (result) => {
      const promptId = result.createdPrompt?.id ?? editing?.prompt?.id;
      if (result.initialVersionError && result.createdPrompt) {
        setEditing({ prompt: result.createdPrompt });
        setSaveNotice(
          `Prompt 已创建，但初始版本保存失败：${result.initialVersionError}。请继续编辑并重试保存版本。`,
        );
        void qc.invalidateQueries({ queryKey: ['ai-prompts'] });
        return;
      }
      setEditing(undefined);
      setSaveNotice('');
      void qc.invalidateQueries({ queryKey: ['ai-prompts'] });
      if (promptId) {
        void qc.invalidateQueries({
          queryKey: ['ai-prompt', auth.activeContext, promptId],
        });
        void qc.invalidateQueries({
          queryKey: ['ai-prompt-versions', auth.activeContext, promptId],
        });
      }
    },
    onError: () => {
      if (!editing?.prompt) return;
      void qc.invalidateQueries({ queryKey: ['ai-prompts'] });
      void qc.invalidateQueries({
        queryKey: ['ai-prompt', auth.activeContext, editing.prompt.id],
      });
    },
  });

  const openCreate = () => {
    save.reset();
    setSaveNotice('');
    setEditing(null);
  };
  const openEdit = (prompt: AiPrompt, baseVersion?: AiPromptVersion) => {
    save.reset();
    setSaveNotice('');
    setSelected(undefined);
    setEditing({ prompt, baseVersion });
  };
  const resetFilters = () => {
    setSearch('');
    setStatus('');
    setCategory('');
    setTag('');
    setScenarioKey('');
    setPage(1);
  };

  const rows = query.data?.items ?? [];
  const categoryOptionMap = new Map<string, string>(
    PROMPT_CATEGORY_OPTIONS.map((option) => [option.value, option.label]),
  );
  for (const row of rows) {
    const value = row.category?.trim();
    if (value && !categoryOptionMap.has(value)) {
      categoryOptionMap.set(value, value);
    }
  }
  const categoryOptions = Array.from(
    categoryOptionMap,
    ([value, label]) => ({ value, label }),
  );
  const tagOptions = Array.from(
    new Set(
      rows.flatMap((row) =>
        Array.isArray(row.tags)
          ? row.tags.filter(
              (value): value is string =>
                typeof value === 'string' && Boolean(value.trim()),
            )
          : [],
      ),
    ),
  );
  const scenarioKeyOptions = Array.from(
    new Set(
      rows.flatMap((row) =>
        Array.isArray(row.applicableScenarioKeys)
          ? row.applicableScenarioKeys.filter(
              (value): value is string =>
                typeof value === 'string' && Boolean(value.trim()),
            )
          : [],
      ),
    ),
  );
  const hasActiveFilters = Boolean(
    search.trim() || status || category || tag.trim() || scenarioKey.trim(),
  );

  return (
    <Page
      title="Prompt 工作台"
      description="管理 Prompt 版本、变量 Schema、角色分区、版本差异与安全测试。"
      right={
        canCreate ? (
          <button
            type="button"
            className="primary-button"
            onClick={openCreate}
          >
            新建 Prompt
          </button>
        ) : undefined
      }
    >
      <section className="panel ai-prompts-panel">
        <div className="ai-toolbar ai-prompt-toolbar">
          <input
            aria-label="搜索 Prompt"
            placeholder="搜索名称、Prompt Key 或描述"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          <label className="ai-prompt-filter-field">
            <span>状态</span>
            <select
              aria-label="状态筛选"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部状态</option>
              <option value="active">启用</option>
              <option value="inactive">停用</option>
              <option value="disabled">禁用</option>
              <option value="archived">已归档</option>
            </select>
          </label>
          <label className="ai-prompt-filter-field">
            <span>分类</span>
            <select
              aria-label="分类筛选"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部分类</option>
              {categoryOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ai-prompt-filter-field">
            <span>标签</span>
            <input
              aria-label="标签筛选"
              list="ai-prompt-tag-filter-options"
              placeholder="如 rag"
              value={tag}
              onChange={(event) => {
                setTag(event.target.value);
                setPage(1);
              }}
            />
            <datalist id="ai-prompt-tag-filter-options">
              {tagOptions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
          <label className="ai-prompt-filter-field">
            <span>适用场景</span>
            <input
              aria-label="适用场景筛选"
              list="ai-prompt-scenario-filter-options"
              placeholder="场景 Key"
              value={scenarioKey}
              onChange={(event) => {
                setScenarioKey(event.target.value);
                setPage(1);
              }}
            />
            <datalist id="ai-prompt-scenario-filter-options">
              {scenarioKeyOptions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
          <div className="ai-prompt-toolbar-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={!hasActiveFilters}
              onClick={resetFilters}
            >
              重置筛选
            </button>
          </div>
        </div>

        {query.error ? (
          <>
            <ErrorBanner error={query.error} />
            <button
              type="button"
              className="ghost-button"
              onClick={() => void query.refetch()}
            >
              重试
            </button>
          </>
        ) : null}
        {query.isLoading ? (
          <div className="empty-state">正在加载 Prompt…</div>
        ) : rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Prompt</th>
                  <th>分类与上下文</th>
                  <th>状态</th>
                  <th>当前版本</th>
                  <th>更新时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.name ?? row.promptKey}</strong>
                      <small className="ai-subline">{row.promptKey}</small>
                      {row.description ? (
                        <small className="ai-subline">
                          {row.description}
                        </small>
                      ) : null}
                    </td>
                    <td>
                      <PromptMetadataSummary prompt={row} />
                    </td>
                    <td>
                      <span
                        className={`ai-badge ${
                          row.status === 'published' ||
                          row.status === 'active'
                            ? 'success'
                            : ''
                        }`}
                      >
                        {statusLabel(row.status)}
                      </span>
                    </td>
                    <td>v{row.currentVersion ?? '—'}</td>
                    <td>{formatDate(row.updatedAt)}</td>
                    <td>
                      <div className="table-actions">
                        <button
                          type="button"
                          onClick={() => setSelected(row)}
                        >
                          {canTestRun ? '版本 / 测试' : '版本历史'}
                        </button>
                        {canCreateVersion || canUpdateMetadata ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                          >
                            {canCreateVersion ? '编辑新版本' : '编辑元数据'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            {hasActiveFilters
              ? '当前筛选条件下没有 Prompt。'
              : canCreate
                ? '暂无 Prompt。可以创建第一条 Prompt。'
                : '暂无 Prompt。'}
          </div>
        )}
        <PaginationBar
          page={query.data?.page ?? page}
          pageSize={query.data?.pageSize ?? PAGE_SIZE}
          itemCount={rows.length}
          total={query.data?.total}
          showCount
          disablePrev={page <= 1}
          disableNext={
            query.data?.hasMore === false ||
            (query.data?.total !== undefined &&
              page * PAGE_SIZE >= query.data.total)
          }
          onPageChange={setPage}
        />
      </section>

      {editing !== undefined ? (
        <PromptEditor
          prompt={editing?.prompt}
          initialVersion={editing?.baseVersion}
          onClose={() => setEditing(undefined)}
          onSave={(values) => save.mutate(values)}
          busy={save.isPending}
        />
      ) : null}
      {saveNotice ? (
        <div className="panel">
          <p className="ai-inline-warning" role="status">
            {saveNotice}
          </p>
        </div>
      ) : null}
      {save.error ? (
        <div className="panel">
          <ErrorBanner error={save.error} />
        </div>
      ) : null}
      {selected ? (
        <PromptWorkbenchDrawer
          prompt={selected}
          onClose={() => setSelected(undefined)}
          onCreateVersion={openEdit}
        />
      ) : null}
    </Page>
  );
}
