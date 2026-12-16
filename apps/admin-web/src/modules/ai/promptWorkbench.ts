import type {
  AiPrompt,
  AiPromptContextPolicy,
  AiPromptContextStrategy,
  AiPromptMetadata,
} from '../../types/ai';

export interface PromptToken {
  type: 'text' | 'variable';
  text: string;
  variable?: string;
}

export interface PromptSection {
  role: 'system' | 'user' | 'assistant' | 'content';
  label: string;
  content: string;
}

export interface PromptLineDiff {
  type: 'same' | 'added' | 'removed';
  line: string;
}

export interface PromptSchemaSummary {
  schema: Record<string, unknown>;
  declaredVariables: string[];
  missingInSchema: string[];
  unusedInSchema: string[];
}

export interface PromptContextPolicyDraft {
  privateKnowledge: boolean;
  publicKnowledge: boolean;
  structuredAssets: boolean;
  runtimeParameters: boolean;
  maxContextTokens: string;
  strategy: '' | AiPromptContextStrategy;
}

export interface PromptMetadataDraft {
  category: string;
  tagsText: string;
  scenarioKeysText: string;
  contextPolicy: PromptContextPolicyDraft;
}

export const PROMPT_METADATA_LIMITS = {
  categoryMaxLength: 48,
  tagsMaxCount: 20,
  tagMaxLength: 40,
  scenarioKeysMaxCount: 20,
  scenarioKeyMaxLength: 80,
  minContextTokens: 256,
  maxContextTokens: 128000,
} as const;

export const PROMPT_CATEGORY_OPTIONS = [
  { value: 'general', label: '通用' },
  { value: 'customer_service', label: '客服问答' },
  { value: 'knowledge_qa', label: '知识库问答' },
  { value: 'document_processing', label: '文档处理' },
  { value: 'workflow', label: '工作流' },
  { value: 'marketing', label: '营销生成' },
  { value: 'other', label: '其他' },
] as const;

export const PROMPT_CONTEXT_SOURCE_OPTIONS = [
  {
    key: 'privateKnowledge',
    label: '租户私有知识',
    hint: '当前租户知识库与 RAG 检索结果',
  },
  {
    key: 'publicKnowledge',
    label: '公共知识',
    hint: '已发布的公共知识文档',
  },
  {
    key: 'structuredAssets',
    label: '结构化资产',
    hint: '结构化数据、文件字段与业务对象',
  },
  {
    key: 'runtimeParameters',
    label: '运行时参数',
    hint: '调用方传入的上下文与变量',
  },
] as const;

export const PROMPT_CONTEXT_STRATEGY_OPTIONS: Array<{
  value: AiPromptContextStrategy;
  label: string;
}> = [
  { value: 'balanced', label: '均衡' },
  { value: 'precision', label: '精度优先' },
  { value: 'compact', label: '紧凑节省' },
];

const PROMPT_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const PROMPT_SCENARIO_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Prompt identifiers may contain user input, so reject ASCII control characters explicitly.
// eslint-disable-next-line no-control-regex
const PROMPT_CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function isPromptContextStrategy(
  value: unknown,
): value is AiPromptContextStrategy {
  return PROMPT_CONTEXT_STRATEGY_OPTIONS.some(
    (option) => option.value === value,
  );
}

export function normalizePromptCategory(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
}

export function promptCategoryLabel(value?: string): string {
  const normalized = normalizePromptCategory(value ?? '') || 'general';
  return (
    PROMPT_CATEGORY_OPTIONS.find((option) => option.value === normalized)
      ?.label ?? normalized
  );
}

export function normalizePromptContextPolicy(
  value: unknown,
): AiPromptContextPolicy {
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const policy: AiPromptContextPolicy = {
    privateKnowledge: record.privateKnowledge === true,
    publicKnowledge: record.publicKnowledge === true,
    structuredAssets: record.structuredAssets === true,
    runtimeParameters: record.runtimeParameters === true,
  };
  if (
    typeof record.maxContextTokens === 'number' &&
    Number.isInteger(record.maxContextTokens) &&
    record.maxContextTokens >= PROMPT_METADATA_LIMITS.minContextTokens &&
    record.maxContextTokens <= PROMPT_METADATA_LIMITS.maxContextTokens
  ) {
    policy.maxContextTokens = record.maxContextTokens;
  }
  if (isPromptContextStrategy(record.strategy)) {
    policy.strategy = record.strategy;
  }
  return policy;
}

