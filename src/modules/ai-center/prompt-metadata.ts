import { BadRequestException } from '@nestjs/common';

export const PROMPT_CATEGORY_MAX_LENGTH = 48;
export const PROMPT_TAGS_MAX_COUNT = 20;
export const PROMPT_TAG_MAX_LENGTH = 40;
export const PROMPT_SCENARIO_KEYS_MAX_COUNT = 20;
export const PROMPT_SCENARIO_KEY_MAX_LENGTH = 80;
export const PROMPT_CONTEXT_TOKENS_MIN = 256;
export const PROMPT_CONTEXT_TOKENS_MAX = 128_000;
export const PROMPT_CONTEXT_POLICY_STRATEGIES = [
  'balanced',
  'precision',
  'compact',
] as const;

export type PromptContextPolicyStrategy =
  (typeof PROMPT_CONTEXT_POLICY_STRATEGIES)[number];

export interface PromptContextPolicy {
  privateKnowledge: boolean;
  publicKnowledge: boolean;
  structuredAssets: boolean;
  runtimeParameters: boolean;
  maxContextTokens?: number;
  strategy?: PromptContextPolicyStrategy;
}

export interface PromptMetadataInput {
  category?: string;
  tags?: string[];
  applicableScenarioKeys?: string[];
  contextPolicy?: Record<string, unknown>;
}

export type PromptMetadataUpdateInput = PromptMetadataInput;

export interface PromptMetadataFields {
  category?: unknown;
  tags?: unknown;
  applicableScenarioKeys?: unknown;
  contextPolicy?: unknown;
}

export interface PromptMetadata {
  category: string;
  tags: string[];
  applicableScenarioKeys: string[];
  contextPolicy: PromptContextPolicy;
}

const CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const SCENARIO_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CONTEXT_POLICY_BOOLEAN_KEYS = [
  'privateKnowledge',
  'publicKnowledge',
  'structuredAssets',
  'runtimeParameters',
] as const;
const CONTEXT_POLICY_ALLOWED_KEYS = new Set<string>([
  ...CONTEXT_POLICY_BOOLEAN_KEYS,
  'maxContextTokens',
  'strategy',
]);

export function defaultPromptContextPolicy(): PromptContextPolicy {
  return {
    privateKnowledge: false,
    publicKnowledge: false,
    structuredAssets: false,
    runtimeParameters: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f);
  });
}

function isPromptContextStrategy(
  value: unknown,
): value is PromptContextPolicyStrategy {
  return (
    typeof value === 'string' &&
    (PROMPT_CONTEXT_POLICY_STRATEGIES as readonly string[]).includes(value)
  );
}

function isValidContextTokenLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= PROMPT_CONTEXT_TOKENS_MIN &&
    value <= PROMPT_CONTEXT_TOKENS_MAX
  );
}

export function normalizePromptCategory(
  value: string | null | undefined,
): string {
  if (value === undefined || value === null) return 'general';
  if (typeof value !== 'string') {
    throw new BadRequestException('category must be a string');
  }
  const normalized = value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  if (!normalized) return 'general';
  if (
    normalized.length > PROMPT_CATEGORY_MAX_LENGTH ||
    !CATEGORY_PATTERN.test(normalized)
  ) {
    throw new BadRequestException(
      `category must be a normalized slug up to ${PROMPT_CATEGORY_MAX_LENGTH} characters`,
    );
  }
  return normalized;
}

function normalizePromptTag(value: string): string {
  const normalized = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!normalized) {
    throw new BadRequestException('tags cannot contain empty values');
  }
  if (
    normalized.length > PROMPT_TAG_MAX_LENGTH ||
    containsControlCharacter(normalized)
  ) {
    throw new BadRequestException(
      `each tag must be at most ${PROMPT_TAG_MAX_LENGTH} printable characters`,
    );
  }
  return normalized;
}

export function normalizePromptTags(
  values: string[] | null | undefined,
): string[] {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) {
    throw new BadRequestException('tags must be an array');
  }
  if (values.length > PROMPT_TAGS_MAX_COUNT) {
    throw new BadRequestException(
      `tags cannot contain more than ${PROMPT_TAGS_MAX_COUNT} items`,
    );
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') {
      throw new BadRequestException('each tag must be a string');
    }
    const normalized = normalizePromptTag(value);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

function normalizePromptScenarioKey(value: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new BadRequestException(
      'applicableScenarioKeys cannot contain empty values',
    );
  }
  if (
    normalized.length > PROMPT_SCENARIO_KEY_MAX_LENGTH ||
    !SCENARIO_KEY_PATTERN.test(normalized)
  ) {
    throw new BadRequestException(
      `each scenario key must match ${SCENARIO_KEY_PATTERN} and be at most ${PROMPT_SCENARIO_KEY_MAX_LENGTH} characters`,
    );
  }
  return normalized;
}

export function normalizePromptScenarioKeys(
  values: string[] | null | undefined,
): string[] {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) {
    throw new BadRequestException('applicableScenarioKeys must be an array');
  }
  if (values.length > PROMPT_SCENARIO_KEYS_MAX_COUNT) {
    throw new BadRequestException(
      `applicableScenarioKeys cannot contain more than ${PROMPT_SCENARIO_KEYS_MAX_COUNT} items`,
    );
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') {
      throw new BadRequestException(
        'each applicableScenarioKeys item must be a string',
      );
    }
    const normalized = normalizePromptScenarioKey(value);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function normalizePromptCategoryFilter(
  value: string | null | undefined,
): string | undefined {
  if (value === undefined || value === null || !value.trim()) return undefined;
  return normalizePromptCategory(value);
}

export function normalizePromptTagFilter(
  value: string | null | undefined,
): string | undefined {
  if (value === undefined || value === null || !value.trim()) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException('tag filter must be a string');
  }
  return normalizePromptTag(value);
}

