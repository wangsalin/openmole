import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  Braces,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Copy,
  GitBranch,
  Layers3,
  Maximize2,
  Minus,
  Minimize2,
  PackageOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScanSearch,
  Send,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../../AuthContext';
import {
  cancelWorkflowRun,
  cloneWorkflow,
  createWorkflow,
  getWorkflow,
  getWorkflowDiff,
  getWorkflowRun,
  listWorkflowRuns,
  listWorkflowTemplates,
  listWorkflows,
  publishWorkflow,
  restoreWorkflowVersion,
  saveWorkflowDraft,
  submitWorkflowRun,
  testWorkflowNode,
  testRunWorkflow,
  updateWorkflow,
  validateWorkflow,
} from '../../api/modules/workflow';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import {
  WorkflowDiff,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeTestResult,
  WorkflowNodeType,
  WorkflowRecord,
  WorkflowTemplate,
  WorkflowTestRun,
  WorkflowTestResult,
  WorkflowValidation,
  WorkflowVersion,
} from '../../types/workflow';
import {
  autoLayoutGraph,
  nextEdgeId,
  nextNodeId,
  WorkflowCanvas,
} from './WorkflowCanvas';
import { WorkflowInspector } from './WorkflowInspector';
import {
  buildNodeTestPayload,
  buildTemplateCreateDraft,
} from './workflowStudio';
import './workflow.css';
import './ai-ios.css';

const PAGE_SIZE = 20;
const NODE_TYPES: Array<{
  type: WorkflowNodeType;
  label: string;
  icon: typeof PackageOpen;
}> = [
  { type: 'input', label: '输入', icon: PackageOpen },
  { type: 'rag', label: 'RAG', icon: ScanSearch },
  { type: 'prompt', label: 'Prompt', icon: Braces },
  { type: 'llm', label: 'LLM', icon: Sparkles },
  { type: 'condition', label: '条件', icon: GitBranch },
  { type: 'aggregate', label: '聚合', icon: Layers3 },
  { type: 'output', label: '输出', icon: CircleDot },
];

function initialGraph(): WorkflowGraph {
  return { nodes: [], edges: [] };
}

function defaultConfig(type: WorkflowNodeType) {
  if (type === 'rag') return { topK: 5, queryKey: 'query' };
  if (type === 'prompt') return { promptKey: '' };
  if (type === 'llm') return { routeKey: 'chat' };
  if (type === 'condition') return { expression: 'always' };
  if (type === 'aggregate') return { outputKey: 'result' };
  if (type === 'output') return { outputKey: 'result' };
  return { inputKey: 'query' };
}

function templateIcon(icon: string) {
  if (icon === 'braces') return Braces;
  if (icon === 'scan-search') return ScanSearch;
  if (icon === 'git-branch') return GitBranch;
  return Sparkles;
}

function nodeTypeLabel(type: WorkflowNodeType) {
  return NODE_TYPES.find((item) => item.type === type)?.label ?? type;
}

function errorText(error: unknown) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function workflowStatusLabel(status: string) {
  if (status === 'active') return '运行中';
  if (status === 'disabled') return '已停用';
  if (status === 'archived') return '已归档';
  return '草稿';
}

function runStatusLabel(status: string) {
  if (status === 'queued') return '排队中';
  if (status === 'running') return '运行中';
  if (status === 'succeeded') return '已完成';
  if (status === 'failed') return '执行失败';
  if (status === 'cancelled') return '已取消';
  if (status === 'timed_out') return '已超时';
  if (status === 'blocked') return '校验拦截';
  if (status === 'rejected') return '配额拒绝';
  return status;
}

function runStatusClass(status: string) {
  if (status === 'succeeded') return 'is-succeeded';
  if (status === 'running') return 'is-running';
  if (status === 'queued') return 'is-queued';
  if (status === 'cancelled') return 'is-cancelled';
  if (status === 'failed' || status === 'timed_out') return 'is-failed';
  return 'is-blocked';
}

function formatRunTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function runToTestResult(run: WorkflowTestRun): WorkflowTestResult {
  const validation: WorkflowValidation = run.validation ?? {
    valid: true,
    errors: [],
    warnings: [],
    summary: {
      nodeCount: run.nodeResults?.length ?? 0,
      edgeCount: 0,
      enabledNodeCount: run.nodeResults?.length ?? 0,
      inputCount: 0,
      outputCount: 0,
      reachableNodeCount: run.nodeResults?.length ?? 0,
      unreachableNodeIds: [],
      cycleNodeIds: [],
    },
    topologicalOrder: [],
  };
  return {
    runId: run.id,
    ok: run.ok ?? run.status === 'succeeded',
    mode: 'live',
    status: run.status,
    version: run.version ?? undefined,
    validation,
    nodeResults: run.nodeResults ?? [],
    finalOutput: run.finalOutput ?? null,
    providerCalls: run.providerCalls ?? [],
    totalCostAmount: run.totalCostAmount ?? 0,
    errorCode: run.errorCode ?? undefined,
    retryable: run.retryable,
    latencyMs: run.latencyMs ?? 0,
  };
}

function NewWorkflowDialog({
  onClose,
  onCreate,
  busy,
}: {
  onClose(): void;
  onCreate(input: {
    workflowKey: string;
    name: string;
    description: string;
  }): void;
  busy: boolean;
}) {
  const [workflowKey, setWorkflowKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <DrawerFrame
      title="新建工作流"
      subtitle="从空白 DAG 开始，随后在画布中编排节点。"
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="新建工作流"
      closeAriaLabel="关闭"
      closeAutoFocus
    >
      <form
        className="ai-form workflow-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onCreate({ workflowKey, name, description });
        }}
      >
        <label>
          工作流 Key
          <input
            required
            value={workflowKey}
            onChange={(event) => setWorkflowKey(event.target.value)}
            placeholder="customer-support"
          />
        </label>
        <label>
          名称
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="客户支持工作流"
          />
        </label>
        <label>
          描述
          <textarea
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <div className="ai-actions">
          <button className="primary-button" disabled={busy}>
            {busy ? '创建中…' : '创建并打开'}
          </button>
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

function CloneWorkflowDialog({
  workflow,
  onClose,
  onClone,
  busy,
}: {
  workflow: WorkflowRecord;
  onClose(): void;
  onClone(input: { workflowKey: string; name: string }): void;
  busy: boolean;
}) {
  const [workflowKey, setWorkflowKey] = useState(
    `${workflow.workflowKey}-copy`,
  );
  const [name, setName] = useState(`${workflow.name} Copy`);
  return (
    <DrawerFrame
      title="克隆工作流"
      subtitle={`从 ${workflow.workflowKey} 的当前草稿创建独立副本`}
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="克隆工作流"
      closeAriaLabel="关闭"
      closeAutoFocus
    >
      <form
        className="ai-form workflow-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          onClone({ workflowKey, name });
        }}
      >
        <label>
          新工作流 Key
          <input
            required
            value={workflowKey}
            onChange={(event) => setWorkflowKey(event.target.value)}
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
        <div className="ai-actions">
          <button className="primary-button" disabled={busy}>
            {busy ? '克隆中…' : '创建副本'}
          </button>
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

