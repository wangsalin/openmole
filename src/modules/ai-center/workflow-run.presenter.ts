import { WorkflowTestRun } from '@prisma/client';

function record(value: unknown): Record<string, unknown> {
  return value &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function presentWorkflowRun(run: WorkflowTestRun) {
  const output = record(run.output);
  const request = record(run.request);
  const status = run.status;
  return {
    id: run.id,
    runId: run.id,
    workflowId: run.workflowId,
    workflowVersionId: run.workflowVersionId,
    appId: run.appId,
    tenantId: run.tenantId,
    mode: run.mode,
    status,
    ok: status === 'succeeded',
    progress: run.progress,
    version:
      typeof output.version === 'number'
        ? output.version
        : typeof request.version === 'number'
          ? request.version
          : null,
    validation: output.validation ?? request.validation ?? null,
    input: run.input,
    nodeResults: Array.isArray(output.nodeResults)
      ? output.nodeResults
      : [],
    finalOutput: output.finalOutput ?? null,
    providerCalls: Array.isArray(output.providerCalls)
      ? output.providerCalls
      : [],
    totalCostAmount: Number(output.totalCostAmount ?? 0),
    latencyMs: run.latencyMs ?? Number(output.latencyMs ?? 0),
    errorCode: run.errorCode ?? output.errorCode ?? null,
    errorMessage: run.errorMessage ?? null,
    retryable:
      typeof output.retryable === 'boolean' ? output.retryable : false,
    jobId: run.jobId,
    cancelRequestedAt: run.cancelRequestedAt,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    deadlineAt: run.deadlineAt,
    heartbeatAt: run.heartbeatAt,
    createdBy: run.createdBy,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}