export function createPromptMetadataDraft(
  prompt?: Pick<
    AiPrompt,
    'category' | 'tags' | 'applicableScenarioKeys' | 'contextPolicy'
  > | null,
): PromptMetadataDraft {
  const policy = normalizePromptContextPolicy(prompt?.contextPolicy);
  return {
    category: prompt?.category?.trim() || 'general',
    tagsText: Array.isArray(prompt?.tags) ? prompt.tags.join(', ') : '',
    scenarioKeysText: Array.isArray(prompt?.applicableScenarioKeys)
      ? prompt.applicableScenarioKeys.join(', ')
      : '',
    contextPolicy: {
      privateKnowledge: policy.privateKnowledge,
      publicKnowledge: policy.publicKnowledge,
      structuredAssets: policy.structuredAssets,
      runtimeParameters: policy.runtimeParameters,
      maxContextTokens:
        policy.maxContextTokens !== undefined
          ? String(policy.maxContextTokens)
          : '',
      strategy: policy.strategy ?? '',
    },
  };
}

function splitPromptListInput(raw: string): string[] {
  return raw
    .split(/[,，;\n；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parsePromptTagsInput(raw: string): {
  values: string[];
  error: string | null;
} {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const item of splitPromptListInput(raw)) {
    const normalized = item
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (normalized.length > PROMPT_METADATA_LIMITS.tagMaxLength) {
      return {
        values: [],
        error: `单个标签不能超过 ${PROMPT_METADATA_LIMITS.tagMaxLength} 个字符`,
      };
    }
    if (PROMPT_CONTROL_CHARACTER_PATTERN.test(normalized)) {
      return { values: [], error: '标签不能包含控制字符' };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      values.push(normalized);
    }
  }
  if (values.length > PROMPT_METADATA_LIMITS.tagsMaxCount) {
    return {
      values: [],
      error: `标签最多 ${PROMPT_METADATA_LIMITS.tagsMaxCount} 个`,
    };
  }
  return { values, error: null };
}

export function parsePromptScenarioKeysInput(raw: string): {
  values: string[];
  error: string | null;
} {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const item of splitPromptListInput(raw)) {
    if (
      item.length > PROMPT_METADATA_LIMITS.scenarioKeyMaxLength ||
      !PROMPT_SCENARIO_KEY_PATTERN.test(item)
    ) {
      return {
        values: [],
        error: `适用场景 Key 需匹配字母、数字、点、下划线或连字符，且不超过 ${PROMPT_METADATA_LIMITS.scenarioKeyMaxLength} 个字符`,
      };
    }
    if (!seen.has(item)) {
      seen.add(item);
      values.push(item);
    }
  }
  if (values.length > PROMPT_METADATA_LIMITS.scenarioKeysMaxCount) {
    return {
      values: [],
      error: `适用场景 Key 最多 ${PROMPT_METADATA_LIMITS.scenarioKeysMaxCount} 个`,
    };
  }
  return { values, error: null };
}

export function buildPromptMetadataFromDraft(
  draft: PromptMetadataDraft,
): { metadata: AiPromptMetadata | null; error: string | null } {
  const category = normalizePromptCategory(draft.category);
  if (
    category.length > PROMPT_METADATA_LIMITS.categoryMaxLength ||
    !PROMPT_CATEGORY_PATTERN.test(category)
  ) {
    return {
      metadata: null,
      error: '分类需为小写字母、数字、连字符或下划线组成的规范化标识',
    };
  }

  const tags = parsePromptTagsInput(draft.tagsText);
  if (tags.error) return { metadata: null, error: tags.error };
  const scenarioKeys = parsePromptScenarioKeysInput(draft.scenarioKeysText);
  if (scenarioKeys.error) {
    return { metadata: null, error: scenarioKeys.error };
  }

  let maxContextTokens: number | undefined;
  const maxContextTokensRaw = draft.contextPolicy.maxContextTokens.trim();
  if (maxContextTokensRaw) {
    if (!/^\d+$/.test(maxContextTokensRaw)) {
      return {
        metadata: null,
        error: '最大上下文 Token 必须为整数',
      };
    }
    const parsed = Number(maxContextTokensRaw);
    if (
      !Number.isInteger(parsed) ||
      parsed < PROMPT_METADATA_LIMITS.minContextTokens ||
      parsed > PROMPT_METADATA_LIMITS.maxContextTokens
    ) {
      return {
        metadata: null,
        error: `最大上下文 Token 需在 ${PROMPT_METADATA_LIMITS.minContextTokens} 到 ${PROMPT_METADATA_LIMITS.maxContextTokens} 之间`,
      };
    }
    maxContextTokens = parsed;
  }

  const strategy = draft.contextPolicy.strategy;
  if (strategy && !isPromptContextStrategy(strategy)) {
    return { metadata: null, error: '上下文策略不在允许范围内' };
  }

  const contextPolicy: AiPromptContextPolicy = {
    privateKnowledge: draft.contextPolicy.privateKnowledge,
    publicKnowledge: draft.contextPolicy.publicKnowledge,
    structuredAssets: draft.contextPolicy.structuredAssets,
    runtimeParameters: draft.contextPolicy.runtimeParameters,
    ...(maxContextTokens !== undefined ? { maxContextTokens } : {}),
    ...(strategy ? { strategy } : {}),
  };

  return {
    metadata: {
      category,
      tags: tags.values,
      applicableScenarioKeys: scenarioKeys.values,
      contextPolicy,
    },
    error: null,
  };
}

const VARIABLE_PATTERN = /{{\s*([\w.-]+)\s*}}/g;
const SECTION_ROLES: Record<string, 'system' | 'user' | 'assistant'> = {
  system: 'system',
  user: 'user',
  assistant: 'assistant',
};

export function extractPromptVariables(content: string): string[] {
  const seen = new Set<string>();
  const variables: string[] = [];
  for (const match of content.matchAll(VARIABLE_PATTERN)) {
    const key = match[1];
    if (!seen.has(key)) {
      seen.add(key);
      variables.push(key);
    }
  }
  return variables;
}

export function tokenizePrompt(content: string): PromptToken[] {
  const tokens: PromptToken[] = [];
  let cursor = 0;
  for (const match of content.matchAll(VARIABLE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      tokens.push({ type: 'text', text: content.slice(cursor, index) });
    }
    tokens.push({
      type: 'variable',
      text: match[0],
      variable: match[1],
    });
    cursor = index + match[0].length;
  }
  if (cursor < content.length) {
    tokens.push({ type: 'text', text: content.slice(cursor) });
  }
  return tokens.length ? tokens : [{ type: 'text', text: '' }];
}

export function parsePromptSchema(raw: string): {
  schema: Record<string, unknown>;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { schema: {}, error: null };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { schema: {}, error: '变量 Schema 必须是 JSON 对象' };
    }
    return { schema: parsed as Record<string, unknown>, error: null };
  } catch {
    return { schema: {}, error: '变量 Schema 必须是有效 JSON' };
  }
}

