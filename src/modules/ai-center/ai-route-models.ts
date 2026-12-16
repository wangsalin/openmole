export interface AiRouteModelSource {
  primaryModelId?: string | null;
  fallbackModelId?: string | null;
  config?: unknown;
}

export interface BuildAiModelCandidateOptions {
  preferredModelIds?: unknown[];
  additionalFallbackModelIds?: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value && typeof value === 'object' && !Array.isArray(value),
  );
}

function normalizedModelId(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function appendUnique(target: string[], value: unknown) {
  const normalized = normalizedModelId(value);
  if (normalized && !target.includes(normalized)) {
    target.push(normalized);
  }
}

export function getAiRouteFallbackModelIds(
  source: Pick<AiRouteModelSource, 'fallbackModelId' | 'config'>,
) {
  const result: string[] = [];
  if (isRecord(source.config) && Array.isArray(source.config.fallbackModelIds)) {
    source.config.fallbackModelIds.forEach((modelId) =>
      appendUnique(result, modelId),
    );
  }
  appendUnique(result, source.fallbackModelId);
  return result;
}

export function normalizeAiRouteFallbackModelIds(
  values: unknown[] | undefined,
  primaryModelId?: string | null,
) {
  const result: string[] = [];
  const primary = normalizedModelId(primaryModelId);
  for (const value of values ?? []) {
    const normalized = normalizedModelId(value);
    if (normalized && normalized !== primary && !result.includes(normalized)) {
      result.push(normalized);
    }
  }
  return result;
}

export function withAiRouteFallbackModelIds(
  config: unknown,
  fallbackModelIds: string[],
) {
  const next = isRecord(config) ? { ...config } : {};
  if (fallbackModelIds.length) {
    next.fallbackModelIds = fallbackModelIds;
  } else {
    delete next.fallbackModelIds;
  }
  return next;
}

export function buildAiRouteModelCandidates(
  source: AiRouteModelSource,
  options: BuildAiModelCandidateOptions = {},
) {
  const candidates: string[] = [];
  for (const modelId of options.preferredModelIds ?? []) {
    appendUnique(candidates, modelId);
  }
  appendUnique(candidates, source.primaryModelId);
  getAiRouteFallbackModelIds(source).forEach((modelId) =>
    appendUnique(candidates, modelId),
  );
  for (const modelId of options.additionalFallbackModelIds ?? []) {
    appendUnique(candidates, modelId);
  }
  return candidates;
}
