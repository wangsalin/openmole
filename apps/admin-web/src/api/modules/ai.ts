import { ActiveContext } from '../../types';
import {
  AiCall,
  AiCallOperation,
  AiCallOperationsResponse,
  AiMonitorSummary,
  AiPage,
  AiPrompt,
  AiPromptDetail,
  AiPromptMetadata,
  AiPromptTestResult,
  AiPromptVersion,
  AiQueueHealth,
} from '../../types/ai';
import { apiRequest } from '../../api';

function queryString(filters: Record<string, string>) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  return params.size ? `?${params.toString()}` : '';
}

function asPage<T>(data: T[] | AiPage<T>): AiPage<T> {
  return Array.isArray(data) ? { items: data } : { ...data, items: Array.isArray(data.items) ? data.items : [] };
}

export async function listAiPrompts(context?: ActiveContext, filters: Record<string, string> = {}) {
  return asPage(await apiRequest<AiPrompt[] | AiPage<AiPrompt>>(`/admin/v1/prompts${queryString({ paginated: 'true', ...filters })}`, { context }));
}

export function getAiPrompt(id: string, context?: ActiveContext) {
  return apiRequest<AiPromptDetail>(`/admin/v1/prompts/${encodeURIComponent(id)}`, { context });
}

export function createAiPrompt(payload: Record<string, unknown>, context?: ActiveContext) {
  return apiRequest<AiPrompt>('/admin/v1/prompts', { method: 'POST', body: JSON.stringify(payload), context });
}

export function updateAiPromptMetadata(
  id: string,
  payload: Partial<AiPromptMetadata>,
  context?: ActiveContext,
) {
  return apiRequest<AiPrompt>(`/admin/v1/prompts/${encodeURIComponent(id)}/metadata`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    context,
  });
}

export function listAiPromptVersions(id: string, context?: ActiveContext) {
  return apiRequest<AiPromptVersion[]>(`/admin/v1/prompts/${encodeURIComponent(id)}/versions`, { context });
}

export function createAiPromptVersion(id: string, payload: Record<string, unknown>, context?: ActiveContext) {
  return apiRequest<AiPromptVersion>(`/admin/v1/prompts/${encodeURIComponent(id)}/versions`, { method: 'POST', body: JSON.stringify(payload), context });
}

export function publishAiPromptVersion(id: string, version: number, context?: ActiveContext) {
  return apiRequest<AiPromptVersion>(`/admin/v1/prompts/${encodeURIComponent(id)}/publish`, { method: 'POST', body: JSON.stringify({ version }), context });
}

export function getAiPromptTestResult(id: string, payload: Record<string, unknown>, context?: ActiveContext) {
  return testAiPrompt(id, payload, context);
}

export function testAiPrompt(id: string, payload: Record<string, unknown>, context?: ActiveContext) {
  return apiRequest<AiPromptTestResult>(`/admin/v1/ai/prompts/${encodeURIComponent(id)}/test-run`, { method: 'POST', body: JSON.stringify(payload), context });
}

export async function listAiCalls(context?: ActiveContext, filters: Record<string, string> = {}) {
  return asPage(await apiRequest<AiCall[] | AiPage<AiCall>>(`/admin/v1/ai/calls${queryString({ paginated: 'true', ...filters })}`, { context }));
}

export function getAiCall(id: string, context?: ActiveContext) {
  return apiRequest<AiCall>(`/admin/v1/ai/calls/${encodeURIComponent(id)}`, { context });
}

export function getAiMonitorSummary(context?: ActiveContext, filters: Record<string, string> = {}) {
  return apiRequest<AiMonitorSummary>(`/admin/v1/ai/monitor/summary${queryString(filters)}`, { context });
}

export function getAiQueueHealth(context?: ActiveContext) {
  return apiRequest<AiQueueHealth>('/admin/v1/ai/ops/queue-health', { context });
}

export function getAiCallOperations(id: string, context?: ActiveContext) {
  return apiRequest<AiCallOperationsResponse>(
    `/admin/v1/ai/ops/calls/${encodeURIComponent(id)}`,
    { context },
  );
}

function aiCallOperation(
  id: string,
  action: 'retry' | 'refund' | 'write-off' | 'review' | 'note',
  payload: Record<string, unknown>,
  context?: ActiveContext,
) {
  return apiRequest<AiCallOperation>(
    `/admin/v1/ai/ops/calls/${encodeURIComponent(id)}/${action}`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function retryAiCall(
  id: string,
  payload: { idempotencyKey: string; note?: string },
  context?: ActiveContext,
) {
  return aiCallOperation(id, 'retry', payload, context);
}

export function refundAiCall(
  id: string,
  payload: { idempotencyKey: string; points: number; note: string },
  context?: ActiveContext,
) {
  return aiCallOperation(id, 'refund', payload, context);
}

export function writeOffAiCall(
  id: string,
  payload: { idempotencyKey: string; note: string },
  context?: ActiveContext,
) {
  return aiCallOperation(id, 'write-off', payload, context);
}

export function reviewAiCall(
  id: string,
  payload: {
    idempotencyKey: string;
    status: 'open' | 'investigating' | 'resolved' | 'ignored';
    note?: string;
  },
  context?: ActiveContext,
) {
  return aiCallOperation(id, 'review', payload, context);
}

export function noteAiCall(
  id: string,
  payload: { idempotencyKey: string; note: string },
  context?: ActiveContext,
) {
  return aiCallOperation(id, 'note', payload, context);
}
