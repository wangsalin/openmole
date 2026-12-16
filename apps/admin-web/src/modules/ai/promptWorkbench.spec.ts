import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPromptLineDiff,
  buildPromptMetadataFromDraft,
  buildPromptSampleVariables,
  createPromptMetadataDraft,
  extractPromptVariables,
  normalizePromptContextPolicy,
  normalizePromptSchema,
  parsePromptScenarioKeysInput,
  parsePromptSchema,
  parsePromptTagsInput,
  promptCategoryLabel,
  splitPromptSections,
  summarizePromptSchema,
  tokenizePrompt,
} from './promptWorkbench';

test('prompt variables are extracted once and tokenized for safe highlighting', () => {
  const content = 'Hi {{ name }}, welcome {{user.name}} and {{name}}';
  assert.deepEqual(extractPromptVariables(content), ['name', 'user.name']);
  const tokens = tokenizePrompt(content);
  assert.deepEqual(
    tokens
      .filter((token) => token.type === 'variable')
      .map((token) => token.variable),
    ['name', 'user.name', 'name'],
  );
  assert.equal(tokens[1]?.text, '{{ name }}');
  assert.equal(tokens.filter((token) => token.type === 'text').length, 3);
});

test('prompt schema parsing validates JSON objects and normalizes legacy arrays', () => {
  assert.equal(parsePromptSchema('').error, null);
  assert.match(parsePromptSchema('not-json').error ?? '', /有效 JSON/);
  assert.match(parsePromptSchema('[]').error ?? '', /JSON 对象/);
  assert.deepEqual(parsePromptSchema('{"brand":{"type":"string"}}').schema, {
    brand: { type: 'string' },
  });
  assert.deepEqual(normalizePromptSchema(['brand', 'question']), {
    brand: { type: 'string' },
    question: { type: 'string' },
  });
  assert.deepEqual(normalizePromptSchema('invalid'), {});
});

test('prompt schema summary handles nested variable paths', () => {
  const content = '{{brand}} {{user.name}}';
  const summary = summarizePromptSchema(content, {
    brand: { type: 'string' },
    user: { type: 'object' },
    unused: { type: 'string' },
  });
  assert.deepEqual(summary.declaredVariables, ['brand', 'user', 'unused']);
  assert.deepEqual(summary.missingInSchema, []);
  assert.deepEqual(summary.unusedInSchema, ['unused']);

  const missing = summarizePromptSchema(content, {
    brand: { type: 'string' },
  });
  assert.deepEqual(missing.missingInSchema, ['user.name']);
});

test('sample variables follow schema examples and nested property definitions', () => {
  const sample = buildPromptSampleVariables(
    '{{brand}} {{count}} {{enabled}} {{user.name}}',
    {
      brand: { type: 'string', example: 'OpenMole' },
      count: { type: 'number' },
      enabled: { type: 'boolean' },
      user: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'Ada' },
        },
      },
    },
  );
  assert.deepEqual(sample, {
    brand: 'OpenMole',
    count: 0,
    enabled: false,
    'user.name': 'Ada',
  });
});

test('prompt sections support role tags and markdown headings', () => {
  const tagged = splitPromptSections(
    '<system>You are {{brand}}.</system>\n<user>Question: {{question}}</user>',
  );
  assert.deepEqual(
    tagged.map((section) => ({
      role: section.role,
      content: section.content,
    })),
    [
      { role: 'system', content: 'You are {{brand}}.' },
      { role: 'user', content: 'Question: {{question}}' },
    ],
  );

  const headings = splitPromptSections(
    '## System\nAnswer carefully.\n## User\nHello {{name}}',
  );
  assert.deepEqual(
    headings.map((section) => section.role),
    ['system', 'user'],
  );
});

