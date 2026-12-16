import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { WorkflowController } from './workflow.controller';

test('workflow run endpoints declare read and execution permissions', () => {
  const expected: Array<[keyof WorkflowController, string]> = [
    ['list', 'ai.workflow.read'],
    ['templates', 'ai.workflow.read'],
    ['detail', 'ai.workflow.read'],
    ['create', 'ai.workflow.create'],
    ['testNode', 'ai.workflow.test-run'],
    ['listRuns', 'ai.workflow.read'],
    ['runDetail', 'ai.workflow.read'],
    ['submitRun', 'ai.workflow.test-run'],
    ['cancelRun', 'ai.workflow.test-run'],
  ];
  for (const [method, permission] of expected) {
    const metadata = Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      WorkflowController.prototype[method],
    ) as string[] | undefined;
    assert.deepEqual(metadata, [permission]);
  }
});
