import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Braces,
  Copy,
  Edit3,
  FlaskConical,
  Image as ImageIcon,
  LoaderCircle,
  Play,
  Plus,
  Power,
  Search,
  Sparkles,
  Video,
  Workflow,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { listAiPrompts } from '../../api/modules/ai';
import {
  archiveScenario,
  createScenario,
  duplicateScenario,
  listScenarios,
  offlineScenario,
  publishScenario,
  testRunScenario,
  updateScenario,
} from '../../api/modules/scenarios';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { ActiveContext } from '../../types';
import type { AiModelSelectionAttempt } from '../../types/ai';
import {
  AiScenario,
  ScenarioDriverMode,
  ScenarioInput,
  ScenarioOutputType,
  ScenarioStatus,
  ScenarioSubFeature,
  ScenarioTestRunInput,
  ScenarioTestRunResponse,
  ScenarioUpdateInput,
} from '../../types/scenario';
import './aiRuntime.css';
import './ai-ios.css';

const PAGE_SIZE = 18;
const statusLabels: Record<ScenarioStatus, string> = {
  draft: '草稿',
  published: '已上线',
  offline: '已下线',
  archived: '已归档',
};
const driverLabels: Record<ScenarioDriverMode, string> = {
  workflow: 'Workflow Studio',
  prompt: 'Prompt 直调',
  native: '原生代码',
};
const outputLabels: Record<ScenarioOutputType, string> = {
  text: '文本',
  json: 'JSON',
  image: '图片',
  video: '视频',
  audio: '音频',
};
const testRunStatusLabels: Record<string, string> = {
  succeeded: '执行成功',
  failed: '执行失败',
  blocked: '已拦截',
  queued: '已进入队列',
  running: '执行中',
  cancelled: '已取消',
  timed_out: '已超时',
  rejected: '配额拒绝',
};