export function normalizePromptSchema(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (Array.isArray(value)) {
    return Object.fromEntries(
      value
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .map((item) => [item.trim(), { type: 'string' }]),
    );
  }
  if (typeof value === 'object') {
    return value as Record<string, unknown>;
  }
  return {};
}

export function summarizePromptSchema(
  content: string,
  schema: Record<string, unknown>,
): PromptSchemaSummary {
  const variables = extractPromptVariables(content);
  const declared = Object.keys(schema);
  return {
    schema,
    declaredVariables: declared,
    missingInSchema: variables.filter(
      (key) =>
        !declared.some(
          (declaredKey) =>
            key === declaredKey || key.startsWith(`${declaredKey}.`),
        ),
    ),
    unusedInSchema: declared.filter(
      (declaredKey) =>
        !variables.some(
          (key) => key === declaredKey || key.startsWith(`${declaredKey}.`),
        ),
    ),
  };
}

function sampleValueForDefinition(definition: unknown): unknown {
  if (
    definition === null ||
    typeof definition === 'string' ||
    typeof definition === 'number' ||
    typeof definition === 'boolean'
  ) {
    return definition;
  }
  if (Array.isArray(definition)) return [];
  if (!definition || typeof definition !== 'object') return '';
  const record = definition as Record<string, unknown>;
  for (const key of ['example', 'default', 'value']) {
    if (record[key] !== undefined) return record[key];
  }
  if (Array.isArray(record.enum) && record.enum.length > 0) {
    return record.enum[0];
  }
  switch (String(record.type ?? '').toLowerCase()) {
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return false;
    case 'array':
      return record.items === undefined
        ? []
        : [sampleValueForDefinition(record.items)];
    case 'object': {
      const properties = record.properties;
      if (properties && typeof properties === 'object' && !Array.isArray(properties)) {
        return Object.fromEntries(
          Object.entries(properties as Record<string, unknown>).map(
            ([key, value]) => [key, sampleValueForDefinition(value)],
          ),
        );
      }
      return {};
    }
    default:
      return '';
  }
}

