export const WORKFLOW_RUN_QUEUE = 'workflow-runs';
export const WORKFLOW_RUN_JOB_EXECUTE = 'execute-run';
export const WORKFLOW_RUN_JOB_RECOVER = 'recover-stale';
export const WORKFLOW_RUN_ACTIVE_STATUSES = ['queued', 'running'] as const;
export const WORKFLOW_RUN_TERMINAL_STATUSES = [
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
  'blocked',
  'rejected',
] as const;
export const WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS = 5 * 60 * 1000;
export const WORKFLOW_RUN_QUEUE_TIMEOUT_MS = 15 * 60 * 1000;
export const WORKFLOW_RUN_RECOVERY_INTERVAL_MS = 30_000;

export function isWorkflowRunTerminalStatus(status: string) {
  return (WORKFLOW_RUN_TERMINAL_STATUSES as readonly string[]).includes(
    status,
  );
}
