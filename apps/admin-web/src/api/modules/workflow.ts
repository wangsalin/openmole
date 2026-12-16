import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  WorkflowDetail,
  WorkflowDiff,
  WorkflowGraph,
  WorkflowNodeTestResult,
  WorkflowPage,
  WorkflowRecord,
  WorkflowRunPage,
  WorkflowTemplate,
  WorkflowTestRun,
  WorkflowTestResult,
  WorkflowValidation,
  WorkflowVersion,
} from '../../types/workflow';

function queryString(filters: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listWorkflows(
  context?: ActiveContext,
  filters: Record<string, string | number | undefined> = {},
) {
  return apiRequest<WorkflowPage>(
    `/admin/v1/ai/workflows${queryString(filters)}`,
    { context },
  );
}

export function getWorkflow(id: string, context?: ActiveContext) {
  return apiRequest<WorkflowDetail>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}`,
    { context },
  );
}

export function listWorkflowTemplates(context?: ActiveContext) {
  return apiRequest<WorkflowTemplate[]>(
    '/admin/v1/ai/workflows/templates',
    { context },
  );
}

export function createWorkflow(
  payload: {
    workflowKey?: string;
    name?: string;
    description?: string;
    graph?: WorkflowGraph;
    templateKey?: string;
    appId?: string;
    tenantId?: string;
  },
  context?: ActiveContext,
) {
  return apiRequest<{
    workflow: WorkflowRecord;
    draft: WorkflowVersion;
    validation: WorkflowValidation;
  }>('/admin/v1/ai/workflows', {
    method: 'POST',
    body: JSON.stringify(payload),
    context,
  });
}

export function testWorkflowNode(
  id: string,
  payload: {
    nodeKey: string;
    graph?: WorkflowGraph;
    input?: Record<string, unknown>;
    mockContext?: Record<string, unknown>;
    mode?: 'dry-run' | 'live';
    tenantId?: string;
    featureKey?: string;
    maxAttempts?: number;
    timeoutMs?: number;
    idempotencyKey?: string;
  },
  context?: ActiveContext,
  idempotencyKey?: string,
) {
  return apiRequest<WorkflowNodeTestResult>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/test-node`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: idempotencyKey
        ? { 'idempotency-key': idempotencyKey }
        : undefined,
      context,
    },
  );
}

export function updateWorkflow(
  id: string,
  payload: { name?: string; description?: string; status?: string },
  context?: ActiveContext,
) {
  return apiRequest<WorkflowRecord>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function saveWorkflowDraft(
  id: string,
  payload: { graph: WorkflowGraph; changeSummary?: string },
  context?: ActiveContext,
) {
  return apiRequest<{
    draft: WorkflowVersion;
    validation: WorkflowValidation;
  }>(`/admin/v1/ai/workflows/${encodeURIComponent(id)}/draft`, {
    method: 'POST',
    body: JSON.stringify(payload),
    context,
  });
}

export function validateWorkflow(
  id: string,
  graph?: WorkflowGraph,
  context?: ActiveContext,
) {
  return apiRequest<WorkflowValidation>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/validate`,
    {
      method: 'POST',
      body: JSON.stringify(graph ? { graph } : {}),
      context,
    },
  );
}

export function publishWorkflow(
  id: string,
  changeSummary: string | undefined,
  context?: ActiveContext,
) {
  return apiRequest<{
    workflow: WorkflowRecord;
    published: WorkflowVersion;
    nextDraft: WorkflowVersion;
    validation: WorkflowValidation;
  }>(`/admin/v1/ai/workflows/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    body: JSON.stringify({ changeSummary }),
    context,
  });
}

export function cloneWorkflow(
  id: string,
  payload: { workflowKey: string; name?: string },
  context?: ActiveContext,
) {
  return apiRequest<{
    workflow: WorkflowRecord;
    draft: WorkflowVersion;
    validation: WorkflowValidation;
  }>(`/admin/v1/ai/workflows/${encodeURIComponent(id)}/clone`, {
    method: 'POST',
    body: JSON.stringify(payload),
    context,
  });
}

export function restoreWorkflowVersion(
  id: string,
  version: number,
  changeSummary?: string,
  context?: ActiveContext,
) {
  return apiRequest<{
    draft: WorkflowVersion;
    validation: WorkflowValidation;
    sourceVersion: number;
  }>(`/admin/v1/ai/workflows/${encodeURIComponent(id)}/versions/restore`, {
    method: 'POST',
    body: JSON.stringify({ version, changeSummary }),
    context,
  });
}

export function getWorkflowDiff(
  id: string,
  from: number,
  to: number,
  context?: ActiveContext,
) {
  return apiRequest<WorkflowDiff>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/diff${queryString({ from, to })}`,
    { context },
  );
}

export function testRunWorkflow(
  id: string,
  payload: {
    mode?: 'dry-run' | 'live';
    input?: Record<string, unknown>;
    version?: number;
    graph?: WorkflowGraph;
    tenantId?: string;
    featureKey?: string;
    maxAttempts?: number;
    timeoutMs?: number;
  },
  context?: ActiveContext,
  idempotencyKey?: string,
) {
  return apiRequest<WorkflowTestResult>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/test-run`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: idempotencyKey
        ? { 'idempotency-key': idempotencyKey }
        : undefined,
      context,
    },
  );
}

export function submitWorkflowRun(
  id: string,
  payload: {
    mode?: 'live';
    input?: Record<string, unknown>;
    version?: number;
    graph?: WorkflowGraph;
    tenantId?: string;
    featureKey?: string;
    maxAttempts?: number;
    timeoutMs?: number;
    idempotencyKey?: string;
  },
  context?: ActiveContext,
  idempotencyKey?: string,
) {
  return apiRequest<WorkflowTestRun>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/runs`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: idempotencyKey
        ? { 'idempotency-key': idempotencyKey }
        : undefined,
      context,
    },
  );
}

export function listWorkflowRuns(
  id: string,
  context?: ActiveContext,
  filters: Record<string, string | number | undefined> = {},
) {
  return apiRequest<WorkflowRunPage>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/runs${queryString(filters)}`,
    { context },
  );
}

export function getWorkflowRun(
  id: string,
  runId: string,
  context?: ActiveContext,
) {
  return apiRequest<WorkflowTestRun>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`,
    { context },
  );
}

export function cancelWorkflowRun(
  id: string,
  runId: string,
  context?: ActiveContext,
) {
  return apiRequest<WorkflowTestRun>(
    `/admin/v1/ai/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}
