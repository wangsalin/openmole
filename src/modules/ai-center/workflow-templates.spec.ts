import assert from 'node:assert/strict';
import test from 'node:test';
import { validateWorkflowGraph } from './workflow-graph';
import {
  findWorkflowTemplate,
  listWorkflowTemplates,
} from './workflow-templates';

test('workflow template catalog exposes valid DAGs for common AI patterns', () => {
  const templates = listWorkflowTemplates();
  assert.ok(templates.length >= 3);
  const keys = templates.map((template) => template.key);
  assert.ok(keys.includes('prompt-sequence'));
  assert.ok(keys.includes('rag-qa'));
  assert.ok(keys.includes('classification-branch'));

  for (const template of templates) {
    assert.ok(template.key);
    assert.ok(template.name);
    assert.ok(template.description);
    assert.ok(template.category);
    assert.ok(template.icon);
    assert.ok(template.defaultName);
    assert.ok(template.defaultDescription);
    assert.ok(template.graph.nodes.length >= 2);
    assert.ok(template.graph.edges.length >= 1);
    const validation = validateWorkflowGraph(template.graph);
    assert.equal(
      validation.valid,
      true,
      `${template.key} should pass graph validation`,
    );
  }
});

test('workflow templates use explicit placeholder bindings instead of unknown IDs', () => {
  const prompt = findWorkflowTemplate('prompt-sequence');
  const rag = findWorkflowTemplate('rag-qa');
  const branch = findWorkflowTemplate('classification-branch');
  assert.ok(prompt);
  assert.ok(rag);
  assert.ok(branch);

  const promptNode = prompt.graph.nodes.find(
    (node) => node.type === 'prompt',
  );
  const llmNode = prompt.graph.nodes.find((node) => node.type === 'llm');
  assert.equal(promptNode?.config.promptKey, 'placeholder.prompt');
  assert.equal(llmNode?.config.routeKey, 'placeholder.route');

  const ragNode = rag.graph.nodes.find((node) => node.type === 'rag');
  assert.equal(ragNode?.config.knowledgeBaseId, undefined);
  assert.equal(ragNode?.config.queryKey, 'query');

  const conditionNode = branch.graph.nodes.find(
    (node) => node.type === 'condition',
  );
  assert.match(String(conditionNode?.config.expression), /^contains:/);
  const branchConditions = branch.graph.edges
    .filter((edge) => edge.source === conditionNode?.id)
    .map((edge) => edge.condition);
  assert.deepEqual(branchConditions.sort(), ['false', 'true']);
});

test('workflow template lookup returns isolated graph copies', () => {
  const first = findWorkflowTemplate('prompt-sequence');
  assert.ok(first);
  first.graph.nodes[0].title = 'mutated';
  first.requiresBindings.push('mutated');
  const second = findWorkflowTemplate('prompt-sequence');
  assert.ok(second);
  assert.notEqual(second.graph.nodes[0].title, 'mutated');
  assert.equal(second.requiresBindings.includes('mutated'), false);
  assert.equal(findWorkflowTemplate('unknown-template'), undefined);
});