export function normalizePromptScenarioKeyFilter(
  value: string | null | undefined,
): string | undefined {
  if (value === undefined || value === null || !value.trim()) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException('scenarioKey filter must be a string');
  }
  return normalizePromptScenarioKey(value);
}

export function readPromptContextPolicy(value: unknown): PromptContextPolicy {
  const policy = defaultPromptContextPolicy();
  if (!isRecord(value)) return policy;
  for (const key of CONTEXT_POLICY_BOOLEAN_KEYS) {
    if (typeof value[key] === 'boolean') {
      policy[key] = value[key];
    }
  }
  if (isValidContextTokenLimit(value.maxContextTokens)) {
    policy.maxContextTokens = value.maxContextTokens;
  }
  if (isPromptContextStrategy(value.strategy)) {
    policy.strategy = value.strategy;
  }
  return policy;
}

export function normalizePromptContextPolicyInput(
  value: unknown,
  existing?: unknown,
): PromptContextPolicy {
  if (!isRecord(value)) {
    throw new BadRequestException('contextPolicy must be a JSON object');
  }
  for (const key of Object.keys(value)) {
    if (!CONTEXT_POLICY_ALLOWED_KEYS.has(key)) {
      throw new BadRequestException(
        `contextPolicy contains unsupported field "${key}"`,
      );
    }
  }

  const policy = readPromptContextPolicy(existing);
  for (const key of CONTEXT_POLICY_BOOLEAN_KEYS) {
    const candidate = value[key];
    if (candidate === undefined) continue;
    if (typeof candidate !== 'boolean') {
      throw new BadRequestException(
        `contextPolicy.${key} must be a boolean`,
      );
    }
    policy[key] = candidate;
  }

  if (Object.prototype.hasOwnProperty.call(value, 'maxContextTokens')) {
    const candidate = value.maxContextTokens;
    if (candidate === null) {
      delete policy.maxContextTokens;
    } else if (candidate !== undefined) {
      if (!isValidContextTokenLimit(candidate)) {
        throw new BadRequestException(
          `contextPolicy.maxContextTokens must be an integer between ${PROMPT_CONTEXT_TOKENS_MIN} and ${PROMPT_CONTEXT_TOKENS_MAX}`,
        );
      }
      policy.maxContextTokens = candidate;
    }
  }

  if (Object.prototype.hasOwnProperty.call(value, 'strategy')) {
    const candidate = value.strategy;
    if (candidate === null) {
      delete policy.strategy;
    } else if (candidate !== undefined) {
      if (!isPromptContextStrategy(candidate)) {
        throw new BadRequestException(
          `contextPolicy.strategy must be one of ${PROMPT_CONTEXT_POLICY_STRATEGIES.join(', ')}`,
        );
      }
      policy.strategy = candidate;
    }
  }

  return policy;
}

export function normalizePromptMetadataForCreate(
  input: PromptMetadataInput,
): PromptMetadata {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Prompt metadata payload must be an object');
  }
  return {
    category:
      input.category !== undefined
        ? normalizePromptCategory(input.category)
        : 'general',
    tags: input.tags !== undefined ? normalizePromptTags(input.tags) : [],
    applicableScenarioKeys:
      input.applicableScenarioKeys !== undefined
        ? normalizePromptScenarioKeys(input.applicableScenarioKeys)
        : [],
    contextPolicy:
      input.contextPolicy !== undefined
        ? normalizePromptContextPolicyInput(input.contextPolicy)
        : defaultPromptContextPolicy(),
  };
}

export function normalizePromptMetadataForUpdate(
  input: PromptMetadataUpdateInput,
  existing?: PromptMetadataFields,
): Partial<PromptMetadata> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Prompt metadata payload must be an object');
  }
  const data: Partial<PromptMetadata> = {};
  if (input.category !== undefined) {
    data.category = normalizePromptCategory(input.category);
  }
  if (input.tags !== undefined) {
    data.tags = normalizePromptTags(input.tags);
  }
  if (input.applicableScenarioKeys !== undefined) {
    data.applicableScenarioKeys = normalizePromptScenarioKeys(
      input.applicableScenarioKeys,
    );
  }
  if (input.contextPolicy !== undefined) {
    data.contextPolicy = normalizePromptContextPolicyInput(
      input.contextPolicy,
      existing?.contextPolicy,
    );
  }
  if (!Object.keys(data).length) {
    throw new BadRequestException(
      'At least one prompt metadata field is required',
    );
  }
  return data;
}

function readStoredCategory(value: unknown): string {
  if (typeof value !== 'string') return 'general';
  try {
    return normalizePromptCategory(value);
  } catch {
    return 'general';
  }
}

function readStoredTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    try {
      const normalized = normalizePromptTag(item);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        tags.push(normalized);
      }
    } catch {
      continue;
    }
    if (tags.length >= PROMPT_TAGS_MAX_COUNT) break;
  }
  return tags;
}

function readStoredScenarioKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const scenarioKeys: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    try {
      const normalized = normalizePromptScenarioKey(item);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        scenarioKeys.push(normalized);
      }
    } catch {
      continue;
    }
    if (scenarioKeys.length >= PROMPT_SCENARIO_KEYS_MAX_COUNT) break;
  }
  return scenarioKeys;
}

export function presentPromptMetadata(
  prompt: PromptMetadataFields,
): PromptMetadata {
  return {
    category: readStoredCategory(prompt.category),
    tags: readStoredTags(prompt.tags),
    applicableScenarioKeys: readStoredScenarioKeys(
      prompt.applicableScenarioKeys,
    ),
    contextPolicy: readPromptContextPolicy(prompt.contextPolicy),
  };
}