function PublishDialog({
  workflow,
  diff,
  validation,
  onClose,
  onPublish,
  busy,
}: {
  workflow: WorkflowRecord;
  diff?: WorkflowDiff;
  validation?: WorkflowValidation;
  onClose(): void;
  onPublish(summary: string): void;
  busy: boolean;
}) {
  const [summary, setSummary] = useState('');
  return (
    <DrawerFrame
      title="发布工作流"
      subtitle={`${workflow.name} · 草稿 v${workflow.draftVersion}`}
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="发布工作流"
      closeAriaLabel="关闭"
      closeAutoFocus
    >
      <div className="workflow-publish-dialog">
        <div className="workflow-publish-gate">
          <CheckCircle2 size={20} />
          <div>
            <strong>发布门禁已通过</strong>
            <p>
              {validation?.warnings.length
                ? `有 ${validation.warnings.length} 条风险提示，确认后可发布。`
                : '未发现阻断项或风险提示。'}
            </p>
          </div>
        </div>
        {diff ? (
          <section className="workflow-publish-section">
            <h3>相对已发布版本</h3>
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
        <label>
          变更摘要
          <textarea
            rows={4}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="说明本次发布的主要变化"
          />
        </label>
        <div className="ai-actions">
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => onPublish(summary)}
          >
            {busy ? '发布中…' : '确认发布不可变快照'}
          </button>
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </DrawerFrame>
  );
}

function TemplateWorkflowDialog({
  templates,
  loading,
  error,
  busy,
  onClose,
  onCreate,
}: {
  templates: WorkflowTemplate[];
  loading: boolean;
  error?: unknown;
  busy: boolean;
  onClose(): void;
  onCreate(input: {
    templateKey: string;
    workflowKey?: string;
    name: string;
    description: string;
  }): void;
}) {
  const [selectedKey, setSelectedKey] = useState(
    templates[0]?.key ?? '',
  );
  const [workflowKey, setWorkflowKey] = useState('');
  const [name, setName] = useState(
    templates[0] ? buildTemplateCreateDraft(templates[0]).name : '',
  );
  const [description, setDescription] = useState(
    templates[0]
      ? buildTemplateCreateDraft(templates[0]).description
      : '',
  );
  const selectedTemplate =
    templates.find((template) => template.key === selectedKey) ??
    templates[0];

  useEffect(() => {
    if (!selectedTemplate) return;
    const draft = buildTemplateCreateDraft(selectedTemplate);
    setSelectedKey(selectedTemplate.key);
    setWorkflowKey(draft.workflowKey);
    setName(draft.name);
    setDescription(draft.description);
  }, [selectedTemplate?.key]);

  return (
    <DrawerFrame
      title="从模板新建工作流"
      subtitle="选择内置 DAG 模板，创建后可继续调整节点配置与绑定。"
      panelClassName="drawer-panel drawer-panel-wide"
      onClose={onClose}
      onEscape={onClose}
      role="dialog"
      ariaModal
      ariaLabel="从模板新建工作流"
      closeAriaLabel="关闭"
      closeAutoFocus
    >
      <div className="workflow-template-dialog">
        <section
          className="workflow-template-picker"
          aria-label="内置模板列表"
        >
          <div className="workflow-template-picker-head">
            <strong>内置模板</strong>
            <span>{templates.length} 个</span>
          </div>
          {loading ? (
            <div className="workflow-template-empty">
              正在加载模板…
            </div>
          ) : error ? (
            <ErrorBanner error={error} />
          ) : templates.length ? (
            <div className="workflow-template-list">
              {templates.map((template) => {
                const Icon = templateIcon(template.icon);
                return (
                  <button
                    type="button"
                    key={template.key}
                    className={`workflow-template-card ${
                      selectedTemplate?.key === template.key
                        ? 'is-active'
                        : ''
                    }`}
                    aria-pressed={selectedTemplate?.key === template.key}
                    onClick={() => setSelectedKey(template.key)}
                  >
                    <span className="workflow-template-card-icon">
                      <Icon size={16} />
                    </span>
                    <span className="workflow-template-card-body">
                      <span className="workflow-template-card-top">
                        <strong>{template.name}</strong>
                        <small>{template.category}</small>
                      </span>
                      <span>{template.description}</span>
                      <small>
                        {template.graph.nodes.length} 节点 ·{' '}
                        {template.graph.edges.length} 连线
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="workflow-template-empty">
              暂无内置模板。
            </div>
          )}
        </section>

        <section
          className="workflow-template-preview"
          aria-label="模板预览与创建"
        >
          {selectedTemplate ? (
            <>
              <div className="workflow-template-preview-head">
                <span className="workflow-template-card-icon">
                  {(() => {
                    const Icon = templateIcon(selectedTemplate.icon);
                    return <Icon size={18} />;
                  })()}
                </span>
                <div>
                  <span className="workflow-template-category">
                    {selectedTemplate.category}
                  </span>
                  <h3>{selectedTemplate.name}</h3>
                  <p>{selectedTemplate.description}</p>
                </div>
              </div>

              <div className="workflow-template-stats">
                <span>
                  <strong>{selectedTemplate.graph.nodes.length}</strong>
                  节点
                </span>
                <span>
                  <strong>{selectedTemplate.graph.edges.length}</strong>
                  连线
                </span>
                <span>
                  <strong>
                    {selectedTemplate.graph.nodes.filter(
                      (node) => node.type === 'output',
                    ).length}
                  </strong>
                  输出
                </span>
              </div>

              {selectedTemplate.requiresBindings.length ? (
                <div className="workflow-template-bindings">
                  <div>
                    <AlertTriangle size={15} />
                    <strong>创建后需完成的绑定</strong>
                  </div>
                  <ul>
                    {selectedTemplate.requiresBindings.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="workflow-template-preview-grid">
                <div>
                  <h4>节点预览</h4>
                  <div className="workflow-template-node-list">
                    {selectedTemplate.graph.nodes.map((node) => (
                      <div
                        className="workflow-template-node"
                        key={node.id}
                      >
                        <span className="workflow-template-node-type">
                          {nodeTypeLabel(node.type)}
                        </span>
                        <div>
                          <strong>{node.title}</strong>
                          <code>{node.id}</code>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4>连接关系</h4>
                  <div className="workflow-template-edge-list">
                    {selectedTemplate.graph.edges.map((edge) => (
                      <div key={edge.id}>
                        <code>{edge.source}</code>
                        <span>→</span>
                        <code>{edge.target}</code>
                        {edge.condition ? (
                          <small>{edge.condition}</small>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <form
                className="ai-form workflow-template-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  onCreate({
                    templateKey: selectedTemplate.key,
                    workflowKey: workflowKey.trim() || undefined,
                    name: name.trim() || selectedTemplate.defaultName,
                    description,
                  });
                }}
              >
                <label>
                  工作流 Key（可选）
                  <input
                    value={workflowKey}
                    onChange={(event) =>
                      setWorkflowKey(event.target.value)
                    }
                    placeholder={`${selectedTemplate.key}（留空自动生成唯一 Key）`}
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
                <label>
                  描述
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(event) =>
                      setDescription(event.target.value)
                    }
                  />
                </label>
                <div className="ai-actions">
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={busy}
                  >
                    {busy ? '创建中…' : '从模板创建并打开'}
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={onClose}
                  >
                    取消
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="workflow-template-empty">
              {loading ? '正在加载模板…' : '请选择一个模板查看预览。'}
            </div>
          )}
        </section>
      </div>
    </DrawerFrame>
  );
}

export function WorkflowStudioPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRead = permissions.can('ai.workflow.read');
  const canCreate = permissions.can('ai.workflow.create');
  const canUpdate = permissions.can('ai.workflow.update');
  const canPublish = permissions.can('ai.workflow.publish');
  const canTestRun = permissions.can('ai.workflow.test-run');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const [viewMode, setViewMode] = useState<'draft' | 'published'>('draft');
  const [graph, setGraph] = useState<WorkflowGraph>(initialGraph);
  const [validation, setValidation] = useState<WorkflowValidation>();
  const [selectedNodeId, setSelectedNodeId] = useState<string>();
  const [selectedEdgeId, setSelectedEdgeId] = useState<string>();
  const [connectionSource, setConnectionSource] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showClone, setShowClone] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [publishDiff, setPublishDiff] = useState<WorkflowDiff>();
  const [versionDiff, setVersionDiff] = useState<WorkflowDiff>();
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugMode, setDebugMode] = useState<'dry-run' | 'live'>('dry-run');
  const [debugInput, setDebugInput] = useState('{\n  "query": "示例问题"\n}');
  const [debugResult, setDebugResult] = useState<WorkflowTestResult>();
  const [activeRunId, setActiveRunId] = useState<string>();
  const [focusMode, setFocusMode] = useState(false);
  const [focusLibraryOpen, setFocusLibraryOpen] = useState(false);

  useEffect(() => {
    if (!focusMode) return;
    document.body.classList.add('workflow-focus-active');
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (showNew || showTemplates || showClone || showPublish) return;
      setFocusMode(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('workflow-focus-active');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [focusMode, showClone, showNew, showPublish, showTemplates]);

  useEffect(
    () => () => document.body.classList.remove('workflow-focus-active'),
    [],
  );

  const listQuery = useQuery({
    queryKey: ['workflows', auth.activeContext, search, status, page],
    queryFn: () =>
      listWorkflows(auth.activeContext, {
        search,
        status,
        page,
        pageSize: PAGE_SIZE,
      }),
    enabled: canRead,
  });
  const templatesQuery = useQuery({
    queryKey: ['workflow-templates', auth.activeContext],
    queryFn: () => listWorkflowTemplates(auth.activeContext),
    enabled: canRead,
    staleTime: 5 * 60 * 1000,
  });
  const detailQuery = useQuery({
    queryKey: ['workflow', selectedId, auth.activeContext],
    queryFn: () => getWorkflow(selectedId!, auth.activeContext),
    enabled: Boolean(selectedId && canRead),
  });
  const runsQuery = useQuery({
    queryKey: ['workflow-runs', selectedId, auth.activeContext],
    queryFn: () =>
      listWorkflowRuns(selectedId!, auth.activeContext, {
        mode: 'live',
        page: 1,
        pageSize: 6,
      }),
    enabled: Boolean(selectedId && canRead),
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (run) => run.status === 'queued' || run.status === 'running',
      )
        ? 1_500
        : false,
  });
  const activeRunQuery = useQuery({
    queryKey: ['workflow-run', selectedId, activeRunId, auth.activeContext],
    queryFn: () =>
      getWorkflowRun(selectedId!, activeRunId!, auth.activeContext),
    enabled: Boolean(selectedId && activeRunId && canRead),
    refetchInterval: (query) => {
      const runStatus = query.state.data?.status;
      return runStatus === 'queued' || runStatus === 'running'
        ? 1_200
        : false;
    },
  });

  const workflow = detailQuery.data?.workflow;
  const versions = detailQuery.data?.versions ?? [];
  const recentRuns = runsQuery.data?.items ?? [];
  const activeRun =
    activeRunQuery.data ??
    recentRuns.find((run) => run.id === activeRunId);
  const activeRunResult = activeRun
    ? runToTestResult(activeRun)
    : undefined;
  const publishedVersion = useMemo(
    () =>
      versions.find(
        (version) => version.version === workflow?.publishedVersion,
      ) ??
      versions.find((version) => version.status === 'published'),
    [versions, workflow?.publishedVersion],
  );

  useEffect(() => {
    if (listQuery.data?.items.length && !selectedId) {
      setSelectedId(listQuery.data.items[0].id);
    }
  }, [listQuery.data, selectedId]);

  useEffect(() => {
    setActiveRunId(undefined);
    setDebugResult(undefined);
  }, [selectedId]);

  useEffect(() => {
    if (!detailQuery.data) return;
    const version =
      viewMode === 'published'
        ? publishedVersion
        : detailQuery.data.draft;
    if (!version) {
      setGraph(initialGraph());
      setValidation(undefined);
      return;
    }
    setGraph(version.graph ?? initialGraph());
    setValidation(version.validation ?? undefined);
    setDirty(false);
    setSelectedNodeId(undefined);
    setSelectedEdgeId(undefined);
    setConnectionSource(undefined);
    setVersionDiff(undefined);
  }, [detailQuery.data, publishedVersion, viewMode]);

  function readDebugInput() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(debugInput) as unknown;
    } catch (error) {
      throw new Error(
        error instanceof SyntaxError
          ? '调试输入必须是有效 JSON'
          : errorText(error),
      );
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error('调试输入必须是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  }

  const createMutation = useMutation({
    mutationFn: (input: {
      templateKey?: string;
      workflowKey?: string;
      name?: string;
      description?: string;
    }) => createWorkflow(input, auth.activeContext),
    onSuccess: async (result, variables) => {
      setShowNew(false);
      setShowTemplates(false);
      setSelectedId(result.workflow.id);
      setNotice(
        variables.templateKey
          ? '已从模板创建工作流'
          : '工作流已创建',
      );
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const nodeTestMutation = useMutation({
    mutationFn: async (input: {
      nodeKey: string;
      inputText: string;
      mockContextText: string;
      live: boolean;
    }): Promise<WorkflowNodeTestResult> => {
      if (!selectedId) {
        throw new Error('请先选择一个工作流');
      }
      const built = buildNodeTestPayload({
        nodeKey: input.nodeKey,
        graph,
        inputText: input.inputText,
        mockContextText: input.mockContextText,
        live: input.live,
        tenantId:
          workflow?.tenantId ?? auth.activeContext?.tenantId ?? null,
      });
      if (built.error || !built.payload) {
        throw new Error(built.error ?? '单节点测试输入无效');
      }
      const idempotencyKey = input.live
        ? globalThis.crypto.randomUUID()
        : undefined;
      return testWorkflowNode(
        selectedId,
        {
          ...built.payload,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        auth.activeContext,
        idempotencyKey,
      );
    },
  });
  const saveMutation = useMutation({
    mutationFn: () =>
      saveWorkflowDraft(selectedId!, { graph }, auth.activeContext),
    onSuccess: async (result) => {
      setValidation(result.validation);
      setDirty(false);
      setNotice(
        result.validation.valid
          ? '草稿已保存，发布门禁通过'
          : '草稿已保存，仍有阻断项需要处理',
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['workflow', selectedId, auth.activeContext],
        }),
        queryClient.invalidateQueries({ queryKey: ['workflows'] }),
      ]);
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const validateMutation = useMutation({
    mutationFn: () => validateWorkflow(selectedId!, graph, auth.activeContext),
    onSuccess: (result) => {
      setValidation(result);
      setNotice(result.valid ? '校验通过' : `发现 ${result.errors.length} 个阻断项`);
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const publishMutation = useMutation({
    mutationFn: (summary: string) =>
      publishWorkflow(selectedId!, summary, auth.activeContext),
    onSuccess: async () => {
      setShowPublish(false);
      setViewMode('draft');
      setNotice('版本已发布，新的草稿版本已自动创建');
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['workflow', selectedId, auth.activeContext],
        }),
        queryClient.invalidateQueries({ queryKey: ['workflows'] }),
      ]);
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const cloneMutation = useMutation({
    mutationFn: (input: { workflowKey: string; name: string }) =>
      cloneWorkflow(selectedId!, input, auth.activeContext),
    onSuccess: async (result) => {
      setShowClone(false);
      setSelectedId(result.workflow.id);
      setNotice('工作流副本已创建');
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const restoreMutation = useMutation({
    mutationFn: (version: number) =>
      restoreWorkflowVersion(
        selectedId!,
        version,
        `从 v${version} 恢复`,
        auth.activeContext,
      ),
    onSuccess: async (result) => {
      setGraph(result.draft.graph);
      setValidation(result.validation);
      setDirty(false);
      setNotice(`已将 v${result.sourceVersion} 恢复为当前草稿`);
      await queryClient.invalidateQueries({
        queryKey: ['workflow', selectedId, auth.activeContext],
      });
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const statusMutation = useMutation({
    mutationFn: (nextStatus: string) =>
      updateWorkflow(selectedId!, { status: nextStatus }, auth.activeContext),
    onSuccess: async () => {
      setNotice('工作流状态已更新');
      await queryClient.invalidateQueries({
        queryKey: ['workflow', selectedId, auth.activeContext],
      });
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const testMutation = useMutation({
    mutationFn: async () => {
      const input = readDebugInput();
      return testRunWorkflow(
        selectedId!,
        {
          mode: 'dry-run',
          input,
          ...(viewMode === 'published' && publishedVersion
            ? { version: publishedVersion.version }
            : { graph }),
        },
        auth.activeContext,
      );
    },
    onSuccess: (result) => {
      setDebugResult(result);
      setDebugOpen(true);
      setNotice(
        result.ok ? 'Dry-run 调试完成' : 'Dry-run 被校验门禁拦截',
      );
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const runMutation = useMutation({
    mutationFn: async () => {
      const input = readDebugInput();
      const tenantId = workflow?.tenantId ?? auth.activeContext?.tenantId;
      if (!tenantId) {
        throw new Error('Live 执行前请先选择目标租户');
      }
      const idempotencyKey = globalThis.crypto.randomUUID();
      return submitWorkflowRun(
        selectedId!,
        {
          mode: 'live',
          input,
          tenantId,
          idempotencyKey,
          ...(viewMode === 'published' && publishedVersion
            ? { version: publishedVersion.version }
            : { graph }),
        },
        auth.activeContext,
        idempotencyKey,
      );
    },
    onSuccess: (result) => {
      setActiveRunId(result.id);
      setDebugResult(undefined);
      setDebugOpen(true);
      setNotice(
        result.status === 'blocked'
          ? '运行被校验门禁拦截，请先处理阻断项'
          : 'Live 运行已进入异步队列',
      );
      void queryClient.invalidateQueries({
        queryKey: ['workflow-runs', selectedId, auth.activeContext],
      });
    },
    onError: (error) => setActionError(errorText(error)),
  });
  const cancelRunMutation = useMutation({
    mutationFn: (runId: string) =>
      cancelWorkflowRun(selectedId!, runId, auth.activeContext),
    onSuccess: (result) => {
      setActiveRunId(result.id);
      setNotice(
        result.status === 'cancelled'
          ? '运行已取消，预占配额已释放'
          : '已请求取消，将在当前节点完成后停止',
      );
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['workflow-run', selectedId, result.id, auth.activeContext],
        }),
        queryClient.invalidateQueries({
          queryKey: ['workflow-runs', selectedId, auth.activeContext],
        }),
      ]);
    },
    onError: (error) => setActionError(errorText(error)),
  });

  const selectedNode = useMemo(
    () => graph.nodes.find((node) => node.id === selectedNodeId),
    [graph.nodes, selectedNodeId],
  );
  const selectedEdge = useMemo(
    () => graph.edges.find((edge) => edge.id === selectedEdgeId),
    [graph.edges, selectedEdgeId],
  );
  const readOnly = viewMode === 'published' || !canUpdate;
  const selectedWorkflow = workflow ?? listQuery.data?.items.find((item) => item.id === selectedId);
  const visibleResult =
    debugMode === 'live' ? activeRunResult : debugResult;
  const activeRunBusy =
    activeRun?.status === 'queued' || activeRun?.status === 'running';

  if (!canRead) {
    return (
      <AccessState
        title="无权访问 Workflow Studio"
        message="当前角色缺少 ai.workflow.read 权限。"
      />
    );
  }

  function changeNode(next: WorkflowNode) {
    if (readOnly) return;
    setGraph((current) => ({
      ...current,
      nodes: current.nodes.map((node) => (node.id === next.id ? next : node)),
    }));
    setDirty(true);
    setNotice('');
  }

  function changeEdge(next: WorkflowVersion['graph']['edges'][number]) {
    if (readOnly) return;
    setGraph((current) => ({
      ...current,
      edges: current.edges.map((edge) =>
        edge.id === next.id ? next : edge,
      ),
    }));
    setDirty(true);
    setNotice('');
  }

  function addNode(type: WorkflowNodeType) {
    if (readOnly) return;
    const id = nextNodeId(graph, type);
    const node: WorkflowNode = {
      id,
      type,
      title: NODE_TYPES.find((item) => item.type === type)?.label ?? type,
      position: {
        x: 80 + (graph.nodes.length % 4) * 280,
        y: 80 + Math.floor(graph.nodes.length / 4) * 170,
      },
      config: defaultConfig(type),
      enabled: true,
    };
    setGraph((current) => ({ ...current, nodes: [...current.nodes, node] }));
    setSelectedNodeId(id);
    setSelectedEdgeId(undefined);
    setDirty(true);
  }

  function connect(source: string, target: string) {
    if (readOnly) return;
    if (
      graph.edges.some(
        (edge) => edge.source === source && edge.target === target,
      )
    ) {
      setConnectionSource(undefined);
      setActionError('这两个节点已经连接');
      return;
    }
    const edge = {
      id: nextEdgeId(graph),
      source,
      target,
      label: '',
    };
    setGraph((current) => ({ ...current, edges: [...current.edges, edge] }));
    setSelectedNodeId(undefined);
    setSelectedEdgeId(edge.id);
    setConnectionSource(undefined);
    setDirty(true);
    setActionError('');
  }

  function deleteNode(id: string) {
    if (readOnly) return;
    setGraph((current) => ({
      nodes: current.nodes.filter((node) => node.id !== id),
      edges: current.edges.filter(
        (edge) => edge.source !== id && edge.target !== id,
      ),
    }));
    setSelectedNodeId(undefined);
    setSelectedEdgeId(undefined);
    setDirty(true);
  }

  function deleteEdge(id: string) {
    if (readOnly) return;
    setGraph((current) => ({
      ...current,
      edges: current.edges.filter((edge) => edge.id !== id),
    }));
    setSelectedEdgeId(undefined);
    setDirty(true);
  }

  function runWorkflow() {
    if (!canTestRun) return;
    if (
      debugMode === 'live' &&
      !window.confirm(
        'Live 运行会进入异步队列并调用已配置的 RAG 与 AI Provider，同时预占当前租户配额或点数。确认继续？',
      )
    ) {
      return;
    }
    if (debugMode === 'live') {
      runMutation.mutate();
    } else {
      testMutation.mutate();
    }
  }

  async function compareVersion(version: number) {
    if (!selectedId || !workflow) return;
    setActionError('');
    try {
      setVersionDiff(
        await getWorkflowDiff(
          selectedId,
          version,
          workflow.draftVersion,
          auth.activeContext,
        ),
      );
    } catch (error) {
      setActionError(errorText(error));
    }
  }

  async function preparePublish() {
    if (!canPublish || viewMode !== 'draft' || !selectedId || !workflow) return;
    if (canUpdate && dirty) {
      setActionError('请先保存草稿，再执行发布门禁');
      return;
    }
    setActionError('');
    try {
      const currentValidation =
        validation ??
        (await validateWorkflow(selectedId, graph, auth.activeContext));
      setValidation(currentValidation);
      if (!currentValidation.valid) {
        setNotice(
          `发布被 ${currentValidation.errors.length} 个阻断项拦截`,
        );
        return;
      }
      if (workflow.publishedVersion) {
        setPublishDiff(
          await getWorkflowDiff(
            selectedId,
            workflow.publishedVersion,
            workflow.draftVersion,
            auth.activeContext,
          ),
        );
      } else {
        setPublishDiff(undefined);
      }
      setShowPublish(true);
    } catch (error) {
      setActionError(errorText(error));
    }
  }

  function toggleFocusMode() {
    const next = !focusMode;
    setFocusMode(next);
    setFocusLibraryOpen(next && window.innerWidth >= 1280);
  }

  return (
    <Page
      title="Workflow Studio"
      description="用可校验 DAG 编排 AI 链路，草稿可迭代，发布快照不可变。"
      right={
        canCreate ? (
          <div className="workflow-page-actions">
            <button
              type="button"
              className="ghost-button"
              onClick={() => setShowTemplates(true)}
            >
              <Sparkles size={16} /> 从模板新建
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => setShowNew(true)}
            >
              <Plus size={16} /> 新建工作流
            </button>
          </div>
        ) : undefined
      }
    >
      {actionError ? (
        <div className="workflow-action-banner is-error">
          <AlertTriangle size={17} />
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')}>
            <X size={15} />
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="workflow-action-banner is-success">
          <CheckCircle2 size={17} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}>
            <X size={15} />
          </button>
        </div>
      ) : null}

      <div
        className={`workflow-studio ${focusMode ? 'is-focus-mode' : ''} ${
          focusMode && !focusLibraryOpen ? 'is-library-hidden' : ''
        }`}
        aria-label={focusMode ? 'Workflow Studio 专注模式' : undefined}
      >
        <aside className="workflow-library">
          <div className="workflow-library-head">
            <div>
              <strong>工作流列表</strong>
              <span>{listQuery.data?.total ?? 0} 个</span>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="刷新工作流列表"
              onClick={() => void listQuery.refetch()}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          <div className="workflow-library-filters">
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="搜索 Key 或名称"
              aria-label="搜索工作流"
            />
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              aria-label="筛选工作流状态"
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="active">运行中</option>
              <option value="disabled">已停用</option>
              <option value="archived">已归档</option>
            </select>
          </div>
          {canCreate ? (
            <button
              type="button"
              className="ghost-button workflow-library-template-button"
              onClick={() => setShowTemplates(true)}
            >
              <Sparkles size={14} /> 从模板新建
            </button>
          ) : null}
          {listQuery.error ? <ErrorBanner error={listQuery.error} /> : null}
          <div className="workflow-library-list">
            {listQuery.isLoading ? (
              <div className="workflow-library-empty">正在加载…</div>
            ) : listQuery.data?.items.length ? (
              listQuery.data.items.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={`workflow-library-item ${
                    selectedId === item.id ? 'is-active' : ''
                  }`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setViewMode('draft');
                    setActionError('');
                  }}
                >
                  <span className="workflow-library-item-top">
                    <strong>{item.name}</strong>
                    <span className={`workflow-status workflow-status-${item.status}`}>
                      {workflowStatusLabel(item.status)}
                    </span>
                  </span>
                  <small>{item.workflowKey}</small>
                  <span className="workflow-library-item-meta">
                    <span>草稿 v{item.draftVersion}</span>
                    <span>
                      {item.publishedVersion
                        ? `线上 v${item.publishedVersion}`
                        : '尚未发布'}
                    </span>
                  </span>
                </button>
              ))
            ) : (
              <div className="workflow-library-empty">
                {canCreate
                  ? '暂无工作流。创建第一个 AI 编排链路。'
                  : '暂无可查看的工作流。'}
              </div>
            )}
          </div>
          <PaginationBar
            page={listQuery.data?.page ?? page}
            pageSize={PAGE_SIZE}
            itemCount={listQuery.data?.items.length ?? 0}
            showCount
            disablePrev={page <= 1}
            disableNext={!listQuery.data?.hasMore}
            onPageChange={setPage}
          />
        </aside>

        <main className="workflow-workspace">
          {selectedWorkflow ? (
            <>
              <header className="workflow-toolbar">
                <div className="workflow-toolbar-title">
                  <div>
                    <div className="workflow-toolbar-eyebrow">
                      <span>{selectedWorkflow.workflowKey}</span>
                      <span className={`workflow-status workflow-status-${selectedWorkflow.status}`}>
                        {workflowStatusLabel(selectedWorkflow.status)}
                      </span>
                      {dirty ? <span className="workflow-dirty">未保存</span> : null}
                    </div>
                    <h2>{selectedWorkflow.name}</h2>
                  </div>
                  <div className="workflow-view-toggle" role="group" aria-label="工作流视图">
                    <button
                      type="button"
                      className={viewMode === 'draft' ? 'is-active' : ''}
                      onClick={() => setViewMode('draft')}
                    >
                      草稿 v{selectedWorkflow.draftVersion}
                    </button>
                    <button
                      type="button"
                      className={viewMode === 'published' ? 'is-active' : ''}
                      onClick={() => setViewMode('published')}
                    >
                      发布 v{selectedWorkflow.publishedVersion ?? '—'}
                    </button>
                  </div>
                </div>
                <div className="workflow-toolbar-actions">
                  {focusMode ? (
                    <button
                      type="button"
                      className="ghost-button workflow-focus-library-toggle"
                      aria-pressed={focusLibraryOpen}
                      onClick={() => setFocusLibraryOpen((value) => !value)}
                    >
                      {focusLibraryOpen ? (
                        <PanelLeftClose size={15} />
                      ) : (
                        <PanelLeftOpen size={15} />
                      )}
                      {focusLibraryOpen ? '收起列表' : '工作流列表'}
                    </button>
                  ) : null}
                  {canCreate ? (
                    <button
                      type="button"
                      className="ghost-button workflow-focus-optional"
                      onClick={() => setShowClone(true)}
                    >
                      <Copy size={15} /> 克隆
                    </button>
                  ) : null}
                  {viewMode === 'draft' ? (
                    <>
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={validateMutation.isPending}
                        onClick={() => validateMutation.mutate()}
                      >
                        <CheckCircle2 size={15} />
                        {validateMutation.isPending ? '校验中…' : '校验'}
                      </button>
                      {canUpdate ? (
                        <button
                          type="button"
                          className="ghost-button"
                          disabled={!dirty || saveMutation.isPending}
                          onClick={() => saveMutation.mutate()}
                        >
                          <Save size={15} />
                          {saveMutation.isPending ? '保存中…' : '保存草稿'}
                        </button>
                      ) : null}
                      {canPublish ? (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => void preparePublish()}
                        >
                          <Send size={15} /> 发布
                        </button>
                      ) : null}
                    </>
                  ) : canTestRun ? (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={
                        !publishedVersion || runMutation.isPending
                      }
                      onClick={() => {
                        setDebugOpen(true);
                        setDebugMode('live');
                        runMutation.mutate();
                      }}
                    >
                      <Play size={15} />
                      {runMutation.isPending
                        ? '提交中…'
                        : '运行已发布版本'}
                    </button>
                  ) : null}
                  {canUpdate ? (
                    <button
                      type="button"
                      className="ghost-button workflow-focus-optional"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate(
                          selectedWorkflow.status === 'active'
                            ? 'disabled'
                            : 'active',
                        )
                      }
                    >
                      {selectedWorkflow.status === 'active' ? '停用' : '启用'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`ghost-button workflow-focus-toggle ${
                      focusMode ? 'is-active' : ''
                    }`}
                    aria-pressed={focusMode}
                    title={
                      focusMode
                        ? '退出专注画布（Esc）'
                        : '隐藏全局导航并最大化画布'
                    }
                    onClick={toggleFocusMode}
                  >
                    {focusMode ? (
                      <Minimize2 size={15} />
                    ) : (
                      <Maximize2 size={15} />
                    )}
                    {focusMode ? '退出专注' : '专注画布'}
                  </button>
                </div>
              </header>
              {focusMode ? (
                <div className="workflow-focus-status" role="status">
                  <span>专注画布</span>
                  <span>未保存草稿会保留在当前页面</span>
                  <kbd>Esc</kbd>
                  <span>退出</span>
                </div>
              ) : null}

              <div className="workflow-stage">
                <div className="workflow-canvas-shell">
                  <div className="workflow-canvas-toolbar">
                    <div className="workflow-node-palette">
                      {NODE_TYPES.map(({ type, label, icon: Icon }) => (
                        <button
                          type="button"
                          key={type}
                          disabled={readOnly}
                          onClick={() => addNode(type)}
                        >
                          <Icon size={14} /> {label}
                        </button>
                      ))}
                    </div>
                    <div className="workflow-canvas-controls">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="缩小画布"
                        onClick={() =>
                          setZoom((value) => Math.max(0.55, value - 0.1))
                        }
                      >
                        <ZoomOut size={15} />
                      </button>
                      <span>{Math.round(zoom * 100)}%</span>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="放大画布"
                        onClick={() =>
                          setZoom((value) => Math.min(1.4, value + 0.1))
                        }
                      >
                        <ZoomIn size={15} />
                      </button>
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={readOnly}
                        onClick={() => {
                          setGraph((current) => autoLayoutGraph(current));
                          setDirty(true);
                        }}
                      >
                        <Minus size={14} /> 自动布局
                      </button>
                    </div>
                  </div>
                  {viewMode === 'published' && !publishedVersion ? (
                    <div className="workflow-published-empty">
                      <Send size={28} />
                      <strong>还没有已发布版本</strong>
                      <p>切回草稿完成编排并通过发布门禁后，将生成只读快照。</p>
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => setViewMode('draft')}
                      >
                        返回草稿
                      </button>
                    </div>
                  ) : (
                    <>
                      {connectionSource ? (
                        <div className="workflow-connect-hint">
                          正在从 <strong>{connectionSource}</strong> 创建连线，点击目标节点完成。
                          <button
                            type="button"
                            onClick={() => setConnectionSource(undefined)}
                          >
                            取消
                          </button>
                        </div>
                      ) : null}
                      <WorkflowCanvas
                        graph={graph}
                        selectedNodeId={selectedNodeId}
                        selectedEdgeId={selectedEdgeId}
                        connectionSource={connectionSource}
                        zoom={zoom}
                        readOnly={readOnly}
                        onSelectNode={(id) => {
                          setSelectedNodeId(id);
                          setSelectedEdgeId(undefined);
                        }}
                        onSelectEdge={(id) => {
                          setSelectedEdgeId(id);
                          setSelectedNodeId(undefined);
                        }}
                        onStartConnection={setConnectionSource}
                        onChangeNode={changeNode}
                        onConnect={connect}
                      />
                    </>
                  )}
                </div>
                <WorkflowInspector
                  workflow={selectedWorkflow}
                  node={selectedNode}
                  edge={selectedEdge}
                  graph={graph}
                  nodeCount={graph.nodes.length}
                  edgeCount={graph.edges.length}
                  versions={versions}
                  validation={validation}
                  diff={versionDiff}
                  readOnly={readOnly}
                  canTestNode={canTestRun}
                  onNodeChange={changeNode}
                  onEdgeChange={changeEdge}
                  onDeleteNode={deleteNode}
                  onDeleteEdge={deleteEdge}
                  onRestore={(version) => {
                    if (!canUpdate) return;
                    if (window.confirm(`将 v${version} 恢复为当前草稿？`)) {
                      restoreMutation.mutate(version);
                    }
                  }}
                  onCompare={(version) => void compareVersion(version)}
                  onRunNodeTest={(input) =>
                    nodeTestMutation.mutateAsync(input)
                  }
                />
              </div>

              <section className={`workflow-debug-console ${debugOpen ? 'is-open' : ''}`}>
                <button
                  type="button"
                  className="workflow-debug-head"
                  onClick={() => setDebugOpen((value) => !value)}
                  aria-expanded={debugOpen}
                >
                  <span>
                    <Play size={16} />
                    <strong>工作流执行控制台</strong>
                    <small>
                      {debugMode === 'live'
                        ? '异步队列执行，支持进度轮询、取消、幂等与超时恢复'
                        : '逐节点模拟，不调用付费模型'}
                    </small>
                  </span>
                  {debugOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                </button>
                {debugOpen ? (
                  <div className="workflow-debug-body">
                    <div className="workflow-debug-input">
                      {canTestRun ? (
                        <>
                          <div
                            className="workflow-run-mode"
                            role="group"
                            aria-label="执行模式"
                          >
                            <button
                              type="button"
                              className={debugMode === 'dry-run' ? 'is-active' : ''}
                              onClick={() => setDebugMode('dry-run')}
                            >
                              Dry-run
                            </button>
                            <button
                              type="button"
                              className={debugMode === 'live' ? 'is-active' : ''}
                              onClick={() => setDebugMode('live')}
                            >
                              Live 真实执行
                            </button>
                          </div>
                          {debugMode === 'live' ? (
                            <div className="workflow-live-warning">
                              <AlertTriangle size={15} />
                              <span>
                                提交后将预占当前租户的配额或点数并进入 BullMQ
                                队列。可在运行中取消，失败或超时会自动释放预占。
                              </span>
                            </div>
                          ) : null}
                          <label>
                            {debugMode === 'live' ? '执行输入 JSON' : '模拟输入 JSON'}
                            <textarea
                              rows={7}
                              value={debugInput}
                              onChange={(event) => setDebugInput(event.target.value)}
                            />
                          </label>
                          <button
                            type="button"
                            className="primary-button"
                            disabled={
                              testMutation.isPending ||
                              runMutation.isPending ||
                              !selectedId
                            }
                            onClick={runWorkflow}
                          >
                            <Play size={15} />
                            {debugMode === 'live'
                              ? runMutation.isPending
                                ? '提交中…'
                                : '提交 Live 运行'
                              : testMutation.isPending
                                ? '模拟执行中…'
                                : '运行 Dry-run'}
                          </button>
                        </>
                      ) : (
                        <p className="permission-note">
                          当前角色缺少 ai.workflow.test-run 权限，仅可查看运行记录。
                        </p>
                      )}
                      <div className="workflow-run-history">
                        <div className="workflow-run-history-head">
                          <span>
                            <strong>最近 Live 运行</strong>
                            <small>
                              {runsQuery.data?.total ?? recentRuns.length} 条
                            </small>
                          </span>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label="刷新运行列表"
                            onClick={() => void runsQuery.refetch()}
                          >
                            <RefreshCw size={13} />
                          </button>
                        </div>
                        {runsQuery.isLoading ? (
                          <div className="workflow-run-history-empty">
                            正在加载运行记录…
                          </div>
                        ) : recentRuns.length ? (
                          <div className="workflow-run-history-list">
                            {recentRuns.map((run) => (
                              <button
                                type="button"
                                key={run.id}
                                className={`workflow-run-history-item ${
                                  run.id === activeRunId ? 'is-active' : ''
                                }`}
                                aria-label={`查看运行 ${run.id}，${runStatusLabel(
                                  run.status,
                                )}`}
                                onClick={() => {
                                  setActiveRunId(run.id);
                                  setDebugMode('live');
                                  setDebugOpen(true);
                                }}
                              >
                                <span
                                  className={`workflow-run-badge ${runStatusClass(
                                    run.status,
                                  )}`}
                                >
                                  {runStatusLabel(run.status)}
                                </span>
                                <span className="workflow-run-history-meta">
                                  <strong>v{run.version ?? '—'}</strong>
                                  <small>
                                    {formatRunTime(run.createdAt)}
                                  </small>
                                </span>
                                {run.status === 'running' ? (
                                  <small>{run.progress ?? 0}%</small>
                                ) : null}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="workflow-run-history-empty">
                            暂无 Live 运行记录
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="workflow-debug-results">
                      {visibleResult ? (
                        <>
                          <div className="workflow-debug-summary">
                            <span
                              className={`workflow-run-badge ${
                                debugMode === 'live' && activeRun
                                  ? runStatusClass(activeRun.status)
                                  : visibleResult.ok
                                    ? 'is-succeeded'
                                    : 'is-blocked'
                              }`}
                            >
                              {debugMode === 'live' && activeRun
                                ? runStatusLabel(activeRun.status)
                                : visibleResult.ok
                                  ? '执行成功'
                                  : '门禁拦截'}
                            </span>
                            <span>
                              {visibleResult.nodeResults.length} 个节点
                            </span>
                            <span>{visibleResult.latencyMs ?? 0} ms</span>
                            {visibleResult.mode === 'live' ? (
                              <>
                                <span>
                                  {visibleResult.providerCalls?.length ?? 0}{' '}
                                  次 Provider 调用
                                </span>
                                <span>
                                  成本{' '}
                                  {Number(
                                    visibleResult.totalCostAmount ?? 0,
                                  ).toFixed(6)}
                                </span>
                              </>
                            ) : null}
                            {debugMode === 'live' && activeRun ? (
                              <span>
                                进度 {activeRun.progress ?? 0}%
                              </span>
                            ) : null}
                            {debugMode === 'live' &&
                            activeRun &&
                            activeRunBusy &&
                            canTestRun ? (
                              <button
                                type="button"
                                className="workflow-cancel-run"
                                disabled={
                                  cancelRunMutation.isPending ||
                                  Boolean(activeRun.cancelRequestedAt)
                                }
                                onClick={() =>
                                  cancelRunMutation.mutate(activeRun.id)
                                }
                              >
                                <Ban size={13} />
                                {activeRun.cancelRequestedAt
                                  ? '取消中…'
                                  : cancelRunMutation.isPending
                                    ? '提交取消…'
                                    : '取消运行'}
                              </button>
                            ) : null}
                          </div>
                          {debugMode === 'live' && activeRun ? (
                            <div
                              className="workflow-run-progress"
                              role="progressbar"
                              aria-label="运行进度"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={activeRun.progress ?? 0}
                            >
                              <span
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.max(
                                      0,
                                      activeRun.progress ?? 0,
                                    ),
                                  )}%`,
                                }}
                              />
                            </div>
                          ) : null}
                          {debugMode === 'live' &&
                          activeRunBusy &&
                          !visibleResult.nodeResults.length ? (
                            <div className="workflow-debug-empty">
                              运行已排队或正在准备首个节点，页面会自动刷新状态。
                            </div>
                          ) : null}
                          {visibleResult.nodeResults.length ? (
                            <div className="workflow-timeline">
                              {visibleResult.nodeResults.map((result, index) => (
                                <details key={result.nodeId}>
                                  <summary>
                                    <span className="workflow-timeline-index">
                                      {index + 1}
                                    </span>
                                    <strong>{result.title}</strong>
                                    <small>{result.type}</small>
                                    <small>{result.status}</small>
                                    <span>{result.latencyMs} ms</span>
                                  </summary>
                                  <div className="workflow-timeline-io">
                                    <label>
                                      输入
                                      <pre>{JSON.stringify(result.input, null, 2)}</pre>
                                    </label>
                                    <label>
                                      输出
                                      <pre>{JSON.stringify(result.output, null, 2)}</pre>
                                    </label>
                                  </div>
                                </details>
                              ))}
                            </div>
                          ) : null}
                          <div className="workflow-final-output">
                            <strong>最终输出</strong>
                            <pre>
                              {JSON.stringify(
                                visibleResult.finalOutput,
                                null,
                                2,
                              )}
                            </pre>
                          </div>
                          {visibleResult.errorCode ||
                          activeRun?.errorMessage ? (
                            <div className="workflow-debug-errors">
                              <p>
                                <AlertTriangle size={14} />
                                {visibleResult.errorCode ??
                                  activeRun?.errorMessage}
                                {visibleResult.retryable
                                  ? '（可重试）'
                                  : ''}
                              </p>
                            </div>
                          ) : null}
                          {visibleResult.validation.errors.length ? (
                            <div className="workflow-debug-errors">
                              {visibleResult.validation.errors.map((item) => (
                                <p key={`${item.code}-${item.nodeId ?? item.message}`}>
                                  <AlertTriangle size={14} />
                                  {item.message}
                                </p>
                              ))}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <div className="workflow-debug-empty">
                          提交运行后将在此展示排队、进度、节点结果与最终输出。
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </section>
            </>
          ) : (
            <div className="workflow-no-selection">
              <GitBranch size={36} />
              <strong>{canCreate ? '选择或创建工作流' : '选择工作流'}</strong>
              <p>
                {canCreate
                  ? '左侧列表选择已有工作流，或从空白 DAG 创建新的 AI 编排。'
                  : '左侧列表选择已有工作流查看详情。'}
              </p>
              {canCreate ? (
                <div className="workflow-no-selection-actions">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => setShowNew(true)}
                  >
                    <Plus size={16} /> 新建工作流
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => setShowTemplates(true)}
                  >
                    <Sparkles size={16} /> 从模板新建
                  </button>
                </div>
              ) : null}
            </div>
          )}
          {detailQuery.error ? <ErrorBanner error={detailQuery.error} /> : null}
        </main>
      </div>

      {showTemplates && canCreate ? (
        <TemplateWorkflowDialog
          templates={templatesQuery.data ?? []}
          loading={templatesQuery.isLoading}
          error={templatesQuery.error}
          busy={createMutation.isPending}
          onClose={() => setShowTemplates(false)}
          onCreate={(input) => createMutation.mutate(input)}
        />
      ) : null}
      {showNew && canCreate ? (
        <NewWorkflowDialog
          busy={createMutation.isPending}
          onClose={() => setShowNew(false)}
          onCreate={(input) => createMutation.mutate(input)}
        />
      ) : null}
      {showClone && selectedWorkflow && canCreate ? (
        <CloneWorkflowDialog
          workflow={selectedWorkflow}
          busy={cloneMutation.isPending}
          onClose={() => setShowClone(false)}
          onClone={(input) => cloneMutation.mutate(input)}
        />
      ) : null}
      {showPublish && selectedWorkflow && canPublish ? (
        <PublishDialog
          workflow={selectedWorkflow}
          diff={publishDiff}
          validation={validation}
          busy={publishMutation.isPending}
          onClose={() => setShowPublish(false)}
          onPublish={(summary) => publishMutation.mutate(summary)}
        />
      ) : null}
    </Page>
  );
}
