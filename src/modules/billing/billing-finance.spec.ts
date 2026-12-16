import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../../common/types/authenticated-request';
import { BillingService } from './billing.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  roleIds: ['role-a'],
};

function serviceWith(
  prisma: Record<string, unknown>,
  walletPoints?: Record<string, unknown>,
) {
  return new BillingService(
    prisma as never,
    { dispatch: async () => undefined } as never,
    new ConfigService(),
    walletPoints as never,
  );
}

test('billing summary aggregates cash, subscriptions, usage, and daily trend', async () => {
  const service = serviceWith({
    $queryRaw: async () => [
      {
        date: '2026-12-13',
        currency: 'CNY',
        status: 'paid',
        orderCount: 2,
        amount: '200.00',
      },
      {
        date: '2026-12-14',
        currency: 'CNY',
        status: 'refunded',
        orderCount: 1,
        amount: '20.00',
      },
    ],
    subscription: {
      groupBy: async () => [
        { status: 'active', _count: { _all: 3 } },
        { status: 'trialing', _count: { _all: 1 } },
      ],
      count: async () => 2,
    },
    usageLedger: {
      aggregate: async () => ({
        _sum: {
          costAmount: '12.50',
          chargeAmount: '30.00',
          quantity: 40,
        },
        _count: { _all: 5 },
      }),
    },
  });

  const summary = await service.summary(
    {
      from: new Date('2026-12-13T00:00:00.000Z'),
      to: new Date('2026-12-14T23:59:59.999Z'),
    },
    tenantContext,
  );

  assert.deepEqual(summary.scope, {
    appId: 'app-a',
    tenantId: 'tenant-a',
  });
  assert.equal(summary.cash.totalOrderCount, 3);
  assert.equal(summary.cash.byCurrency[0].paidAmount, 200);
  assert.equal(summary.cash.byCurrency[0].refundedAmount, 20);
  assert.equal(summary.subscriptions.activeCount, 3);
  assert.equal(summary.subscriptions.trialingCount, 1);
  assert.equal(summary.subscriptions.expiring7dCount, 2);
  assert.equal(summary.usage.costAmount, 12.5);
  assert.equal(summary.usage.chargeAmount, 30);
  assert.equal(summary.dailyTrend.length, 2);
});

test('order export enforces tenant scope and neutralizes CSV formulas', async () => {
  let capturedWhere: unknown;
  const service = serviceWith({
    order: {
      findMany: async ({ where }: { where: unknown }) => {
        capturedWhere = where;
        return [
          {
            id: 'order-a',
            orderNo: '=SUM(1,1)',
            appId: 'app-a',
            tenantId: 'tenant-a',
            planId: null,
            amount: '99.00',
            currency: 'CNY',
            status: 'paid',
            paidAt: new Date('2026-12-14T01:00:00.000Z'),
            createdAt: new Date('2026-12-14T00:00:00.000Z'),
          },
          {
            id: 'order-b',
            orderNo: '@external',
            appId: 'app-a',
            tenantId: 'tenant-a',
            planId: null,
            amount: '1.00',
            currency: 'CNY',
            status: 'pending',
            paidAt: null,
            createdAt: new Date('2026-12-14T00:10:00.000Z'),
          },
        ];
      },
    },
  });

  const exported = await service.exportOrders({ limit: 10 }, tenantContext);

  assert.deepEqual(capturedWhere, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    status: undefined,
    createdAt: undefined,
  });
  assert.equal(exported.rowCount, 2);
  assert.match(exported.csv, /"'=SUM\(1,1\)"/);
  assert.match(exported.csv, /"'@external"/);
});

test('admin order detail is looked up inside the authenticated scope', async () => {
  let capturedWhere: unknown;
  const service = serviceWith({
    order: {
      findFirst: async ({ where }: { where: unknown }) => {
        capturedWhere = where;
        return null;
      },
    },
  });

  await assert.rejects(
    service.orderForAdmin('order-b', tenantContext),
    /Order not found/,
  );
  assert.deepEqual(capturedWhere, {
    id: 'order-b',
    appId: 'app-a',
    tenantId: 'tenant-a',
  });
});