test('prompt line diff produces readable additions and removals', () => {
  assert.deepEqual(buildPromptLineDiff('a\nb', 'a\nc\nb'), [
    { type: 'same', line: 'a' },
    { type: 'added', line: 'c' },
    { type: 'same', line: 'b' },
  ]);
  assert.deepEqual(buildPromptLineDiff('', 'hello'), [
    { type: 'added', line: 'hello' },
  ]);
  assert.deepEqual(buildPromptLineDiff('old', 'new'), [
    { type: 'removed', line: 'old' },
    { type: 'added', line: 'new' },
  ]);
});

test('prompt metadata draft defaults legacy data and normalizes safe policy fields', () => {
  const legacyDraft = createPromptMetadataDraft({
    category: undefined,
    tags: undefined,
    applicableScenarioKeys: undefined,
    contextPolicy: {
      privateKnowledge: true,
      runtimeParameters: false,
      maxContextTokens: 4096,
      strategy: 'balanced',
      unsafe: 'ignored',
    } as never,
  });
  assert.equal(legacyDraft.category, 'general');
  assert.equal(legacyDraft.tagsText, '');
  assert.equal(legacyDraft.scenarioKeysText, '');
  assert.deepEqual(normalizePromptContextPolicy(legacyDraft.contextPolicy), {
    privateKnowledge: true,
    publicKnowledge: false,
    structuredAssets: false,
    runtimeParameters: false,
    strategy: 'balanced',
  });
  assert.equal(legacyDraft.contextPolicy.maxContextTokens, '4096');
  assert.equal(legacyDraft.contextPolicy.strategy, 'balanced');

  const built = buildPromptMetadataFromDraft({
    category: ' Customer Service ',
    tagsText: ' VIP, vip，FAQ；',
    scenarioKeysText: 'support.answer, customer-service, support.answer',
    contextPolicy: {
      privateKnowledge: true,
      publicKnowledge: true,
      structuredAssets: false,
      runtimeParameters: true,
      maxContextTokens: '8192',
      strategy: 'precision',
    },
  });
  assert.equal(built.error, null);
  assert.deepEqual(built.metadata, {
    category: 'customer-service',
    tags: ['vip', 'faq'],
    applicableScenarioKeys: ['support.answer', 'customer-service'],
    contextPolicy: {
      privateKnowledge: true,
      publicKnowledge: true,
      structuredAssets: false,
      runtimeParameters: true,
      maxContextTokens: 8192,
      strategy: 'precision',
    },
  });
  assert.equal(promptCategoryLabel('customer_service'), '客服问答');
  assert.equal(promptCategoryLabel('custom-slug'), 'custom-slug');
});

test('prompt metadata validation enforces collection and context token limits', () => {
  assert.deepEqual(parsePromptTagsInput('A, a, B'), {
    values: ['a', 'b'],
    error: null,
  });
  assert.match(
    parsePromptTagsInput(Array.from({ length: 21 }, (_, index) => `t${index}`).join(',')).error ?? '',
    /最多 20/,
  );
  assert.match(parsePromptTagsInput('x'.repeat(41)).error ?? '', /40/);
  assert.deepEqual(parsePromptScenarioKeysInput('support.answer, support.answer'), {
    values: ['support.answer'],
    error: null,
  });
  assert.match(parsePromptScenarioKeysInput('bad key').error ?? '', /适用场景/);

  const baseDraft = createPromptMetadataDraft();
  assert.match(
    buildPromptMetadataFromDraft({ ...baseDraft, category: 'invalid category!' }).error ?? '',
    /分类/,
  );
  assert.match(
    buildPromptMetadataFromDraft({
      ...baseDraft,
      contextPolicy: { ...baseDraft.contextPolicy, maxContextTokens: '128' },
    }).error ?? '',
    /256/,
  );
  assert.match(
    buildPromptMetadataFromDraft({
      ...baseDraft,
      contextPolicy: { ...baseDraft.contextPolicy, maxContextTokens: '4096.5' },
    }).error ?? '',
    /整数/,
  );
  assert.match(
    buildPromptMetadataFromDraft({
      ...baseDraft,
      contextPolicy: {
        ...baseDraft.contextPolicy,
        strategy: 'unsupported' as never,
      },
    }).error ?? '',
    /上下文策略/,
  );
});