function testRunStatusClass(status: string) {
  if (status === 'succeeded') return 'is-success';
  if (
    status === 'failed' ||
    status === 'timed_out' ||
    status === 'rejected'
  ) {
    return 'is-failed';
  }
  if (status === 'blocked') return 'is-blocked';
  return 'is-pending';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function formatResultValue(value: unknown) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function generateIdempotencyKey() {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `scenario-${random}`;
}

function formatTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function ScenarioIcon({ name }: { name?: string | null }) {
  const icons = {
    workflow: Workflow,
    image: ImageIcon,
    video: Video,
    audio: AudioLines,
    json: Braces,
    search: Search,
    sparkles: Sparkles,
  };
  const Icon = icons[name as keyof typeof icons] ?? Sparkles;
  return <Icon size={20} aria-hidden="true" />;
}

function parseObject(text: string, label: string) {
  if (!text.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} 不是合法的 JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}必须是 JSON 对象`);
  }
  return parsed as Record<string, unknown>;
}

function parseSubFeatures(text: string) {
  if (!text.trim()) return undefined;
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error('二级功能必须是 JSON 数组');
  }
  return parsed as ScenarioSubFeature[];
}

interface ScenarioDrawerProps {
  item?: AiScenario;
  saving: boolean;
  error: unknown;
  promptKeys: string[];
  onClose(): void;
  onSubmit(input: ScenarioInput | ScenarioUpdateInput): void;
}

function ScenarioDrawer({
  item,
  saving,
  error,
  promptKeys,
  onClose,
  onSubmit,
}: ScenarioDrawerProps) {
  const auth = useAuth();
  const [scenarioKey, setScenarioKey] = useState(item?.scenarioKey ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [icon, setIcon] = useState(item?.icon ?? 'sparkles');
  const [groupKey, setGroupKey] = useState(item?.groupKey ?? 'general');
  const [driverMode, setDriverMode] = useState<ScenarioDriverMode>(
    item?.driverMode ?? 'prompt',
  );
  const [targetKey, setTargetKey] = useState(item?.targetKey ?? '');
  const [targetVersion, setTargetVersion] = useState(
    item?.targetVersion ? String(item.targetVersion) : '',
  );
  const [outputType, setOutputType] = useState<ScenarioOutputType>(
    item?.outputType ?? 'text',
  );
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const [scope, setScope] = useState<'app' | 'tenant'>(
    item?.tenantId || (!item && auth.activeContext?.tenantId)
      ? 'tenant'
      : 'app',
  );
  const [tenantId, setTenantId] = useState(
    item?.tenantId ?? auth.activeContext?.tenantId ?? '',
  );
  const [guardsText, setGuardsText] = useState(
    item?.guards && Object.keys(item.guards).length
      ? JSON.stringify(item.guards, null, 2)
      : '',
  );
  const [subFeaturesText, setSubFeaturesText] = useState(
    item?.subFeatures?.length
      ? JSON.stringify(item.subFeatures, null, 2)
      : '',
  );
  const [touched, setTouched] = useState(false);
  const [jsonError, setJsonError] = useState<string>();

  const keyError =
    !item &&
    (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(scenarioKey.trim()) ||
      scenarioKey.trim().length < 2)
      ? 'Key 需以字母或数字开头，仅含字母、数字、点、下划线和短横线。'
      : undefined;
  const nameError =
    !name.trim() || name.length > 120 ? '名称需为 1 至 120 个字符。' : undefined;
  const targetError =
    driverMode !== 'native' && !targetKey.trim()
      ? 'Prompt 与 Workflow 模式必须绑定目标 Key。'
      : undefined;
  const tenantError =
    scope === 'tenant' && !tenantId.trim()
      ? '租户级场景必须填写租户 ID。'
      : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    setJsonError(undefined);
    if (keyError || nameError || targetError || tenantError) return;
    try {
      const common = {
        name: name.trim(),
        description: description.trim() || undefined,
        icon: icon.trim() || undefined,
        groupKey: groupKey.trim() || 'general',
        driverMode,
        targetKey: targetKey.trim() || undefined,
        targetVersion: targetVersion ? Number(targetVersion) : undefined,
        outputType,
        sortOrder: Number(sortOrder) || 0,
        guards: parseObject(guardsText, '运行护栏'),
        subFeatures: parseSubFeatures(subFeaturesText),
      };
      if (item) {
        onSubmit(common);
        return;
      }
      onSubmit({
        ...common,
        scenarioKey: scenarioKey.trim(),
        tenantId: scope === 'tenant' ? tenantId.trim() : undefined,
      });
    } catch (parseError) {
      setJsonError(
        parseError instanceof Error ? parseError.message : 'JSON 配置不正确',
      );
    }
  }

  return (
    <DrawerFrame
      title={item ? '编辑 AI 场景' : '新建 AI 场景'}
      subtitle="场景目录将运营配置与底层 Prompt、工作流或原生能力解耦。"
      panelClassName="drawer-panel scenario-drawer"
      role="dialog"
      ariaModal
      ariaLabel={item ? '编辑 AI 场景' : '新建 AI 场景'}
      closeAriaLabel="关闭场景编辑器"
      closeDisabled={saving}
      closeAutoFocus
      onEscape={saving ? undefined : onClose}
      onClose={onClose}
    >
      <form className="scenario-form" onSubmit={submit}>
        <div className="scenario-form-grid">
          <label>
            场景 Key {item ? '' : '*'}
            <input
              value={scenarioKey}
              disabled={Boolean(item) || saving}
              placeholder="customer-summary"
              onChange={(event) => setScenarioKey(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && keyError ? (
              <span className="field-error">{keyError}</span>
            ) : null}
          </label>
          <label>
            展示名称 *
            <input
              value={name}
              maxLength={120}
              disabled={saving}
              placeholder="客户会话总结"
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && nameError ? (
              <span className="field-error">{nameError}</span>
            ) : null}
          </label>
          <label>
            分组
            <input
              value={groupKey}
              maxLength={80}
              disabled={saving}
              placeholder="customer-service"
              onChange={(event) => setGroupKey(event.target.value)}
            />
          </label>
          <label>
            图标 Key
            <input
              value={icon}
              maxLength={80}
              disabled={saving}
              placeholder="sparkles"
              onChange={(event) => setIcon(event.target.value)}
            />
          </label>
          {!item ? (
            <>
              <label>
                作用域
                <select
                  value={scope}
                  disabled={saving}
                  onChange={(event) =>
                    setScope(event.target.value as 'app' | 'tenant')
                  }
                >
                  <option value="app">App 级共享</option>
                  <option value="tenant">租户级</option>
                </select>
              </label>
              <label>
                租户 ID
                <input
                  value={tenantId}
                  disabled={saving || scope === 'app'}
                  placeholder="选择租户级时填写"
                  onChange={(event) => setTenantId(event.target.value)}
                  onBlur={() => setTouched(true)}
                />
                {touched && tenantError ? (
                  <span className="field-error">{tenantError}</span>
                ) : null}
              </label>
            </>
          ) : null}
          <label>
            驱动模式
            <select
              value={driverMode}
              disabled={saving}
              onChange={(event) =>
                setDriverMode(event.target.value as ScenarioDriverMode)
              }
            >
              <option value="prompt">Prompt 直调</option>
              <option value="workflow">Workflow Studio</option>
              <option value="native">原生代码</option>
            </select>
          </label>
          <label>
            绑定目标
            {driverMode === 'prompt' && promptKeys.length ? (
              <select
                value={targetKey}
                disabled={saving}
                onChange={(event) => setTargetKey(event.target.value)}
                onBlur={() => setTouched(true)}
              >
                <option value="">请选择 Prompt</option>
                {promptKeys.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={targetKey}
                disabled={saving}
                placeholder={
                  driverMode === 'workflow'
                    ? 'workflow-key'
                    : driverMode === 'native'
                      ? '可选：原生处理器 Key'
                      : 'prompt-key'
                }
                onChange={(event) => setTargetKey(event.target.value)}
                onBlur={() => setTouched(true)}
              />
            )}
            {touched && targetError ? (
              <span className="field-error">{targetError}</span>
            ) : null}
          </label>
          <label>
            目标版本
            <input
              type="number"
              min="1"
              value={targetVersion}
              disabled={saving}
              placeholder="跟随已发布版本"
              onChange={(event) => setTargetVersion(event.target.value)}
            />
          </label>
          <label>
            输出类型
            <select
              value={outputType}
              disabled={saving}
              onChange={(event) =>
                setOutputType(event.target.value as ScenarioOutputType)
              }
            >
              {Object.entries(outputLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            排序权重
            <input
              type="number"
              value={sortOrder}
              disabled={saving}
              onChange={(event) => setSortOrder(event.target.value)}
            />
          </label>
        </div>
        <label>
          场景说明
          <textarea
            rows={3}
            value={description}
            maxLength={1000}
            disabled={saving}
            placeholder="说明面向的用户、输入输出和运营边界"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label>
          运行护栏 JSON
          <textarea
            className="code-textarea"
            rows={5}
            value={guardsText}
            disabled={saving}
            placeholder={'{\n  "maxInputChars": 4000,\n  "maxOutputTokens": 1200\n}'}
            onChange={(event) => setGuardsText(event.target.value)}
          />
        </label>
        <label>
          二级功能 JSON
          <textarea
            className="code-textarea"
            rows={7}
            value={subFeaturesText}
            disabled={saving}
            placeholder={
              '[\n  {\n    "key": "brief",\n    "name": "精简摘要",\n    "enabled": true\n  }\n]'
            }
            onChange={(event) => setSubFeaturesText(event.target.value)}
          />
          <span className="field-help">
            最多 20 项。每项至少包含 key 与 name，可在同一场景下暴露子入口。
          </span>
        </label>
        {jsonError ? <p className="field-error">{jsonError}</p> : null}
        {error ? <ErrorBanner error={error} /> : null}
        <div className="drawer-actions">
          <button
            type="submit"
            className="primary-button"
            disabled={
              saving ||
              Boolean(keyError || nameError || targetError || tenantError)
            }
          >
            {saving ? '保存中…' : item ? '保存修改' : '创建草稿'}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

function ScenarioTestRunResultView({
  response,
}: {
  response: ScenarioTestRunResponse;
}) {
  const result = asRecord(response.result);
  const status = response.status || String(result.status ?? 'unknown');
  const statusLabel = testRunStatusLabels[status] ?? status;
  const fallbackUsed =
    typeof result.fallbackUsed === 'boolean'
      ? result.fallbackUsed
      : typeof response.fallbackUsed === 'boolean'
        ? response.fallbackUsed
        : undefined;
  const rawAttempts = result.modelAttempts ?? response.modelAttempts;
  const modelAttempts = Array.isArray(rawAttempts)
    ? (rawAttempts as AiModelSelectionAttempt[])
    : undefined;
  const runId =
    response.driverMode === 'workflow'
      ? String(result.runId ?? result.id ?? response.runId ?? '')
      : '';
  const errorCode =
    typeof result.errorCode === 'string' && result.errorCode
      ? result.errorCode
      : undefined;
  const errorMessage =
    typeof result.errorMessage === 'string' && result.errorMessage
      ? result.errorMessage
      : typeof result.error === 'string' && result.error
        ? result.error
        : typeof response.error === 'string' && response.error
          ? response.error
          : undefined;
  const diagnostic =
    typeof result.diagnostic === 'string' && result.diagnostic
      ? result.diagnostic
      : undefined;
  const hasFailure =
    status === 'failed' ||
    status === 'timed_out' ||
    status === 'rejected' ||
    result.ok === false ||
    Boolean(errorCode || errorMessage);
  const diagnosticText =
    diagnostic && diagnostic !== errorMessage ? diagnostic : undefined;
  const hasOutput =
    Object.hasOwn(result, 'output') || Object.hasOwn(response, 'output');
  const outputValue = Object.hasOwn(result, 'output')
    ? result.output
    : response.output;
  const hasFinalOutput =
    Object.hasOwn(result, 'finalOutput') ||
    Object.hasOwn(response, 'finalOutput');
  const finalOutputValue = Object.hasOwn(result, 'finalOutput')
    ? result.finalOutput
    : response.finalOutput;
  const mode = typeof result.mode === 'string' ? result.mode : undefined;
  const latencyMs =
    typeof result.latencyMs === 'number' ? result.latencyMs : undefined;
  const providerKey =
    typeof result.providerKey === 'string' && result.providerKey
      ? result.providerKey
      : undefined;
  const modelKey =
    typeof result.modelKey === 'string' && result.modelKey
      ? result.modelKey
      : undefined;
  const routeKey =
    typeof response.routeKey === 'string' && response.routeKey
      ? response.routeKey
      : typeof result.routeKey === 'string' && result.routeKey
        ? result.routeKey
        : undefined;
  const usage = asRecord(result.usage);
  const totalTokens =
    typeof usage.totalTokens === 'number' ? usage.totalTokens : undefined;
  const targetVersion =
    typeof response.targetVersion === 'number'
      ? response.targetVersion
      : typeof result.version === 'number'
        ? result.version
        : undefined;

  return (
    <section className="scenario-test-result" aria-label="场景试运行结果">
      <div className="scenario-test-result-head">
        <div>
          <span className="scenario-test-eyebrow">最近一次试运行</span>
          <strong>{response.scenarioKey}</strong>
        </div>
        <span className={`scenario-test-status ${testRunStatusClass(status)}`}>
          {statusLabel}
        </span>
      </div>
      <dl className="scenario-test-meta">
        <div>
          <dt>驱动模式</dt>
          <dd>{driverLabels[response.driverMode] ?? response.driverMode}</dd>
        </div>
        {targetVersion !== undefined ? (
          <div>
            <dt>版本</dt>
            <dd>v{targetVersion}</dd>
          </div>
        ) : null}
        {routeKey ? (
          <div>
            <dt>Route Key</dt>
            <dd>
              <code>{routeKey}</code>
            </dd>
          </div>
        ) : null}
        {mode ? (
          <div>
            <dt>运行模式</dt>
            <dd>{mode === 'live' ? '真实调用' : mode === 'dry_run' ? '预检' : mode}</dd>
          </div>
        ) : null}
        {latencyMs !== undefined ? (
          <div>
            <dt>耗时</dt>
            <dd>{latencyMs} ms</dd>
          </div>
        ) : null}
        {providerKey || modelKey ? (
          <div>
            <dt>Provider / Model</dt>
            <dd>
              {[providerKey, modelKey].filter(Boolean).join(' / ') || '—'}
            </dd>
          </div>
        ) : null}
        {totalTokens !== undefined ? (
          <div>
            <dt>总 Token</dt>
            <dd>{totalTokens}</dd>
          </div>
        ) : null}
        {fallbackUsed !== undefined ? (
          <div>
            <dt>模型回退</dt>
            <dd>
              <span
                className={
                  fallbackUsed
                    ? 'scenario-test-fallback is-used'
                    : 'scenario-test-fallback is-not-used'
                }
              >
                {fallbackUsed ? '已使用回退模型' : '未使用回退'}
              </span>
            </dd>
          </div>
        ) : null}
      </dl>
      {runId ? (
        <div className="scenario-test-run-notice" role="status">
          <strong>已提交到 Workflow Studio</strong>
          <p>
            运行 ID：<code>{runId}</code>。请前往 Workflow Studio
            查看执行进度和节点结果。
          </p>
        </div>
      ) : null}
      {hasFailure || diagnosticText ? (
        <div
          className={
            hasFailure ? 'scenario-test-error' : 'scenario-test-run-notice'
          }
        >
          <strong>{hasFailure ? '错误信息' : '执行诊断'}</strong>
          {hasFailure && errorCode ? <code>{errorCode}</code> : null}
          {hasFailure && errorMessage ? <p>{errorMessage}</p> : null}
          {diagnosticText ? <p>{diagnosticText}</p> : null}
        </div>
      ) : null}
      {modelAttempts ? (
        <div className="scenario-test-section">
          <h4>模型尝试（{modelAttempts.length}）</h4>
          {modelAttempts.length ? (
            <ol className="scenario-test-attempts">
              {modelAttempts.map((attempt, index) => {
                const attemptStatus =
                  attempt.status === 'succeeded'
                    ? '成功'
                    : attempt.status === 'failed'
                      ? '失败'
                      : String(attempt.status ?? '未知');
                const attemptDetails = [
                  typeof attempt.providerKey === 'string'
                    ? attempt.providerKey
                    : null,
                  typeof attempt.errorCode === 'string'
                    ? attempt.errorCode
                    : null,
                  attempt.httpStatus !== null &&
                  attempt.httpStatus !== undefined
                    ? `HTTP ${attempt.httpStatus}`
                    : null,
                  attempt.retryable ? '可重试' : null,
                ].filter((item): item is string => Boolean(item));
                return (
                  <li key={`${String(attempt.modelId ?? 'model')}-${index}`}>
                    <span
                      className={`scenario-test-attempt-status is-${String(attempt.status ?? 'unknown')}`}
                    >
                      {attemptStatus}
                    </span>
                    <div>
                      <strong>
                        {String(
                          attempt.modelKey ?? attempt.modelId ?? '未知模型',
                        )}
                      </strong>
                      <code>{String(attempt.modelId ?? '—')}</code>
                      <small>
                        {attemptDetails.join(' · ') || '无附加诊断'}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="scenario-test-muted">本次运行未发起模型尝试。</p>
          )}
        </div>
      ) : null}
      {hasOutput ? (
        <div className="scenario-test-section">
          <h4>Output</h4>
          <pre className="scenario-test-output">
            {formatResultValue(outputValue)}
          </pre>
        </div>
      ) : null}
      {hasFinalOutput ? (
        <div className="scenario-test-section">
          <h4>Final Output</h4>
          <pre className="scenario-test-output">
            {formatResultValue(finalOutputValue)}
          </pre>
        </div>
      ) : null}
      {typeof result.renderedPrompt === 'string' &&
      result.renderedPrompt ? (
        <details className="scenario-test-rendered">
          <summary>查看渲染后的 Prompt</summary>
          <pre className="scenario-test-output">
            {result.renderedPrompt}
          </pre>
        </details>
      ) : null}
    </section>
  );
}

function ScenarioTestRunDrawer({
  item,
  context,
  onClose,
}: {
  item: AiScenario;
  context?: ActiveContext;
  onClose(): void;
}) {
  const guardRouteKey =
    typeof item.guards?.routeKey === 'string' ? item.guards.routeKey : '';
  const [inputText, setInputText] = useState('');
  const [variablesText, setVariablesText] = useState('');
  const [routeKey, setRouteKey] = useState(guardRouteKey);
  const [text, setText] = useState('');
  const [version, setVersion] = useState(
    item.targetVersion ? String(item.targetVersion) : '',
  );
  const [tenantId, setTenantId] = useState(
    item.tenantId ?? context?.tenantId ?? '',
  );
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [touched, setTouched] = useState(false);
  const [jsonError, setJsonError] = useState<string>();
  const mutation = useMutation({
    mutationFn: (input: ScenarioTestRunInput) =>
      testRunScenario(item.id, input, context),
  });
  const normalizedIdempotencyKey = idempotencyKey.trim();
  const idempotencyKeyError =
    normalizedIdempotencyKey &&
    !/^[A-Za-z0-9._:-]{8,128}$/.test(normalizedIdempotencyKey)
      ? '幂等键需为 8 至 128 位字母、数字或 . _ : - 字符。'
      : undefined;
  const normalizedVersion = version.trim();
  const parsedVersion = normalizedVersion
    ? Number(normalizedVersion)
    : undefined;
  const versionError =
    normalizedVersion &&
    (parsedVersion === undefined ||
      !Number.isInteger(parsedVersion) ||
      parsedVersion < 1)
      ? '版本号必须是大于等于 1 的整数。'
      : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    setJsonError(undefined);
    if (idempotencyKeyError || versionError) return;
    let input: Record<string, unknown> | undefined;
    let variables: Record<string, unknown> | undefined;
    try {
      input = parseObject(inputText, 'Input');
      variables = parseObject(variablesText, 'Variables');
    } catch (parseError) {
      setJsonError(
        parseError instanceof Error ? parseError.message : 'JSON 配置不正确',
      );
      return;
    }
    const payload: ScenarioTestRunInput = {
      ...(input ? { input } : {}),
      ...(variables ? { variables } : {}),
      ...(routeKey.trim() ? { routeKey: routeKey.trim() } : {}),
      ...(text.trim() ? { text } : {}),
      ...(parsedVersion !== undefined ? { version: parsedVersion } : {}),
      ...(tenantId.trim() ? { tenantId: tenantId.trim() } : {}),
      idempotencyKey: normalizedIdempotencyKey || generateIdempotencyKey(),
    };
    mutation.mutate(payload);
  }

  const inputPlaceholder =
    item.driverMode === 'workflow'
      ? '{\n  "query": "演示问题"\n}'
      : item.driverMode === 'prompt'
        ? '{\n  "question": "演示问题"\n}'
        : '{}';

  return (
    <DrawerFrame
      title={`试运行 · ${item.name}`}
      subtitle={`${driverLabels[item.driverMode]} · ${item.scenarioKey}${
        item.targetKey ? ` → ${item.targetKey}` : ''
      }`}
      panelClassName="drawer-panel scenario-drawer scenario-test-run-drawer"
      role="dialog"
      ariaModal
      ariaLabel={`试运行 ${item.name}`}
      closeAriaLabel="关闭场景试运行"
      closeDisabled={mutation.isPending}
      closeAutoFocus
      onEscape={mutation.isPending ? undefined : onClose}
      onClose={onClose}
    >
      <form className="scenario-form scenario-test-form" onSubmit={submit}>
        {item.driverMode === 'native' ? (
          <div className="scenario-test-hint">
            原生代码场景需要已注册的 Runner，后端未配置时会返回执行错误。
          </div>
        ) : null}
        <div className="scenario-test-grid">
          <label className="scenario-test-wide">
            Input JSON（可选）
            <textarea
              className="code-textarea"
              rows={6}
              value={inputText}
              disabled={mutation.isPending}
              placeholder={inputPlaceholder}
              onChange={(event) => {
                setInputText(event.target.value);
                setJsonError(undefined);
              }}
            />
            <span className="field-help">
              必须是 JSON 对象。Workflow 场景作为运行输入；Prompt
              场景在未填 Variables 时作为模板变量。
            </span>
          </label>
          <label className="scenario-test-wide">
            Variables JSON（可选）
            <textarea
              className="code-textarea"
              rows={5}
              value={variablesText}
              disabled={mutation.isPending}
              placeholder={'{\n  "question": "演示问题"\n}'}
              onChange={(event) => {
                setVariablesText(event.target.value);
                setJsonError(undefined);
              }}
            />
            <span className="field-help">
              Prompt 场景模板变量，留空时回退使用 Input JSON。
            </span>
          </label>
          <label>
            Route Key
            <input
              value={routeKey}
              maxLength={120}
              disabled={mutation.isPending}
              placeholder="留空时使用场景护栏中的 routeKey"
              onChange={(event) => setRouteKey(event.target.value)}
            />
          </label>
          <label>
            版本（可选）
            <input
              type="number"
              min="1"
              step="1"
              value={version}
              disabled={mutation.isPending}
              placeholder="跟随场景目标版本"
              onChange={(event) => setVersion(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && versionError ? (
              <span className="field-error">{versionError}</span>
            ) : null}
          </label>
          <label>
            Tenant ID（可选）
            <input
              value={tenantId}
              disabled={mutation.isPending}
              placeholder="App 级场景可填写目标租户 ID"
              onChange={(event) => setTenantId(event.target.value)}
            />
            <span className="field-help">
              App 级场景可填写；租户级场景默认使用场景所属租户。
            </span>
          </label>
          <label>
            Idempotency Key（可选）
            <input
              value={idempotencyKey}
              maxLength={128}
              disabled={mutation.isPending}
              placeholder="留空时自动生成"
              onChange={(event) => setIdempotencyKey(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && idempotencyKeyError ? (
              <span className="field-error">{idempotencyKeyError}</span>
            ) : null}
            <span className="field-help">
              8–128 位字母、数字或 . _ : -；相同 Key 可复用幂等结果。
            </span>
          </label>
          <label className="scenario-test-wide">
            Text（可选）
            <textarea
              rows={3}
              maxLength={20000}
              value={text}
              disabled={mutation.isPending}
              placeholder="附加文本输入；Prompt 场景会追加到渲染后的 Prompt。"
              onChange={(event) => setText(event.target.value)}
            />
          </label>
        </div>
        {jsonError ? <p className="field-error">{jsonError}</p> : null}
        {mutation.error ? <ErrorBanner error={mutation.error} /> : null}
        {mutation.isPending ? (
          <div className="scenario-test-loading" role="status">
            <LoaderCircle size={18} className="ai-runtime-spin" />
            正在执行场景试运行…
          </div>
        ) : null}
        {mutation.data && !mutation.isPending && !mutation.error ? (
          <ScenarioTestRunResultView response={mutation.data} />
        ) : null}
        <div className="drawer-actions">
          <button
            type="submit"
            className="primary-button"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? '试运行中…' : '开始试运行'}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            关闭
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

function ScenarioCard({
  item,
  pending,
  onEdit,
  onTestRun,
  onPublish,
  onOffline,
  onArchive,
  onDuplicate,
  onMove,
  canCreate,
  canUpdate,
  canPublish,
  canTestRun,
}: {
  item: AiScenario;
  pending: boolean;
  onEdit(): void;
  onTestRun(): void;
  onPublish(): void;
  onOffline(): void;
  onArchive(): void;
  onDuplicate(): void;
  onMove(direction: -1 | 1): void;
  canCreate: boolean;
  canUpdate: boolean;
  canPublish: boolean;
  canTestRun: boolean;
}) {
  const editable = item.status === 'draft' || item.status === 'offline';
  const hasActions =
    canUpdate ||
    canCreate ||
    (canTestRun && item.status !== 'archived') ||
    (canPublish && item.status !== 'archived');
  return (
    <article className={`scenario-card scenario-${item.status}`}>
      <div className="scenario-card-top">
        <span className="scenario-icon" aria-hidden="true">
          <ScenarioIcon name={item.icon} />
        </span>
        <div>
          <strong>{item.name}</strong>
          <code>{item.scenarioKey}</code>
        </div>
        <span className={`status-pill status-${item.status}`}>
          {statusLabels[item.status]}
        </span>
      </div>
      <p>{item.description || '尚未填写场景说明。'}</p>
      <dl className="scenario-meta">
        <div>
          <dt>作用域</dt>
          <dd>{item.scope === 'tenant' ? item.tenant?.name ?? '租户级' : 'App 共享'}</dd>
        </div>
        <div>
          <dt>驱动</dt>
          <dd>
            {item.driverMode
              ? (driverLabels[item.driverMode] ?? item.driverMode)
              : '未配置'}
          </dd>
        </div>
        <div>
          <dt>绑定</dt>
          <dd>{item.targetKey || '原生处理器'}</dd>
        </div>
        <div>
          <dt>输出</dt>
          <dd>
            {item.outputType
              ? (outputLabels[item.outputType] ?? item.outputType)
              : '未配置'}
          </dd>
        </div>
        <div>
          <dt>子功能</dt>
          <dd>{item.subFeatures?.length ?? 0}</dd>
        </div>
        <div>
          <dt>更新</dt>
          <dd>{formatTime(item.updatedAt)}</dd>
        </div>
      </dl>
      {hasActions ? (
        <div className="scenario-card-actions">
          {canUpdate ? (
            <button
              type="button"
              className="ghost-button"
              disabled={!editable || pending}
              onClick={onEdit}
            >
              <Edit3 size={15} /> 编辑
            </button>
          ) : null}
          {canTestRun && item.status !== 'archived' ? (
            <button
              type="button"
              className="ghost-button"
              disabled={pending}
              onClick={onTestRun}
            >
              <FlaskConical size={15} /> 试运行
            </button>
          ) : null}
          {canPublish && item.status === 'published' ? (
            <button
              type="button"
              className="ghost-button"
              disabled={pending}
              onClick={onOffline}
            >
              <Power size={15} /> 下线
            </button>
          ) : canPublish && item.status !== 'archived' ? (
            <button
              type="button"
              className="primary-button"
              disabled={pending}
              onClick={onPublish}
            >
              <Play size={15} /> 上线
            </button>
          ) : null}
          {canCreate ? (
            <button
              type="button"
              className="icon-button"
              aria-label="复制场景"
              disabled={pending}
              onClick={onDuplicate}
            >
              <Copy size={16} />
            </button>
          ) : null}
          {canUpdate ? (
            <>
              <button
                type="button"
                className="icon-button"
                aria-label="提高排序"
                disabled={pending}
                onClick={() => onMove(-1)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="降低排序"
                disabled={pending}
                onClick={() => onMove(1)}
              >
                <ArrowDown size={16} />
              </button>
            </>
          ) : null}
          {canUpdate &&
          item.status !== 'archived' &&
          item.status !== 'published' ? (
            <button
              type="button"
              className="icon-button"
              aria-label="归档场景"
              disabled={pending}
              onClick={onArchive}
            >
              <Archive size={16} />
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function AiScenariosPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [driverMode, setDriverMode] = useState('');
  const [groupKey, setGroupKey] = useState('');
  const [drawer, setDrawer] = useState<{
    item?: AiScenario;
  }>();
  const [testRunItem, setTestRunItem] = useState<AiScenario>();
  const [confirmAction, setConfirmAction] = useState<{
    item: AiScenario;
    type: 'offline' | 'archive';
  }>();
  const [notice, setNotice] = useState<string>();
  const canCreate = permissions.can('ai.scenario.create');
  const canUpdate = permissions.can('ai.scenario.update');
  const canPublish = permissions.can('ai.scenario.publish');
  const canTestRun = permissions.can('ai.scenario.test-run');

  const filters = { search, status, driverMode, groupKey };
  const scenarios = useQuery({
    queryKey: ['ai-scenarios', auth.activeContext, filters, page],
    queryFn: () =>
      listScenarios(auth.activeContext, {
        ...filters,
        page,
        pageSize: PAGE_SIZE,
      }),
  });
  const prompts = useQuery({
    queryKey: ['scenario-prompt-options', auth.activeContext],
    queryFn: () =>
      listAiPrompts(auth.activeContext, { page: '1', pageSize: '100' }),
    retry: false,
  });
  const promptKeys = useMemo(
    () => (prompts.data?.items ?? []).map((prompt) => prompt.promptKey),
    [prompts.data],
  );

  const save = useMutation({
    mutationFn: (input: ScenarioInput | ScenarioUpdateInput) =>
      drawer?.item
        ? updateScenario(drawer.item.id, input as ScenarioUpdateInput, auth.activeContext)
        : createScenario(input as ScenarioInput, auth.activeContext),
    onSuccess: async (item) => {
      setDrawer(undefined);
      setNotice(drawer?.item ? '场景配置已保存。' : '场景草稿已创建。');
      await queryClient.invalidateQueries({ queryKey: ['ai-scenarios'] });
      setPage(1);
      if (item.status === 'draft' && !drawer?.item) {
        setNotice('场景草稿已创建，可从卡片直接上线。');
      }
    },
  });
  const lifecycle = useMutation({
    mutationFn: async ({
      item,
      action,
    }: {
      item: AiScenario;
      action: 'publish' | 'offline' | 'archive' | 'duplicate' | 'move-up' | 'move-down';
    }) => {
      if (action === 'publish') return publishScenario(item.id, auth.activeContext);
      if (action === 'offline') return offlineScenario(item.id, auth.activeContext);
      if (action === 'archive') return archiveScenario(item.id, auth.activeContext);
      if (action === 'duplicate') return duplicateScenario(item.id, auth.activeContext);
      return updateScenario(
        item.id,
        { sortOrder: (item.sortOrder ?? 0) + (action === 'move-up' ? -10 : 10) },
        auth.activeContext,
      );
    },
    onSuccess: async (_, variables) => {
      setConfirmAction(undefined);
      setNotice(
        variables.action === 'publish'
          ? '场景已上线。'
          : variables.action === 'offline'
            ? '场景已下线，可以继续编辑。'
            : variables.action === 'archive'
              ? '场景已归档。'
              : variables.action === 'duplicate'
                ? '已复制为新的草稿。'
                : '排序已更新。',
      );
      await queryClient.invalidateQueries({ queryKey: ['ai-scenarios'] });
    },
  });

  return (
    <Page
      title="AI 场景与功能目录"
      description="统一管理对外暴露的 AI 功能入口、驱动链路、运行护栏和二级子功能。"
      right={
        canCreate ? (
          <button
            type="button"
            className="primary-button"
            onClick={() => setDrawer({})}
          >
            <Plus size={16} /> 新建场景
          </button>
        ) : undefined
      }
    >
      {notice ? (
        <div className="success-banner" role="status">
          {notice}
          <button type="button" onClick={() => setNotice(undefined)}>
            关闭
          </button>
        </div>
      ) : null}
      <section className="scenario-summary">
        {[
          ['草稿', scenarios.data?.counts?.draft ?? 0, 'draft'],
          ['已上线', scenarios.data?.counts?.published ?? 0, 'published'],
          ['已下线', scenarios.data?.counts?.offline ?? 0, 'offline'],
          ['已归档', scenarios.data?.counts?.archived ?? 0, 'archived'],
        ].map(([label, count, tone]) => (
          <div className={`scenario-kpi scenario-kpi-${tone}`} key={String(label)}>
            <span>{label}</span>
            <strong>{count}</strong>
          </div>
        ))}
      </section>
      <section className="scenario-toolbar">
        <label className="scenario-search">
          <Search size={16} />
          <input
            value={search}
            placeholder="搜索 Key、名称、绑定目标或分组"
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <select
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部状态</option>
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          value={driverMode}
          onChange={(event) => {
            setDriverMode(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部驱动</option>
          {Object.entries(driverLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          value={groupKey}
          placeholder="按分组筛选"
          onChange={(event) => {
            setGroupKey(event.target.value);
            setPage(1);
          }}
        />
      </section>
      {scenarios.error ? (
        <div className="panel">
          <ErrorBanner error={scenarios.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void scenarios.refetch()}
          >
            重试
          </button>
        </div>
      ) : null}
      {lifecycle.error ? <ErrorBanner error={lifecycle.error} /> : null}
      {scenarios.isLoading ? (
        <div className="empty-state">正在加载 AI 场景目录…</div>
      ) : scenarios.data?.items.length ? (
        <section className="scenario-grid">
          {scenarios.data.items.map((item) => (
            <ScenarioCard
              key={item.id}
              item={item}
              pending={lifecycle.isPending}
              onEdit={() => {
                save.reset();
                setDrawer({ item });
              }}
              onTestRun={() => setTestRunItem(item)}
              onPublish={() =>
                lifecycle.mutate({ item, action: 'publish' })
              }
              onOffline={() =>
                setConfirmAction({ item, type: 'offline' })
              }
              onArchive={() =>
                setConfirmAction({ item, type: 'archive' })
              }
              onDuplicate={() =>
                lifecycle.mutate({ item, action: 'duplicate' })
              }
              onMove={(direction) =>
                lifecycle.mutate({
                  item,
                  action: direction < 0 ? 'move-up' : 'move-down',
                })
              }
              canCreate={canCreate}
              canUpdate={canUpdate}
              canPublish={canPublish}
              canTestRun={canTestRun}
            />
          ))}
        </section>
      ) : (
        <div className="empty-state">
          <Sparkles size={28} />
          <strong>当前筛选条件下没有场景</strong>
          <span>
            {canCreate
              ? '新建草稿后，可以绑定 Prompt、Workflow 或原生处理器。'
              : '当前账号没有新建场景权限。'}
          </span>
        </div>
      )}
      <PaginationBar
        page={scenarios.data?.page ?? page}
        pageSize={scenarios.data?.pageSize ?? PAGE_SIZE}
        itemCount={scenarios.data?.items.length}
        showCount
        disablePrev={page <= 1}
        disableNext={scenarios.data?.hasMore === false}
        onPageChange={setPage}
      />
      {drawer ? (
        <ScenarioDrawer
          item={drawer.item}
          saving={save.isPending}
          error={save.error}
          promptKeys={promptKeys}
          onClose={() => {
            if (!save.isPending) setDrawer(undefined);
          }}
          onSubmit={(input) => save.mutate(input)}
        />
      ) : null}
      {testRunItem ? (
        <ScenarioTestRunDrawer
          item={testRunItem}
          context={auth.activeContext}
          onClose={() => setTestRunItem(undefined)}
        />
      ) : null}
      <DangerConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'archive' ? '归档 AI 场景' : '下线 AI 场景'
        }
        description={
          confirmAction?.type === 'archive'
            ? `归档“${confirmAction?.item.name ?? ''}”后不会再出现在默认目录中。`
            : `下线“${confirmAction?.item.name ?? ''}”后将立即停止作为新入口展示。`
        }
        confirmLabel={confirmAction?.type === 'archive' ? '确认归档' : '确认下线'}
        pending={lifecycle.isPending}
        error={lifecycle.error}
        onCancel={() => {
          if (!lifecycle.isPending) setConfirmAction(undefined);
        }}
        onConfirm={() => {
          if (!confirmAction) return;
          lifecycle.mutate({
            item: confirmAction.item,
            action: confirmAction.type,
          });
        }}
      />
    </Page>
  );
}