test('order pagination applies filters and returns complete page metadata', async () => {
  let capturedArgs: Record<string, unknown> | undefined;
  const service = serviceWith({
    order: {
      findMany: async (args: Record<string, unknown>) => {
        capturedArgs = args;
        return [];
      },
      count: async () => 12,
    },
  });

  const result = await service.orders(
    {
      page: 2,
      pageSize: 5,
      search: 'ORD-42',
      status: 'paid',
    },
    tenantContext,
  );

  assert.equal(result.page, 2);
  assert.equal(result.pageSize, 5);
  assert.equal(result.total, 12);
  assert.equal(result.hasMore, true);
  assert.equal(capturedArgs?.skip, 5);
  assert.equal(capturedArgs?.take, 5);
  assert.deepEqual(capturedArgs?.where, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    status: 'paid',
    createdAt: undefined,
    AND: [
      {
        OR: [
          { orderNo: { contains: 'ORD-42', mode: 'insensitive' } },
          { id: { contains: 'ORD-42', mode: 'insensitive' } },
        ],
      },
    ],
  });
});

test('order pagination applies whitelisted server sorting and falls back for unknown fields', async () => {
  const orderByCalls: unknown[] = [];
  const service = serviceWith({
    order: {
      findMany: async (args: { orderBy: unknown }) => {
        orderByCalls.push(args.orderBy);
        return [];
      },
      count: async () => 0,
    },
  });

  await service.orders({ sortBy: 'amount', sortOrder: 'asc' }, tenantContext);
  await service.orders(
    { sortBy: 'tenantId', sortOrder: 'asc' },
    tenantContext,
  );

  assert.deepEqual(orderByCalls[0], [{ amount: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(orderByCalls[1], [{ createdAt: 'desc' }, { id: 'desc' }]);
});

test('admin subscription creation reuses tenant/plan consistency and quota provisioning', async () => {
  const state = {
    tenant: { id: 'tenant-a', appId: 'app-a' },
    created: null as Record<string, unknown> | null,
    quotas: 0,
    tenantUpdates: 0,
  };
  const tx = {
    tenant: {
      findUnique: async () => state.tenant,
      update: async () => {
        state.tenantUpdates += 1;
      },
    },
    plan: {
      findUnique: async () => ({
        id: 'plan-a',
        appId: 'app-a',
        status: 'active',
      }),
    },
    planFeature: {
      findMany: async () => [{ featureId: 'feature-a', quotaLimit: 50 }],
    },
    feature: {
      findMany: async () => [{ id: 'feature-a', featureKey: 'ai.call' }],
    },
    subscription: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.created = data;
        return { id: 'subscription-a', ...data };
      },
    },
    quotaBucket: {
      createMany: async ({ data }: { data: unknown[] }) => {
        state.quotas += data.length;
        return { count: data.length };
      },
    },
  };
  const service = serviceWith({
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  });

  const result = await service.createSubscription(
    {
      appId: 'app-a',
      tenantId: 'tenant-a',
      planId: 'plan-a',
      startAt: new Date('2026-12-01T00:00:00.000Z'),
      endAt: new Date('2027-01-01T00:00:00.000Z'),
      autoRenew: true,
    },
    tenantContext,
  );

  assert.equal(state.created?.appId, 'app-a');
  assert.equal(state.created?.autoRenew, true);
  assert.equal(state.quotas, 1);
  assert.equal(state.tenantUpdates, 1);
  assert.equal(result.quotasCreated, 1);
});

test('admin subscription creation rejects tenant and plan from different apps', async () => {
  let created = false;
  const tx = {
    tenant: {
      findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }),
    },
    plan: {
      findUnique: async () => ({
        id: 'plan-b',
        appId: 'app-b',
        status: 'active',
      }),
    },
    subscription: {
      create: async () => {
        created = true;
        return {};
      },
    },
  };
  const service = serviceWith({
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  });

  await assert.rejects(
    service.createSubscription(
      {
        appId: 'app-a',
        tenantId: 'tenant-a',
        planId: 'plan-b',
        startAt: new Date('2026-12-01T00:00:00.000Z'),
        endAt: new Date('2027-01-01T00:00:00.000Z'),
      },
      tenantContext,
    ),
    /different apps/,
  );
  assert.equal(created, false);
});