function definitionForVariable(
  schema: Record<string, unknown>,
  key: string,
): unknown {
  if (Object.prototype.hasOwnProperty.call(schema, key)) return schema[key];
  let current: unknown = schema;
  for (const segment of key.split('.')) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    const record = current as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(record, segment)) {
      current = record[segment];
      continue;
    }
    const properties = record.properties;
    if (
      properties &&
      typeof properties === 'object' &&
      !Array.isArray(properties) &&
      Object.prototype.hasOwnProperty.call(properties, segment)
    ) {
      current = (properties as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

export function buildPromptSampleVariables(
  content: string,
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const sample: Record<string, unknown> = {};
  for (const key of extractPromptVariables(content)) {
    sample[key] = sampleValueForDefinition(definitionForVariable(schema, key));
  }
  return sample;
}

function sectionRole(value: string): 'system' | 'user' | 'assistant' | null {
  return SECTION_ROLES[value.trim().toLowerCase()] ?? null;
}

export function splitPromptSections(content: string): PromptSection[] {
  const tagSections: PromptSection[] = [];
  const tagPattern = /<(system|user|assistant)>([\s\S]*?)<\/\1>/gi;
  let cursor = 0;
  for (const match of content.matchAll(tagPattern)) {
    const role = sectionRole(match[1]);
    if (!role) continue;
    const index = match.index ?? 0;
    if (content.slice(cursor, index).trim()) {
      tagSections.push({
        role: 'content',
        label: '模板内容',
        content: content.slice(cursor, index).trim(),
      });
    }
    tagSections.push({
      role,
      label: role.toUpperCase(),
      content: match[2].trim(),
    });
    cursor = index + match[0].length;
  }
  if (tagSections.length) {
    if (content.slice(cursor).trim()) {
      tagSections.push({
        role: 'content',
        label: '模板内容',
        content: content.slice(cursor).trim(),
      });
    }
    return tagSections;
  }

  const sections: PromptSection[] = [];
  let currentRole: 'content' | 'system' | 'user' | 'assistant' = 'content';
  let buffer: string[] = [];
  const flush = () => {
    const text = buffer.join('\n').trim();
    if (!text) return;
    sections.push({
      role: currentRole,
      label: currentRole === 'content' ? '模板内容' : currentRole.toUpperCase(),
      content: text,
    });
  };
  for (const line of content.split(/\r?\n/)) {
    const heading = line.match(/^\s*#{1,3}\s*(system|user|assistant)\s*:?\s*$/i);
    const bracket = line.match(/^\s*\[(system|user|assistant)\]\s*:?\s*$/i);
    const role = sectionRole(heading?.[1] ?? bracket?.[1] ?? '');
    if (role) {
      flush();
      buffer = [];
      currentRole = role;
      continue;
    }
    buffer.push(line);
  }
  flush();
  return sections.length
    ? sections
    : [{ role: 'content', label: '模板内容', content: content.trim() }];
}

export function buildPromptLineDiff(
  previousContent: string,
  nextContent: string,
): PromptLineDiff[] {
  const toLines = (content: string) =>
    content === '' ? [] : content.split(/\r?\n/);
  const previous = toLines(previousContent);
  const next = toLines(nextContent);
  const table = Array.from({ length: previous.length + 1 }, () =>
    new Array<number>(next.length + 1).fill(0),
  );
  for (let i = previous.length - 1; i >= 0; i -= 1) {
    for (let j = next.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        previous[i] === next[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const diff: PromptLineDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < previous.length && j < next.length) {
    if (previous[i] === next[j]) {
      diff.push({ type: 'same', line: previous[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      diff.push({ type: 'removed', line: previous[i] });
      i += 1;
    } else {
      diff.push({ type: 'added', line: next[j] });
      j += 1;
    }
  }
  while (i < previous.length) {
    diff.push({ type: 'removed', line: previous[i] });
    i += 1;
  }
  while (j < next.length) {
    diff.push({ type: 'added', line: next[j] });
    j += 1;
  }
  return diff;
}
