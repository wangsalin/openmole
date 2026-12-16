import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  WorkflowGraph,
  WorkflowTemplate,
} from '../../types/workflow';
import {
  buildNodeTestPayload,
  buildTemplateCreateDraft,
  formatNodeTestCost,
  formatNodeTestLatency,
  nodeTestStatusLabel,
  parseJsonObjectField,
  requiredUpstreamNodeIds,
} from './workflowStudio';

const graph: WorkflowGraph = {
  nodes: [
    {
      id: 'input',
      type: 'input',
      title: 'Input',
      position: { x: 0, y: 0 },
      config: {},
    },
    {
      id: 'condition',
      type: 'condition',
      title: 'Condition',
      position: { x: 200, y: 0 },
      config: { expression: 'contains:退款' },
    },
    {
      id: 'output',
      type: 'output',
      title: 'Output',
      position: { x: 400, y: 0 },
      config: { outputKey: 'result' },
    },
  ],
  edges: [
    { id: 'e1', source: 'input', target: 'condition' },
    { id: 'e2', source: 'condition', target: 'output' },
  ],
};

const template: WorkflowTemplate = {
  key: 'demo-template',
  name: 'Demo Template',
  description: 'Template description',
  category: 'Demo',
  icon: 'git-branch',
  defaultName: '默认名称',
  defaultDescription: '默认说明',
  graph,
  requiresBindings: ['绑定说明'],
};

test('parseJsonObjectField validates JSON objects with readable errors', () => {
  assert.deepEqual(parseJsonObjectField('', '测试输入'), { value: {} });
  assert.deepEqual(parseJsonObjectField('{"query":"hi"}', '测试输入'), {
    value: { query: 'hi' },
  });
  assert.equal(
    parseJsonObjectField('{bad', '测试输入').error,
    '测试输入必须是有效 JSON',
  );
  assert.equal(
    parseJsonObjectField('[]', '测试输入').error,
    '测试输入必须是 JSON 对象',
  );
});

test('buildNodeTestPayload supports local and live modes', () => {
  const local = buildNodeTestPayload({
    nodeKey: 'condition',
    graph,
    inputText: '{"text":"退款"}',
    mockContextText:
      '{"upstream":{"input":{"text":"退款"}}}',
    live: false,
    tenantId: 'tenant-1',
  });
  assert.equal('error' in local, false);
  assert.equal(local.payload?.mode, 'dry-run');
  assert.deepEqual(local.payload?.mockContext, {
    upstream: { input: { text: '退款' } },
  });
  assert.equal('tenantId' in (local.payload ?? {}), false);

  const live = buildNodeTestPayload({
    nodeKey: 'llm',
    graph,
    inputText: '{"query":"hello"}',
    mockContextText: '',
    live: true,
    tenantId: 'tenant-1',
    featureKey: 'ai_text_generate',
    timeoutMs: 5_000,
  });
  assert.equal(live.payload?.mode, 'live');
  assert.equal(live.payload?.tenantId, 'tenant-1');
  assert.equal(live.payload?.featureKey, 'ai_text_generate');
  assert.equal(live.payload?.timeoutMs, 5_000);
  assert.equal('mockContext' in (live.payload ?? {}), false);

  const invalid = buildNodeTestPayload({
    nodeKey: 'llm',
    graph,
    inputText: '[]',
    mockContextText: '',
    live: false,
  });
  assert.equal(invalid.error, '测试输入必须是 JSON 对象');
});

test('workflow studio helpers resolve upstream ids and format node test output', () => {
  assert.deepEqual(requiredUpstreamNodeIds(graph, 'condition'), ['input']);
  assert.deepEqual(requiredUpstreamNodeIds(graph, 'input'), []);
  assert.deepEqual(requiredUpstreamNodeIds(graph, undefined), []);
  assert.equal(formatNodeTestLatency(12.4), '12 ms');
  assert.equal(formatNodeTestLatency(1_250), '1.25 s');
  assert.equal(formatNodeTestLatency(undefined), '—');
  assert.equal(formatNodeTestCost(0), '0');
  assert.equal(formatNodeTestCost(0.00048), '0.00048');
  assert.equal(nodeTestStatusLabel('succeeded'), '成功');
  assert.equal(nodeTestStatusLabel('rejected'), '配额拒绝');
  assert.deepEqual(buildTemplateCreateDraft(template), {
    workflowKey: '',
    name: '默认名称',
    description: '默认说明',
  });
});
