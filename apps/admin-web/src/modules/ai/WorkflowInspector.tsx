import { useEffect, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  History,
  Link2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  WorkflowDiff,
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeTestResult,
  WorkflowRecord,
  WorkflowValidation,
  WorkflowVersion,
} from '../../types/workflow';
import {
  DEFAULT_NODE_TEST_INPUT,
  formatNodeTestCost,
  formatNodeTestLatency,
  nodeTestStatusLabel,
  requiredUpstreamNodeIds,
} from './workflowStudio';

type InspectorTab = 'node' | 'versions' | 'checks';

export function WorkflowInspector({
  workflow,
  node,
  edge,
  graph,
  nodeCount,
  edgeCount,
  versions,
  validation,
  diff,
  readOnly,
  canTestNode,
  onNodeChange,
  onEdgeChange,
  onDeleteNode,
  onDeleteEdge,
  onRestore,
  onCompare,
  onRunNodeTest,
}: {
  workflow: WorkflowRecord;
  node?: WorkflowNode;
  edge?: WorkflowEdge;
  graph: WorkflowGraph;
  nodeCount: number;
  edgeCount: number;
  versions: WorkflowVersion[];
  validation?: WorkflowValidation;
  diff?: WorkflowDiff;
  readOnly: boolean;
  canTestNode: boolean;
  onNodeChange(node: WorkflowNode): void;
  onEdgeChange(edge: WorkflowEdge): void;
  onDeleteNode(id: string): void;
  onDeleteEdge(id: string): void;
  onRestore(version: number): void;
  onCompare(version: number): void;
  onRunNodeTest?: (input: {
    nodeKey: string;
    inputText: string;
    mockContextText: string;
    live: boolean;
  }) => Promise<WorkflowNodeTestResult>;
}) {
  const [tab, setTab] = useState<InspectorTab>('node');
  const [configText, setConfigText] = useState('{}');
  const [configError, setConfigError] = useState('');
  const [testInputText, setTestInputText] = useState(
    DEFAULT_NODE_TEST_INPUT,
  );
  const [testContextText, setTestContextText] = useState('');
  const [testLive, setTestLive] = useState(false);
  const [testPending, setTestPending] = useState(false);
  const [testResult, setTestResult] =
    useState<WorkflowNodeTestResult>();
  const [testError, setTestError] = useState('');
  const upstreamNodeIds = requiredUpstreamNodeIds(graph, node?.id);
  const providerNode =
    node?.type === 'rag' || node?.type === 'llm';

  useEffect(() => {
    setConfigText(JSON.stringify(node?.config ?? {}, null, 2));
    setConfigError('');
  }, [node?.id]);

  useEffect(() => {
    setTestResult(undefined);
    setTestError('');
    setTestPending(false);
    setTestLive(false);
    if (!node) {
      setTestInputText(DEFAULT_NODE_TEST_INPUT);
      setTestContextText('');
      return;
    }
    if (node.type === 'condition') {
      setTestInputText('{\n  "text": "我要退款"\n}');
    } else if (node.type === 'input') {
      setTestInputText('{\n  "text": "示例输入"\n}');
    } else if (node.type === 'output' || node.type === 'aggregate') {
      setTestInputText('{}');
    } else {
      setTestInputText(DEFAULT_NODE_TEST_INPUT);
    }
    const incomingSources = requiredUpstreamNodeIds(graph, node.id);
    if (!incomingSources.length) {
      setTestContextText('');
      return;
    }
    const upstream = Object.fromEntries(
      incomingSources.map((sourceId) => {
        const source = graph.nodes.find((item) => item.id === sourceId);
        if (source?.type === 'input') {
          const inputKey = String(source.config.inputKey ?? '');
          return [
            sourceId,
            inputKey === 'text'
              ? { text: '我要退款' }
              : { query: '示例问题' },
          ];
        }
        return [sourceId, { text: '模拟上游输出' }];
      }),
    );
    setTestContextText(JSON.stringify({ upstream }, null, 2));
  }, [node?.id, workflow.id]);

  function updateConfig(key: string, value: unknown) {
    if (!node) return;
    onNodeChange({
      ...node,
      config: { ...node.config, [key]: value },
    });
  }

  function applyConfigJson() {
    if (!node) return;
    try {
      const parsed = JSON.parse(configText) as unknown;
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        setConfigError('节点配置必须是 JSON 对象');
        return;
      }
      onNodeChange({ ...node, config: parsed as Record<string, unknown> });
      setConfigError('');
    } catch {
      setConfigError('节点配置必须是有效 JSON');
    }
  }

  function moveTabFocus(
    event: KeyboardEvent<HTMLButtonElement>,
    current: InspectorTab,
  ) {
    const order: InspectorTab[] = ['node', 'versions', 'checks'];
    const currentIndex = order.indexOf(current);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % order.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + order.length) % order.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = order.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const next = order[nextIndex];
    setTab(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-inspector-tab="${next}"]`)
      ?.focus();
  }

  function prettyJson(value: unknown) {
    try {
      return JSON.stringify(value, null, 2) ?? 'undefined';
    } catch {
      return String(value);
    }
  }

  async function runNodeTest() {
    if (!node || !onRunNodeTest || !canTestNode) return;
    setTestError('');
    if (providerNode && !testLive) {
      setTestResult(undefined);
      setTestError(
        'RAG/LLM 节点需要开启 Live 测试；Live 测试会预占配额并写入调用日志与审计。',
      );
      return;
    }
    if (
      testLive &&
      !window.confirm(
        'Live 单节点测试会预占当前租户配额或点数并调用已配置的 AI Provider/RAG，确认继续？',
      )
    ) {
      return;
    }
    setTestPending(true);
    setTestResult(undefined);
    try {
      const result = await onRunNodeTest({
        nodeKey: node.id,
        inputText: testInputText,
        mockContextText: testContextText,
        live: testLive,
      });
      setTestResult(result);
      if (!result.ok) {
        setTestError(
          result.message ?? result.errorCode ?? '单节点测试失败',
        );
      }
    } catch (error) {
      setTestError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setTestPending(false);
    }
  }

  return (
    <aside className="workflow-inspector" aria-label="工作流属性面板">
      <div className="workflow-inspector-tabs" role="tablist">
        <button
          type="button"
          className={tab === 'node' ? 'is-active' : ''}
          onClick={() => setTab('node')}
          onKeyDown={(event) => moveTabFocus(event, 'node')}
          role="tab"
          aria-selected={tab === 'node'}
          aria-controls="workflow-inspector-panel"
          data-inspector-tab="node"
          tabIndex={tab === 'node' ? 0 : -1}
        >
          <SlidersHorizontal size={15} />
          属性
        </button>
        <button
          type="button"
          className={tab === 'versions' ? 'is-active' : ''}
          onClick={() => setTab('versions')}
          onKeyDown={(event) => moveTabFocus(event, 'versions')}
          role="tab"
          aria-selected={tab === 'versions'}
          aria-controls="workflow-inspector-panel"
          data-inspector-tab="versions"
          tabIndex={tab === 'versions' ? 0 : -1}
        >
          <History size={15} />
          版本
        </button>
        <button
          type="button"
          className={tab === 'checks' ? 'is-active' : ''}
          onClick={() => setTab('checks')}
          onKeyDown={(event) => moveTabFocus(event, 'checks')}
          role="tab"
          aria-selected={tab === 'checks'}
          aria-controls="workflow-inspector-panel"
          data-inspector-tab="checks"
          tabIndex={tab === 'checks' ? 0 : -1}
        >
          <CheckCircle2 size={15} />
          校验
        </button>
      </div>

      {tab === 'node' ? (
        <div
          className="workflow-inspector-body"
          id="workflow-inspector-panel"
          role="tabpanel"
          aria-label="属性"
        >
          {edge ? (
            <section className="workflow-inspector-section">
              <div className="workflow-section-title">
                <span>
                  <Link2 size={15} /> 连线属性
                </span>
                {!readOnly ? (
                  <button
                    type="button"
                    className="icon-button workflow-danger-icon"
                    aria-label="删除连线"
                    onClick={() => onDeleteEdge(edge.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                ) : null}
              </div>
              <label>
                源节点
                <input value={edge.source} readOnly />
              </label>
              <label>
                目标节点
                <input value={edge.target} readOnly />
              </label>
              <label>
                标签
                <input
                  value={edge.label ?? ''}
                  disabled={readOnly}
                  onChange={(event) =>
                    onEdgeChange({ ...edge, label: event.target.value })
                  }
                />
              </label>
              <label>
                分支条件
                <input
                  value={edge.condition ?? ''}
                  disabled={readOnly}
                  placeholder="例如 contains:退款"
                  onChange={(event) =>
                    onEdgeChange({ ...edge, condition: event.target.value })
                  }
                />
              </label>
            </section>
          ) : node ? (
            <>
              <section className="workflow-inspector-section">
                <div className="workflow-section-title">
                  <span>节点基础信息</span>
                  {!readOnly ? (
                    <button
                      type="button"
                      className="icon-button workflow-danger-icon"
                      aria-label="删除节点"
                      onClick={() => onDeleteNode(node.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>
                <label>
                  节点 ID
                  <input value={node.id} readOnly />
                </label>
                <label>
                  标题
                  <input
                    value={node.title}
                    disabled={readOnly}
                    onChange={(event) =>
                      onNodeChange({ ...node, title: event.target.value })
                    }
                  />
                </label>
                <label>
                  节点类型
                  <input value={node.type} readOnly />
                </label>
                <label className="workflow-switch-row">
                  <span>启用节点</span>
                  <input
                    type="checkbox"
                    checked={node.enabled !== false}
                    disabled={readOnly}
                    onChange={(event) =>
                      onNodeChange({
                        ...node,
                        enabled: event.target.checked,
                      })
                    }
                  />
                </label>
              </section>

              <section className="workflow-inspector-section">
                <div className="workflow-section-title">
                  <span>执行配置</span>
                </div>
                {node.type === 'input' ? (
                  <label>
                    输入 Key
                    <input
                      value={String(node.config.inputKey ?? '')}
                      disabled={readOnly}
                      onChange={(event) =>
                        updateConfig('inputKey', event.target.value)
                      }
                    />
                  </label>
                ) : null}
                {node.type === 'rag' ? (
                  <>
                    <label>
                      知识库 ID
                      <input
                        value={String(node.config.knowledgeBaseId ?? '')}
                        disabled={readOnly}
                        onChange={(event) =>
                          updateConfig('knowledgeBaseId', event.target.value)
                        }
                      />
                    </label>
                    <label>
                      查询 Key
                      <input
                        value={String(node.config.queryKey ?? '')}
                        disabled={readOnly}
                        onChange={(event) =>
                          updateConfig('queryKey', event.target.value)
                        }
                      />
                    </label>
                    <label>
                      Top K
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={Number(node.config.topK ?? 5)}
                        disabled={readOnly}
                        onChange={(event) =>
                          updateConfig('topK', Number(event.target.value))
                        }
                      />
                    </label>
                  </>
                ) : null}
                {node.type === 'prompt' ? (
                  <label>
                    Prompt Key
                    <input
                      value={String(node.config.promptKey ?? '')}
                      disabled={readOnly}
                      onChange={(event) =>
                        updateConfig('promptKey', event.target.value)
                      }
                    />
                  </label>
                ) : null}
                {node.type === 'llm' ? (
                  <>
                    <label>
                      Route Key
                      <input
                        value={String(node.config.routeKey ?? '')}
                        disabled={readOnly}
                        onChange={(event) =>
                          updateConfig('routeKey', event.target.value)
                        }
                      />
                    </label>
                    <label>
                      模型 ID（可选）
                      <input
                        value={String(node.config.modelId ?? '')}
                        disabled={readOnly}
                        onChange={(event) =>
                          updateConfig('modelId', event.target.value)
                        }
                      />
                    </label>
                  </>
                ) : null}
                {node.type === 'condition' ? (
                  <label>
                    安全条件表达式
                    <input
                      value={String(node.config.expression ?? '')}
                      disabled={readOnly}
                      placeholder="always / contains:text / truthy:key"
                      onChange={(event) =>
                        updateConfig('expression', event.target.value)
                      }
                    />
                  </label>
                ) : null}
                {node.type === 'aggregate' || node.type === 'output' ? (
                  <label>
                    输出 Key
                    <input
                      value={String(node.config.outputKey ?? '')}
                      disabled={readOnly}
                      onChange={(event) =>
                        updateConfig('outputKey', event.target.value)
                      }
                    />
                  </label>
                ) : null}
              </section>

              <section className="workflow-inspector-section workflow-node-test">
                <div className="workflow-section-title">
                  <span>
                    <Play size={14} /> 单节点测试
                  </span>
                  {testResult ? (
                    <span
                      className={`workflow-node-test-badge is-${testResult.status}`}
                    >
                      {nodeTestStatusLabel(testResult.status)}
                    </span>
                  ) : null}
                </div>
                {!canTestNode ? (
                  <p className="workflow-muted">
                    当前角色缺少 ai.workflow.test-run 权限，无法运行单节点测试。
                  </p>
                ) : (
                  <>
                    {providerNode ? (
                      <label className="workflow-switch-row">
                        <span>Live 真实调用（预占配额）</span>
                        <input
                          type="checkbox"
                          checked={testLive}
                          onChange={(event) =>
                            setTestLive(event.target.checked)
                          }
                        />
                      </label>
                    ) : (
                      <p className="workflow-muted">
                        该节点不调用 AI Provider，将使用本地模拟，不消耗配额。
                      </p>
                    )}
                    {providerNode ? (
                      <div className="workflow-live-warning workflow-node-test-warning">
                        <AlertTriangle size={14} />
                        <span>
                          RAG/LLM 节点必须开启 Live 测试。测试会复用现有运行时，
                          预占当前租户配额或点数，并写入调用日志与审计。
                        </span>
                      </div>
                    ) : null}
                    {upstreamNodeIds.length ? (
                      <div className="workflow-node-test-upstream">
                        <span>需要模拟上游输出</span>
                        <div>
                          {upstreamNodeIds.map((sourceId) => (
                            <code key={sourceId}>{sourceId}</code>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <label>
                      测试输入 JSON
                      <textarea
                        rows={5}
                        value={testInputText}
                        spellCheck={false}
                        onChange={(event) =>
                          setTestInputText(event.target.value)
                        }
                      />
                    </label>
                    {upstreamNodeIds.length ? (
                      <label>
                        模拟上游上下文 JSON
                        <textarea
                          rows={6}
                          value={testContextText}
                          spellCheck={false}
                          placeholder='{"upstream":{"input-query":{"query":"示例问题"}}}'
                          onChange={(event) =>
                            setTestContextText(event.target.value)
                          }
                        />
                      </label>
                    ) : null}
                    <button
                      type="button"
                      className="primary-button workflow-node-test-run"
                      disabled={testPending}
                      onClick={() => void runNodeTest()}
                    >
                      <Play size={14} />
                      {testPending
                        ? '测试中…'
                        : providerNode
                          ? '运行 Live 单节点测试'
                          : '运行单节点模拟'}
                    </button>
                    {testError ? (
                      <p
                        className="workflow-inline-error workflow-node-test-error"
                        role="alert"
                      >
                        {testError}
                      </p>
                    ) : null}
                    {testResult ? (
                      <div
                        className={`workflow-node-test-result is-${testResult.status}`}
                        aria-live="polite"
                      >
                        <div className="workflow-node-test-result-head">
                          <span
                            className={`workflow-node-test-badge is-${testResult.status}`}
                          >
                            {nodeTestStatusLabel(testResult.status)}
                          </span>
                          <small>
                            {testResult.mode === 'live'
                              ? 'Live'
                              : '本地模拟'}{' '}
                            · {formatNodeTestLatency(testResult.latencyMs)}
                          </small>
                        </div>
                        {testResult.providerCalls?.length ||
                        Number(testResult.totalCostAmount ?? 0) > 0 ? (
                          <small className="workflow-node-test-metrics">
                            Provider 调用{' '}
                            {testResult.providerCalls?.length ?? 0} 次 · 成本{' '}
                            {formatNodeTestCost(
                              testResult.totalCostAmount,
                            )}
                          </small>
                        ) : null}
                        {testResult.errorCode ? (
                          <p className="workflow-node-test-code">
                            {testResult.errorCode}
                          </p>
                        ) : null}
                        {testResult.outputOmitted ? (
                          <p className="workflow-muted">
                            幂等重放结果：为避免持久化敏感内容，历史输出未回放。
                          </p>
                        ) : testResult.output !== undefined ? (
                          <pre>{prettyJson(testResult.output)}</pre>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </section>

              <section className="workflow-inspector-section">
                <div className="workflow-section-title">
                  <span>高级配置 JSON</span>
                </div>
                <textarea
                  rows={9}
                  value={configText}
                  disabled={readOnly}
                  onChange={(event) => setConfigText(event.target.value)}
                />
                {configError ? (
                  <p className="workflow-inline-error">{configError}</p>
                ) : null}
                {!readOnly ? (
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={applyConfigJson}
                  >
                    应用 JSON
                  </button>
                ) : null}
              </section>
            </>
          ) : (
            <div className="workflow-inspector-empty">
              <span className="workflow-inspector-empty-icon">
                <SlidersHorizontal size={24} />
              </span>
              <strong>{workflow.name}</strong>
              <p>选择画布节点或连线后可在这里编辑详细属性。</p>
              <div className="workflow-inspector-empty-stats">
                <span>
                  <strong>{nodeCount}</strong>
                  节点
                </span>
                <span>
                  <strong>{edgeCount}</strong>
                  连线
                </span>
              </div>
              <p className="workflow-inspector-empty-hint">
                从上方节点库添加节点，再拖动节点右侧连接点建立 DAG 连线。
              </p>
            </div>
          )}
        </div>
      ) : null}

      {tab === 'versions' ? (
        <div
          className="workflow-inspector-body"
          id="workflow-inspector-panel"
          role="tabpanel"
          aria-label="版本"
        >
          <section className="workflow-inspector-section">
            <div className="workflow-section-title">
              <span>版本历史</span>
              <span className="workflow-count-badge">{versions.length}</span>
            </div>
            <p className="workflow-muted">
              已发布版本为不可变快照。回滚会写入当前草稿，不会修改线上版本。
            </p>
            <div className="workflow-version-list">
              {versions.map((version) => (
                <div className="workflow-version-item" key={version.id}>
                  <div>
                    <strong>v{version.version}</strong>
                    <span
                      className={`workflow-status workflow-status-${version.status}`}
                    >
                      {version.status === 'published'
                        ? '已发布'
                        : version.status === 'draft'
                          ? '草稿'
                          : version.status}
                    </span>
                  </div>
                  <p>{version.changeSummary ?? '未填写变更摘要'}</p>
                  <small>
                    {version.publishedAt ?? version.updatedAt ?? version.createdAt}
                  </small>
                  <div className="workflow-version-actions">
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => onCompare(version.version)}
                    >
                      <GitCompareArrows size={14} />
                      与草稿对比
                    </button>
                    {!readOnly &&
                    version.version !== workflow.draftVersion ? (
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => onRestore(version.version)}
                      >
                        <RotateCcw size={14} />
                        恢复为草稿
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
          {diff ? (
            <section className="workflow-inspector-section">
              <div className="workflow-section-title">
                <span>v{diff.from.version} → v{diff.to.version}</span>
              </div>
              <div className="workflow-diff-grid">
                <span>新增节点</span>
                <strong>{diff.diff.addedNodeIds.length}</strong>
                <span>删除节点</span>
                <strong>{diff.diff.removedNodeIds.length}</strong>
                <span>修改节点</span>
                <strong>{diff.diff.changedNodeIds.length}</strong>
                <span>新增连线</span>
                <strong>{diff.diff.addedEdgeIds.length}</strong>
                <span>删除连线</span>
                <strong>{diff.diff.removedEdgeIds.length}</strong>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === 'checks' ? (
        <div
          className="workflow-inspector-body"
          id="workflow-inspector-panel"
          role="tabpanel"
          aria-label="校验"
        >
          <section className="workflow-inspector-section">
            <div className="workflow-section-title">
              <span>发布门禁</span>
              <span
                className={`workflow-status ${
                  validation?.valid
                    ? 'workflow-status-published'
                    : 'workflow-status-draft'
                }`}
              >
                {validation?.valid ? '可发布' : '需处理'}
              </span>
            </div>
            <div className="workflow-check-summary">
              <div>
                <strong>{validation?.summary.nodeCount ?? 0}</strong>
                <span>节点</span>
              </div>
              <div>
                <strong>{validation?.summary.edgeCount ?? 0}</strong>
                <span>连线</span>
              </div>
              <div>
                <strong>{validation?.errors.length ?? 0}</strong>
                <span>阻断项</span>
              </div>
              <div>
                <strong>{validation?.warnings.length ?? 0}</strong>
                <span>风险提示</span>
              </div>
            </div>
          </section>
          {validation?.errors.length ? (
            <section className="workflow-inspector-section">
              <div className="workflow-section-title">
                <span>
                  <AlertTriangle size={15} /> 阻断项
                </span>
              </div>
              {validation.errors.map((item) => (
                <div className="workflow-check-item is-error" key={`${item.code}-${item.nodeId ?? item.edgeId ?? item.message}`}>
                  <strong>{item.code}</strong>
                  <p>{item.message}</p>
                  <small>{item.nodeId ?? item.edgeId ?? '全局'}</small>
                </div>
              ))}
            </section>
          ) : null}
          {validation?.warnings.length ? (
            <section className="workflow-inspector-section">
              <div className="workflow-section-title">
                <span>
                  <AlertTriangle size={15} /> 风险提示
                </span>
              </div>
              {validation.warnings.map((item) => (
                <div className="workflow-check-item is-warning" key={`${item.code}-${item.nodeId ?? item.edgeId ?? item.message}`}>
                  <strong>{item.code}</strong>
                  <p>{item.message}</p>
                  <small>{item.nodeId ?? item.edgeId ?? '全局'}</small>
                </div>
              ))}
            </section>
          ) : null}
          {validation?.valid && !validation.warnings.length ? (
            <div className="workflow-inspector-empty">
              <CheckCircle2 size={26} />
              <strong>校验通过</strong>
              <p>当前草稿满足发布条件。</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
