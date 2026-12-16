import assert from 'node:assert/strict';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { test } from 'node:test';
import { AiCenterController } from '../../modules/ai-center/ai-center.controller';
import { WorkflowController } from '../../modules/ai-center/workflow.controller';
import { BillingController } from '../../modules/billing/billing.controller';
import { PaymentOperationsController } from '../../modules/billing/payment-operations.controller';
import { WalletPricingController } from '../../modules/billing/wallet-pricing.controller';
import { DeveloperController } from '../../modules/developer/developer.controller';
import { FinOpsController } from '../../modules/finops/finops.controller';
import { KnowledgeController } from '../../modules/knowledge/knowledge.controller';
import { ScenarioController } from '../../modules/scenario-catalog/scenario.controller';
import { UsageController } from '../../modules/usage/usage.controller';
import { ModuleEnabledGuard } from './module-enabled.guard';
import { REQUIRED_MODULE_KEY } from './require-module.decorator';

type ControllerClass = new (...args: never[]) => object;

function guardsFor(controller: ControllerClass, method: string) {
  const classGuards =
    Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];
  const methodGuards =
    Reflect.getMetadata(GUARDS_METADATA, controller.prototype[method]) ?? [];
  return [...classGuards, ...methodGuards];
}

function requiredModuleFor(controller: ControllerClass, method: string) {
  return (
    Reflect.getMetadata(REQUIRED_MODULE_KEY, controller.prototype[method]) ??
    Reflect.getMetadata(REQUIRED_MODULE_KEY, controller)
  );
}

function routeMethods(controller: ControllerClass) {
  return Object.getOwnPropertyNames(controller.prototype).filter((method) => {
    if (method === 'constructor') return false;
    const descriptor = Object.getOwnPropertyDescriptor(
      controller.prototype,
      method,
    );
    return Boolean(
      descriptor &&
        typeof descriptor.value === 'function' &&
        Reflect.getMetadata(PATH_METADATA, descriptor.value),
    );
  });
}

function assertProtectedRoutes(
  controller: ControllerClass,
  moduleId: string,
  publicMethods: string[] = [],
) {
  const publicSet = new Set(publicMethods);
  const methods = routeMethods(controller);

  for (const method of methods) {
    if (publicSet.has(method)) continue;
    assert.ok(
      guardsFor(controller, method).includes(ModuleEnabledGuard),
      `${controller.name}.${method} must include ModuleEnabledGuard`,
    );
    assert.equal(
      requiredModuleFor(controller, method),
      moduleId,
      `${controller.name}.${method} must require ${moduleId}`,
    );
  }

  for (const method of publicSet) {
    assert.ok(
      methods.includes(method),
      `${controller.name}.${method} must be an actual route method`,
    );
    assert.ok(
      !guardsFor(controller, method).includes(ModuleEnabledGuard),
      `${controller.name}.${method} must remain available without a module guard`,
    );
  }
}

test('AI and workflow admin routes enforce the AI Center module', () => {
  assertProtectedRoutes(AiCenterController, 'ai-center', ['chat', 'generate']);
  assertProtectedRoutes(WorkflowController, 'ai-center');
  assertProtectedRoutes(ScenarioController, 'ai-center');
});

test('Knowledge admin routes enforce the knowledge module while open API stays public', () => {
  assertProtectedRoutes(KnowledgeController, 'knowledge', [
    'ragQuery',
    'queryBase',
  ]);
});

test('Billing, payment, usage, and FinOps admin routes enforce the billing module', () => {
  assertProtectedRoutes(BillingController, 'billing', ['paymentWebhook']);
  assertProtectedRoutes(PaymentOperationsController, 'billing');
  assertProtectedRoutes(WalletPricingController, 'billing');
  assertProtectedRoutes(UsageController, 'billing');
  assertProtectedRoutes(FinOpsController, 'billing');
});

test('Developer admin routes enforce the developer module', () => {
  assertProtectedRoutes(DeveloperController, 'developer');
});
