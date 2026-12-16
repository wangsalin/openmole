import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { UsageMaintenanceService } from './usage-maintenance.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'user-a',
  isPlatform: true,
  roleIds: ['role-a'],
};

function createService(overrides: Record<string, unknown> = {}) {
  const cleanupCalls: Array<{ limit: number; scope: unknown }> = [];
  const audits: Array<Record<string, unknown>> = [];
  const prisma = {
    usageOperation: {
      groupBy: async () => [
        { status: 'pending', _count: { _all: 2 } },
        { status: 'succeeded', _count: { _all: 3 } },
      ],
      count: async () => 1,
    },
    walletReservation: {
      groupBy: async () => [
        { status: 'reserved', _count: { _all: 2 } },
        { status: 'released', _count: { _all: 1 } },
      ],
      count: async () => 2,
    },
    $queryRaw: async () => [{ count: 0n }],
  };
  const usage = {
    cleanupExpiredOperations: async (limit: number, scope: unknown) => {
      cleanupCalls.push({ limit, scope });
      return {
        scanned: 2,
        expired: 1,
        failed: 0,
        walletReservations: { scanned: 1, released: 1, failed: 0 },
      };
    },
    ...overrides,
  };
  const audit = {
    write: async (entry: Record<string, unknown>) => {
      audits.push(entry);
    },
  };
  const config = {
    get: () => undefined,
  };
  return {
    service: new UsageMaintenanceService(
      prisma as never,
      usage as never,
      config as never,
      audit as never,
    ),
    cleanupCalls,
    audits,
  };
}

test('manual cleanup uses the current scope, bounded limit, and writes an audit', async () => {
  const { service, cleanupCalls, audits } = createService();
  const result = await service.runManual(
    { limit: 25 },
    tenantContext,
    {
      headers: {},
      method: 'POST',
      ip: '127.0.0.1',
      get: (name: string) =>
        name === 'user-agent' ? 'maintenance-test' : undefined,
    },
  );

  assert.equal(result.status, 'completed');
  assert.equal(result.auditRecorded, true);
  assert.deepEqual(cleanupCalls, [
    { limit: 25, scope: { appId: 'app-a' } },
  ]);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'USAGE_OPERATIONS_CLEANUP');
  assert.equal(audits[0].resource, 'billing.usage_operations');
  assert.equal('reason' in (audits[0].after as object), false);
});

test('maintenance scope rejects a different App for non-super administrators', async () => {
  const { service, cleanupCalls } = createService();

  await assert.rejects(
    service.runManual(
      { appId: 'app-b' },
      { ...tenantContext, isPlatform: false, isAppScope: true },
    ),
    ForbiddenException,
  );
  assert.equal(cleanupCalls.length, 0);
});

test('overlapping cleanup runs are skipped instead of double processing reservations', async () => {
  let releaseCleanup: (value: {
    scanned: number;
    expired: number;
    failed: number;
    walletReservations: { scanned: number; released: number; failed: number };
  }) => void;
  const pendingCleanup = new Promise<{
    scanned: number;
    expired: number;
    failed: number;
    walletReservations: { scanned: number; released: number; failed: number };
  }>((resolve) => {
    releaseCleanup = resolve;
  });
  const { service } = createService({
    cleanupExpiredOperations: async () => pendingCleanup,
  });

  const first = service.runManual({}, tenantContext);
  const second = await service.runManual({}, tenantContext);
  assert.equal(second.status, 'skipped');
  assert.equal(
    second.status === 'skipped' ? second.reason : undefined,
    'already_running',
  );

  releaseCleanup!({
    scanned: 0,
    expired: 0,
    failed: 0,
    walletReservations: { scanned: 0, released: 0, failed: 0 },
  });
  assert.equal((await first).status, 'completed');
});

test('health reports scoped operation, reservation, scheduler, and accounting state', async () => {
  const { service } = createService();
  const health = await service.health({}, tenantContext);

  assert.deepEqual(health.scope, { appId: 'app-a' });
  assert.deepEqual(health.operations.byStatus, {
    pending: 2,
    succeeded: 3,
    failed: 0,
    expired: 0,
  });
  assert.equal(health.operations.total, 5);
  assert.equal(health.operations.stalePending, 1);
  assert.deepEqual(health.walletReservations.byStatus, {
    reserved: 2,
    confirmed: 0,
    released: 1,
  });
  assert.equal(health.walletReservations.expiredReserved, 2);
  assert.equal(health.walletAccounting.inconsistentWallets, 0);
  assert.equal(health.scheduler.enabled, true);
  assert.equal(health.scheduler.intervalMs, 60_000);
});