test('subscription creation credits configured gift points in the same transaction', async () => {
  let giftInput: Record<string, unknown> | undefined;
  const tx = {
    tenant: {
      findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }),
      update: async () => undefined,
    },
    plan: {
      findUnique: async () => ({
        id: 'plan-a',
        appId: 'app-a',
        name: 'Starter',
        status: 'active',
        giftPoints: 25,
      }),
    },
    planFeature: { findMany: async () => [] },
    feature: { findMany: async () => [] },
    subscription: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'subscription-gift',
        ...data,
      }),
    },
    quotaBucket: {
      createMany: async () => ({ count: 0 }),
    },
  };
  const service = serviceWith(
    {
      $transaction: async <T>(
        callback: (client: typeof tx) => Promise<T>,
      ) => callback(tx),
    },
    {
      creditPointsInTransaction: async (
        _tx: unknown,
        input: Record<string, unknown>,
      ) => {
        giftInput = input;
        return {
          transaction: { points: 25 },
          wallet: {},
          idempotent: false,
        };
      },
    },
  );

  const result = await service.createSubscription(
    {
      appId: 'app-a',
      tenantId: 'tenant-a',
      planId: 'plan-a',
      startAt: new Date('2026-12-01T00:00:00.000Z'),
      endAt: new Date('2027-01-01T00:00:00.000Z'),
    },
    tenantContext,
  );

  assert.equal(giftInput?.points, 25);
  assert.equal(giftInput?.type, 'gift');
  assert.equal(giftInput?.idempotencyKey, 'subscription:subscription-gift:gift');
  assert.equal(result.giftPointsCredited, 25);
});

test('order creation retries a generated order number after a unique collision', async () => {
  const generatedOrderNumbers: string[] = [];
  let attempts = 0;
  const service = serviceWith({
    tenant: {
      findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }),
    },
    order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        attempts += 1;
        generatedOrderNumbers.push(String(data.orderNo));
        if (attempts === 1) throw { code: 'P2002' };
        return { id: 'order-a', ...data };
      },
    },
  });

  const order = await service.createOrder({
    appId: 'app-a',
    tenantId: 'tenant-a',
    amount: 10,
  });

  assert.equal(attempts, 2);
  assert.equal(generatedOrderNumbers.length, 2);
  assert.notEqual(generatedOrderNumbers[0], generatedOrderNumbers[1]);
  assert.match(String(order.orderNo), /^ORD-[A-Z0-9]+-[A-Z0-9]{12}$/);
});

test('plan pricing rejects a yearly price above twelve monthly payments', async () => {
  const service = serviceWith({
    $transaction: async () => {
      throw new Error('transaction should not start');
    },
  });

  await assert.rejects(
    service.createPlan(
      {
        appId: 'app-a',
        name: 'Invalid annual plan',
        priceMonthly: 10,
        priceYearly: 121,
      },
      tenantContext,
    ),
    /cannot exceed twelve monthly payments/,
  );
});

test('plan update rejects changing app ownership', async () => {
  const service = serviceWith({
    plan: {
      findUnique: async () => ({
        id: 'plan-a',
        appId: 'app-a',
        priceMonthly: '10.00',
        priceYearly: '100.00',
      }),
    },
  });

  await assert.rejects(
    service.updatePlan(
      'plan-a',
      { appId: 'app-b' } as never,
      tenantContext,
    ),
    /appId cannot be changed/,
  );
});

test('recommended plan selection clears the previous recommendation in one transaction', async () => {
  const calls: string[] = [];
  const tx = {
    plan: {
      updateMany: async () => {
        calls.push('updateMany');
        return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        calls.push('update');
        return {
          id: 'plan-a',
          appId: 'app-a',
          priceMonthly: '10.00',
          priceYearly: '100.00',
          ...data,
        };
      },
    },
  };
  const service = serviceWith({
    plan: {
      findUnique: async () => ({
        id: 'plan-a',
        appId: 'app-a',
        priceMonthly: '10.00',
        priceYearly: '100.00',
      }),
    },
    $transaction: async <T>(
      callback: (client: typeof tx) => Promise<T>,
    ) => callback(tx),
  });

  await service.updatePlan(
    'plan-a',
    { isRecommended: true },
    tenantContext,
  );

  assert.deepEqual(calls, ['updateMany', 'update']);
});
