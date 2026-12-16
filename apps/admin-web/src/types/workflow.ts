export type WorkflowNodeType =
  | 'input'
  | 'rag'
  | 'prompt'
  | 'llm'
  | 'condition'
  | 'aggregate'
  | 'output';

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  title: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
  enabled?: boolean;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  condition?: string;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface WorkflowValidation {
  valid: boolean;
  errors: WorkflowValidationIssue[];
  warnings: WorkflowValidationIssue[];
  summary: {
    nodeCount: number;
    edgeCount: number;
    enabledNodeCount: number;
    inputCount: number;
    outputCount: number;
    reachableNodeCount: number;
    unreachableNodeIds: string[];
    cycleNodeIds: string[];
  };
  topologicalOrder: string[];
}

export interface WorkflowRecord {
  id: string;
  appId: string;
  tenantId?: string | null;
  workflowKey: string;
  name: string;
  description?: string | null;
  status: string;
  draftVersion: number;
  publishedVersion?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVersion {
  id: string;
  workflowId: string;
  version: number;
  status: 'draft' | 'published' | 'archived' | string;
  graph: WorkflowGraph;
  validation?: WorkflowValidation | null;
  changeSummary?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type WorkflowRunStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'blocked'
  | 'rejected';

export interface WorkflowTestRun {
  id: string;
  runId?: string;
  workflowId?: string;
  workflowVersionId?: string | null;
  appId?: string;
  tenantId?: string | null;
  mode?: 'live' | 'dry-run' | string;
  version?: number | null;
  status: WorkflowRunStatus | string;
  ok?: boolean;
  progress?: number;
  validation?: WorkflowValidation | null;
  input?: unknown;
  nodeResults?: WorkflowNodeResult[];
  finalOutput?: unknown;
  providerCalls?: WorkflowProviderCall[];
  totalCostAmount?: number;
  latencyMs?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  retryable?: boolean;
  jobId?: string | null;
  cancelRequestedAt?: string | null;
  queuedAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  deadlineAt?: string | null;
  heartbeatAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface WorkflowRunPage {
  items: WorkflowTestRun[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface WorkflowDetail {
  workflow: WorkflowRecord;
  draft: WorkflowVersion;
  versions: WorkflowVersion[];
  testRuns: WorkflowTestRun[];
}

export interface WorkflowPage {
  items: WorkflowRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  defaultName: string;
  defaultDescription: string;
  graph: WorkflowGraph;
  requiresBindings: string[];
}

export interface WorkflowNodeResult {
  nodeId: string;
  type: WorkflowNodeType;
  title: string;
  input?: unknown;
  output?: unknown;
  latencyMs: number;
  status: string;
  errorCode?: string;
  skippedReason?: string;
}

export interface WorkflowProviderCall {
  nodeId: string;
  routeKey: string | null;
  promptKey: string | null;
  providerKey: string | null;
  modelKey: string | null;
  attempt: number;
  status: 'succeeded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  httpStatus?: number | null;
  requestTokens?: number;
  responseTokens?: number;
  totalTokens?: number;
  costAmount?: number;
  latencyMs: number;
}

export interface WorkflowTestResult {
  runId?: string;
  operationId?: string;
  usageLedgerId?: string;
  ok: boolean;
  mode?: 'dry-run' | 'live';
  status: string;
  version?: number;
  validation: WorkflowValidation;
  nodeResults: WorkflowNodeResult[];
  finalOutput: unknown;
  providerCalls?: WorkflowProviderCall[];
  totalCostAmount?: number;
  errorCode?: string;
  retryable?: boolean;
  topologicalOrder?: string[];
  latencyMs?: number;
}

export interface WorkflowNodeTestResult {
  ok: boolean;
  mode: 'dry-run' | 'live';
  status: string;
  nodeKey: string;
  nodeId: string;
  nodeType: WorkflowNodeType;
  title: string;
  output?: unknown;
  latencyMs: number;
  providerCalls?: WorkflowProviderCall[];
  totalCostAmount?: number;
  operationId?: string;
  usageLedgerId?: string;
  errorCode?: string;
  message?: string;
  retryable?: boolean;
  outputOmitted?: boolean;
}

export interface WorkflowDiff {
  workflowId: string;
  from: { version: number; status: string };
  to: { version: number; status: string };
  diff: {
    addedNodeIds: string[];
    removedNodeIds: string[];
    changedNodeIds: string[];
    addedEdgeIds: string[];
    removedEdgeIds: string[];
    changedEdgeIds: string[];
    changed: boolean;
  };
}
