import {
  WorkflowGraph,
  WorkflowTemplate,
} from '../../types/workflow';

export const DEFAULT_NODE_TEST_INPUT = '{\n  "query": "示例问题"\n}';

export interface NodeTestRequestPayload {
  nodeKey: string;
  graph: WorkflowGraph;
  input: Record<string, unknown>;
  mockContext?: Record<string, unknown>;
  mode: 'dry-run' | 'live';
  tenantId?: string;
  featureKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
}

export function requiredUpstreamNodeIds(
  graph: WorkflowGraph,
  nodeId: string | undefined,
) {
  if (!nodeId) return [];
  return [
    ...new Set(
      graph.edges
        .filter((edge) => edge.target === nodeId)
        .map((edge) => edge.source),
    ),
  ];
}

export function parseJsonObjectField(
  text: string,
  label: string,
): { value?: Record<string, unknown>; error?: string } {
  const trimmed = text.trim();
  if (!trimmed) return { value: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return { error: `${label}必须是有效 JSON` };
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    return { error: `${label}必须是 JSON 对象` };
  }
  return { value: parsed as Record<string, unknown> };
}

export function buildNodeTestPayload(input: {
  nodeKey: string;
  graph: WorkflowGraph;
  inputText: string;
  mockContextText: string;
  live: boolean;
  tenantId?: string | null;
  featureKey?: string;
  timeoutMs?: number;
  maxAttempts?: number;
}): { payload?: NodeTestRequestPayload; error?: string } {
  const parsedInput = parseJsonObjectField(input.inputText, '测试输入');
  if (parsedInput.error) return { error: parsedInput.error };
  let mockContext: Record<string, unknown> | undefined;
  if (input.mockContextText.trim()) {
    const parsedContext = parseJsonObjectField(
      input.mockContextText,
      '模拟上游上下文',
    );
    if (parsedContext.error) return { error: parsedContext.error };
    mockContext = parsedContext.value;
  }
  const payload: NodeTestRequestPayload = {
    nodeKey: input.nodeKey,
    graph: input.graph,
    input: parsedInput.value ?? {},
    ...(mockContext ? { mockContext } : {}),
    mode: input.live ? ('live' as const) : ('dry-run' as const),
    ...(input.live && input.tenantId
      ? { tenantId: input.tenantId }
      : {}),
    ...(input.live && input.featureKey
      ? { featureKey: input.featureKey }
      : {}),
    ...(input.live
      ? {
          timeoutMs: input.timeoutMs ?? 30_000,
          maxAttempts: input.maxAttempts ?? 1,
        }
      : {}),
  };
  return { payload };
}

export function buildTemplateCreateDraft(template: WorkflowTemplate) {
  return {
    workflowKey: '',
    name: template.defaultName,
    description: template.defaultDescription,
  };
}

export function formatNodeTestLatency(latencyMs?: number) {
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs)) {
    return '—';
  }
  if (latencyMs < 1_000) return `${Math.max(1, Math.round(latencyMs))} ms`;
  return `${(latencyMs / 1_000).toFixed(2)} s`;
}

export function formatNodeTestCost(costAmount?: number) {
  if (
    typeof costAmount !== 'number' ||
    !Number.isFinite(costAmount) ||
    costAmount <= 0
  ) {
    return '0';
  }
  return costAmount.toFixed(6).replace(/\.?0+$/, '');
}

export function nodeTestStatusLabel(status?: string) {
  if (status === 'succeeded') return '成功';
  if (status === 'failed') return '失败';
  if (status === 'rejected') return '配额拒绝';
  return status || '未测试';
}
