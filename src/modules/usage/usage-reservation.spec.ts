import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UsageService } from './usage.service';

const now = new Date();

function prismaForQuota(updateCount = 1) {
  const client = {
    tenant: {
      findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }),
    },
    subscription: {
      findFirst: async () => ({
        id: 'subscription-a',
        planId: 'plan-a',
      }),
    },
    feature: {
      findUnique: async () => ({
        id: 'feature-a',
        featureKey: 'ai_text_generate',
        isMetered: true,
        status: 'active',
      }),
    },
    planFeature: {
      findUnique: async () => ({
        enabled: true,
        quotaLimit: 10,
        quotaType: 'count',
      }),
    },
    quotaBucket: {
      findFirst: async () => ({
        id: 'quota-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        featureKey: 'ai_text_generate',
        metric: 'count',
        limit: 10,
        used: 9,
        periodStart: now,
        periodEnd: new Date(now.getTime() + 86_400_000),
      }),
      updateMany: async () => ({ count: updateCount }),
    },
    usageLedger: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'ledger-a',
        ...data,
      }),
    },
  };
  return {
    ...client,
    $transaction: async <T>(
      callback: (tx: typeof client) => Promise<T>,
    ): Promise<T> => callback(client),
  };
}

test('quota reservation increments atomically before provider work', async () => {
  const service = new UsageService(prismaForQuota() as never);
  const entitlement = await service.reserveEntitlement({
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    quantity: 1,
  });

  assert.equal(entitlement.allowed, true);
  assert.equal(entitlement.reservation?.quotaId, 'quota-a');
  assert.equal(entitlement.reservation?.quantity, 1);
});

test('quota reservation fails when the atomic conditional update loses a race', async () => {
  const service = new UsageService(prismaForQuota(0) as never);
  const entitlement = await service.reserveEntitlement({
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    quantity: 1,
  });

  assert.equal(entitlement.allowed, false);
  assert.equal(entitlement.reason, 'quota_exceeded');
});

test('reserved usage writes one ledger without incrementing the quota twice', async () => {
  const service = new UsageService(prismaForQuota() as never);
  const result = await service.recordReserved(
    {
      appId: 'app-a',
      tenantId: 'tenant-a',
      featureKey: 'ai_text_generate',
      metric: 'count',
      quantity: 1,
      sourceType: 'ai_call',
      sourceId: 'call-a',
    },
    {
      quotaId: 'quota-a',
      appId: 'app-a',
      tenantId: 'tenant-a',
      featureKey: 'ai_text_generate',
      metric: 'count',
      quantity: 1,
    },
  );

  assert.equal(result.quotaUpdated, 0);
  assert.equal(result.ledger.id, 'ledger-a');
});

test('entitlement reservation includes wallet points and confirms them with usage', async () => {
  let quotaUpdates = 0;
  let confirmedReservation: string | undefined;
  const prisma = prismaForQuota();
  prisma.planFeature.findUnique = async () => ({
    enabled: true,
    quotaLimit: 10,
    quotaType: 'count',
    unitPricePoints: 2,
  });
  prisma.quotaBucket.updateMany = async () => {
    quotaUpdates += 1;
    return { count: 1 };
  };
  const transactionClient = {
    quotaBucket: prisma.quotaBucket,
    usageLedger: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'ledger-wallet',
        ...data,
      }),
    },
  };
  const walletPoints = {
    reservePointsInTransaction: async () => ({
      reserved: true,
      reservation: {
        reservationId: 'wallet-reservation-a',
        walletId: 'wallet-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        points: 2,
        status: 'reserved',
      },
      availableBalance: 98,
      idempotent: false,
    }),
    confirmReservationInTransaction: async (
      _tx: unknown,
      reservationId: string,
    ) => {
      confirmedReservation = reservationId;
    },
    releaseReservationInTransaction: async () => undefined,
  };
  const service = new UsageService(
    {
      ...prisma,
      $transaction: async (callback: (tx: typeof transactionClient) => unknown) =>
        callback(transactionClient),
    } as never,
    walletPoints as never,
  );

  const entitlement = await service.reserveEntitlement({
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    quantity: 1,
  });

  assert.equal(entitlement.allowed, true);
  assert.equal(quotaUpdates, 1);
  assert.equal(entitlement.reservation?.walletReservation?.points, 2);

  const result = await service.recordReserved(
    {
      appId: 'app-a',
      tenantId: 'tenant-a',
      featureKey: 'ai_text_generate',
      metric: 'count',
      quantity: 1,
      sourceType: 'ai_call',
      sourceId: 'call-wallet',
    },
    entitlement.reservation!,
  );

  assert.equal(result.ledger.id, 'ledger-wallet');
  assert.equal(confirmedReservation, 'wallet-reservation-a');
});

test('failed wallet reservation releases the already reserved quota', async () => {
  let releasedQuota = false;
  const prisma = prismaForQuota();
  prisma.planFeature.findUnique = async () => ({
    enabled: true,
    quotaLimit: 10,
    quotaType: 'count',
    unitPricePoints: 2,
  });
  prisma.quotaBucket.updateMany = async ({
    data,
  }: {
    data: { used?: { decrement?: number } };
  }) => {
    if (data.used?.decrement === 1) releasedQuota = true;
    return { count: 1 };
  };
  const service = new UsageService(
    prisma as never,
    {
      reservePointsInTransaction: async () => ({
        reserved: false,
        reason: 'insufficient_wallet_points',
        availableBalance: 0,
      }),
    } as never,
  );

  const entitlement = await service.reserveEntitlement({
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    quantity: 1,
  });

  assert.equal(entitlement.allowed, false);
  assert.equal(entitlement.reason, 'insufficient_wallet_points');
  assert.equal(releasedQuota, true);
});
