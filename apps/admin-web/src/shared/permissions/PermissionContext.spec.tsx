import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PermissionProvider,
  createPermissionChecker,
  isPermissionGranted,
  usePermissions,
} from './PermissionContext';
import {
  canReadTenantOperation,
  canWriteTenantOperation,
  filterReadableTenantOperationTabs,
  hasTenantOperationReadAccess,
} from './tenantOperations';

function PermissionProbe({ permissionKey }: { permissionKey: string }) {
  const permissions = usePermissions();
  return <span>{permissions.can(permissionKey) ? 'allowed' : 'denied'}</span>;
}

test('platform super administrators can use every operation', () => {
  const checker = createPermissionChecker({
    isPlatformSuperAdmin: true,
    permissionKeys: new Set<string>(),
  });

  assert.equal(checker.can('system.backup.run'), true);
  assert.equal(checker.canAny(['system.backup.run', 'system.backup.update']), true);
  assert.equal(checker.canAll(['system.backup.run', 'system.backup.update']), true);
});

test('provided permission sets only grant explicit operations', () => {
  const checker = createPermissionChecker({
    permissionKeys: new Set([
      'ai.prompt.read',
      'ai.prompt.publish',
    ]),
  });

  assert.equal(checker.permissionSetProvided, true);
  assert.equal(checker.can('ai.prompt.publish'), true);
  assert.equal(checker.can('ai.prompt.test-run'), false);
  assert.equal(checker.canAny(['ai.prompt.test-run', 'ai.prompt.publish']), true);
  assert.equal(checker.canAll(['ai.prompt.publish', 'ai.prompt.test-run']), false);
  assert.equal(checker.can(''), false);
});

test('an empty permission set is still treated as an explicit restriction', () => {
  const checker = createPermissionChecker({ permissionKeys: [] });

  assert.equal(checker.permissionSetProvided, true);
  assert.equal(checker.can('identity.user.delete'), false);
  assert.equal(checker.canAll([]), true);
  assert.equal(checker.canAny([]), false);
});

test('missing permission sets keep mock and standalone pages usable', () => {
  assert.equal(
    isPermissionGranted('system.backup.run', {
      permissionSetProvided: false,
    }),
    true,
  );
  assert.equal(isPermissionGranted('system.backup.run', {}), true);
});

test('permission provider exposes the resolved checker to page components', () => {
  const denied = renderToStaticMarkup(
    <PermissionProvider
      permissionKeys={['ai.scenario.read']}
      isPlatformSuperAdmin={false}
    >
      <PermissionProbe permissionKey="ai.scenario.create" />
    </PermissionProvider>,
  );
  const allowed = renderToStaticMarkup(
    <PermissionProvider
      permissionKeys={['ai.scenario.create']}
      isPlatformSuperAdmin={false}
    >
      <PermissionProbe permissionKey="ai.scenario.create" />
    </PermissionProvider>,
  );
  const superAdmin = renderToStaticMarkup(
    <PermissionProvider
      permissionKeys={[]}
      isPlatformSuperAdmin
    >
      <PermissionProbe permissionKey="system.backup.run" />
    </PermissionProvider>,
  );
  const withoutProvider = renderToStaticMarkup(
    <PermissionProbe permissionKey="billing.payment.update" />,
  );

  assert.match(denied, />denied</);
  assert.match(allowed, />allowed</);
  assert.match(superAdmin, />allowed</);
  assert.match(withoutProvider, />allowed</);
});

test('tenant operations filter read tabs and gate writes by exact backend permissions', () => {
  const tabs = [
    { key: 'subscriptions' as const, label: '订阅' },
    { key: 'orders' as const, label: '订单' },
    { key: 'ledger' as const, label: '用量' },
    { key: 'quotas' as const, label: '配额' },
    { key: 'audit' as const, label: '审计' },
  ];
  const checker = createPermissionChecker({
    permissionKeys: [
      'billing.subscription.read',
      'billing.subscription.create',
      'billing.order.read',
      'system.audit.read',
    ],
  });

  assert.deepEqual(
    filterReadableTenantOperationTabs(tabs, checker).map((tab) => tab.key),
    ['subscriptions', 'orders', 'audit'],
  );
  assert.equal(canReadTenantOperation('subscriptions', checker), true);
  assert.equal(canWriteTenantOperation('subscriptions', checker), true);
  assert.equal(canWriteTenantOperation('ledger', checker), false);
  assert.equal(canWriteTenantOperation('quotas', checker), false);
  assert.equal(hasTenantOperationReadAccess(checker), true);
});

test('tenant operation helpers remain usable without a permission snapshot', () => {
  const checker = createPermissionChecker();

  assert.equal(canReadTenantOperation('ledger', checker), true);
  assert.equal(canWriteTenantOperation('quotas', checker), true);
  assert.equal(hasTenantOperationReadAccess(checker), true);
});
