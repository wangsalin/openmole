import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffWorkflowGraphs,
  validateWorkflowGraph,
  WorkflowGraph,
} from './workflow-graph';

function graph(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'input',
        type: 'input',
        title: 'Input',
        position: { x: 0, y: 0 },
        config: {},
      },
      {
        id: 'rag',
        type: 'rag',
        title: 'Retrieve',
        position: { x: 260, y: 0 },
        config: { topK: 5 },
      },
      {
        id: 'prompt',
        type: 'prompt',
        title: 'Prompt',
        position: { x: 520, y: 0 },
        config: { promptKey: 'answer' },
      },
      {
        id: 'llm',
        type: 'llm',
        title: 'Generate',
        position: { x: 780, y: 0 },
        config: { routeKey: 'chat' },
      },
      {
        id: 'output',
        type: 'output',
        title: 'Output',
        position: { x: 1040, y: 0 },
        config: { outputKey: 'answer' },
      },
    ],
    edges: [
      { id: 'e1', source: 'input', target: 'rag' },
      { id: 'e2', source: 'rag', target: 'prompt' },
      { id: 'e3', source: 'prompt', target: 'llm' },
      { id: 'e4', source: 'llm', target: 'output' },
    ],
  };
}

test('valid workflow graph returns topological order and no errors', () => {
  const result = validateWorkflowGraph(graph());
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.topologicalOrder, [
    'input',
    'rag',
    'prompt',
    'llm',
    'output',
  ]);
  assert.equal(result.summary.inputCount, 1);
  assert.equal(result.summary.outputCount, 1);
});

test('workflow graph blocks cycles, unreachable nodes, and missing bindings', () => {
  const invalid = graph();
  invalid.nodes.push({
    id: 'orphan',
    type: 'prompt',
    title: 'Orphan',
    position: { x: 0, y: 200 },
    config: {},
  });
  invalid.edges.push({
    id: 'cycle-1',
    source: 'llm',
    target: 'prompt',
  });
  const result = validateWorkflowGraph(invalid);
  const codes = new Set(result.errors.map((item) => item.code));
  assert.equal(result.valid, false);
  assert.ok(codes.has('CYCLE_DETECTED'));
  assert.ok(codes.has('UNREACHABLE_NODE'));
  assert.ok(codes.has('PROMPT_NOT_BOUND'));
});

test('disabled nodes do not create orphan or cycle failures', () => {
  const workflow = graph();
  workflow.nodes.push({
    id: 'disabled',
    type: 'output',
    title: 'Disabled output',
    position: { x: 0, y: 200 },
    config: {},
    enabled: false,
  });
  const result = validateWorkflowGraph(workflow);
  assert.equal(result.valid, true);
  assert.equal(result.summary.enabledNodeCount, 5);
});

test('workflow graph diff identifies added, removed, and changed items', () => {
  const before = graph();
  const after = graph();
  after.nodes[2] = {
    ...after.nodes[2],
    title: 'Updated prompt',
    config: { promptKey: 'answer-v2' },
  };
  after.nodes.push({
    id: 'condition',
    type: 'condition',
    title: 'Condition',
    position: { x: 650, y: 120 },
    config: { expression: 'contains:yes' },
  });
  after.edges = after.edges.filter((edge) => edge.id !== 'e4');
  after.edges.push(
    { id: 'e4', source: 'condition', target: 'output' },
    { id: 'e5', source: 'llm', target: 'condition' },
  );
  const diff = diffWorkflowGraphs(before, after);
  assert.deepEqual(diff.addedNodeIds, ['condition']);
  assert.deepEqual(diff.changedNodeIds, ['prompt']);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.addedEdgeIds, ['e5']);
});
