import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { TenantContext } from '../../common/types/authenticated-request';
import { WalletPointsService } from '../usage/wallet-points.service';
import { RechargeCheckoutService } from './recharge-checkout.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  roleIds: ['role-a'],
};

function createHarness() {
  const state = {
    packages: [
      {
        id: 'package-a',
        appId: 'app-a',
        name: '10,000 points',
        amount: new Prisma.Decimal('99.00'),
        currency: 'CNY',
        basePoints: 10_000,
        giftRate: new Prisma.Decimal('10.00'),
        enabled: true,
        status: 'active',
        sortOrder: 0,
        note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    tenants: [
      {
        id: 'tenant-a',
        appId: 'app-a',
        name: 'Tenant A',
        status: 'active',
        deletedAt: null,
      },
      {
        id: 'tenant-b',
        appId: 'app-a',
        name: 'Tenant B',
        status: 'active',
        deletedAt: null,
      },
    ],
    orders: [] as Array<Record<string, unknown>>,
    payments: [] as Array<Record<string, unknown>>,
    claims: [] as Array<Record<string, unknown>>,
    wallet: {
      id: 'wallet-a',
      appId: 'app-a',
      tenantId: 'tenant-a',
      balance: 0,
      reservedBalance: 0,
      version: 0,
      lowBalanceThreshold: 100,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    walletTransactions: [] as Array<Record<string, unknown>>,
    audits: [] as Array<Record<string, unknown>>,
  };

  const matches = (
    record: Record<string, unknown>,
    where: Record<string, unknown> | undefined,
  ) =>
    !where ||
    Object.entries(where).every(([key, value]) => record[key] === value);

  const tx = {
    $queryRaw: async (
      query: TemplateStringsArray | { strings: string[]; values: unknown[] },
      ...parameters: unknown[]
    ) => {
      const sql = Array.isArray(query)
        ? query.join(' ')
        : query.strings.join(' ');
      const values = Array.isArray(query) ? parameters : query.values;
      if (sql.includes('FROM "orders"') && sql.includes('FOR UPDATE')) {
        const order = state.orders.find(
          (item) => item.id === values[0],
        );
        return order ? [{ id: order.id }] : [];
      }
      const points = Number(values[0]);
      if (sql.includes('"recoveredPoints"')) {
        const balanceBefore = state.wallet.balance;
        const recoveredPoints = Math.min(
          points,
          Math.max(state.wallet.balance - state.wallet.reservedBalance, 0),
        );
        state.wallet.balance -= recoveredPoints;
        state.wallet.version += 1;
        return [
          {
            balance: state.wallet.balance,
            reservedBalance: state.wallet.reservedBalance,
            version: state.wallet.version,
            recoveredPoints,
            balanceBefore,
          },
        ];
      }
      if (sql.includes('"balance" = "balance" +')) {
        const before = state.wallet.balance;
        state.wallet.balance += points;
        state.wallet.version += 1;
        return [
          {
            balance: state.wallet.balance,
            reservedBalance: state.wallet.reservedBalance,
            version: state.wallet.version,
            balanceBefore: before,
          },
        ];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    tenant: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        state.tenants.find((item) => matches(item, where)) ?? null,
    },
    rechargePackage: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        state.packages.filter((item) => matches(item, where)),
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        state.packages.find((item) => matches(item, where)) ?? null,
    },
    order: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const order = {
          id: `order-${state.orders.length + 1}`,
          kind: 'recharge',
          productSnapshot: null,
          paidAt: null,
          paymentExpiresAt: null,
          cancelledAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.orders.push(order);
        return order;
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        state.orders.find((item) => matches(item, where)) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.orders.find((item) => item.id === where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const order = state.orders.find((item) => item.id === where.id);
        if (!order) throw new Error('Order not found');
        Object.assign(order, data, { updatedAt: new Date() });
        return order;
      },
    },
    paymentTransaction: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        state.payments.find((item) => matches(item, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        state.payments.filter((item) => matches(item, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const transaction = {
          id: `payment-${state.payments.length + 1}`,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.payments.push(transaction);
        return transaction;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const payment = state.payments.find((item) => item.id === where.id);
        if (!payment) throw new Error('Payment transaction not found');
        Object.assign(payment, data, { updatedAt: new Date() });
        return payment;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const payment of state.payments) {
          if (!matches(payment, where)) continue;
          Object.assign(payment, data, { updatedAt: new Date() });
          count += 1;
        }
        return { count };
      },
    },
    rechargeRefundClaim: {
      findUnique: async ({ where }: { where: { orderId: string } }) =>
        state.claims.find((item) => item.orderId === where.orderId) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const claim = {
          id: `claim-${state.claims.length + 1}`,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.claims.push(claim);
        return claim;
      },
    },
    tenantWallet: {
      upsert: async () => state.wallet,
    },
    walletTransaction: {
      findUnique: async ({
        where,
      }: {
        where: {
          walletId_idempotencyKey: {
            walletId: string;
            idempotencyKey: string;
          };
        };
      }) =>
        state.walletTransactions.find(
          (item) =>
            item.walletId ===
              where.walletId_idempotencyKey.walletId &&
            item.idempotencyKey ===
              where.walletId_idempotencyKey.idempotencyKey,
        ) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const transaction = {
          id: `wallet-transaction-${state.walletTransactions.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        state.walletTransactions.push(transaction);
        return transaction;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const audit = { id: `audit-${state.audits.length + 1}`, ...data };
        state.audits.push(audit);
        return audit;
      },
    },
  };

  const prisma = {
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  };
  const walletPoints = new WalletPointsService(prisma as never);
  return {
    service: new RechargeCheckoutService(prisma as never, walletPoints),
    walletPoints,
    state,
    withTransaction: <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  };
}

test('recharge order freezes amount, currency, gift and total points', async () => {
  const harness = createHarness();
  const order = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );

  harness.state.packages[0].amount = new Prisma.Decimal('199.00');
  harness.state.packages[0].basePoints = 20_000;
  harness.state.packages[0].giftRate = new Prisma.Decimal('0.00');
  const checkout = await harness.service.checkout(
    order.id,
    { provider: 'mock' },
    tenantContext,
  );

  assert.equal(order.amount, 99);
  assert.equal(order.productSnapshot.totalPoints, 11_000);
  assert.equal(checkout.checkout.amount, 99);
  assert.equal(checkout.checkout.totalPoints, 11_000);
  assert.equal(checkout.checkout.provider, 'mock');
  assert.equal(harness.state.payments.length, 1);
});

test('checkout is idempotent and cancellation closes pending payment transactions', async () => {
  const harness = createHarness();
  const order = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );

  const first = await harness.service.checkout(order.id, {}, tenantContext);
  const repeated = await harness.service.checkout(order.id, {}, tenantContext);
  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(harness.state.payments.length, 1);

  const cancelled = await harness.service.cancel(
    order.id,
    { reason: 'customer changed package' },
    tenantContext,
  );
  assert.equal(cancelled.idempotent, false);
  assert.equal(cancelled.order.status, 'cancelled');
  assert.equal(cancelled.cancelledPendingPayments, 1);
  assert.equal(harness.state.payments[0].status, 'cancelled');
  assert.equal(harness.state.audits.length, 3);
});

test('expired checkout is closed and a new payment attempt can be created', async () => {
  const harness = createHarness();
  const order = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );

  const first = await harness.service.checkout(order.id, {}, tenantContext);
  const storedOrder = harness.state.orders.find(
    (item) => item.id === order.id,
  )!;
  storedOrder.paymentExpiresAt = new Date(Date.now() - 1_000);

  const second = await harness.service.checkout(order.id, {}, tenantContext);

  assert.equal(second.idempotent, false);
  assert.notEqual(second.transaction.id, first.transaction.id);
  assert.equal(harness.state.payments.length, 2);
  assert.equal(harness.state.payments[0].status, 'expired');
  assert.equal(harness.state.payments[1].status, 'pending');
});

test('successful recharge credits the frozen snapshot once', async () => {
  const harness = createHarness();
  const created = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );
  const order = harness.state.orders.find((item) => item.id === created.id)!;
  const first = await harness.withTransaction((tx) =>
    harness.service.fulfillInTransaction(tx as never, order as never, 'user-a'),
  );
  const repeated = await harness.withTransaction((tx) =>
    harness.service.fulfillInTransaction(tx as never, order as never, 'user-a'),
  );

  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(harness.state.wallet.balance, 11_000);
  assert.equal(harness.state.walletTransactions.length, 1);
  assert.equal(harness.state.walletTransactions[0].points, 11_000);
  assert.equal(harness.state.audits.length, 2);
});

test('refund reverses available points and records the consumed remainder as debt', async () => {
  const harness = createHarness();
  const created = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );
  const order = harness.state.orders.find((item) => item.id === created.id)!;
  await harness.withTransaction((tx) =>
    harness.service.fulfillInTransaction(tx as never, order as never, 'user-a'),
  );
  order.status = 'paid';
  harness.state.wallet.balance = 3_000;

  const first = await harness.withTransaction((tx) =>
    harness.service.reverseRefundInTransaction(tx as never, order as never, {
      createdBy: 'user-a',
      reason: 'full refund',
    }),
  );
  const repeated = await harness.withTransaction((tx) =>
    harness.service.reverseRefundInTransaction(tx as never, order as never, {
      createdBy: 'user-a',
      reason: 'full refund',
    }),
  );

  assert.equal(first.idempotent, false);
  assert.equal(first.claim.recoveredPoints, 3_000);
  assert.equal(first.claim.outstandingPoints, 8_000);
  assert.equal(first.claim.status, 'pending');
  assert.equal(repeated.idempotent, true);
  assert.equal(harness.state.claims.length, 1);
  assert.equal(harness.state.wallet.balance, 0);
  assert.equal(harness.state.walletTransactions.at(-1)?.points, -3_000);
});

test('recharge APIs enforce active tenant and App/Tenant isolation', async () => {
  const harness = createHarness();
  const order = await harness.service.createOrder(
    { rechargePackageId: 'package-a' },
    tenantContext,
  );

  await assert.rejects(
    harness.service.order(order.id, {
      ...tenantContext,
      tenantId: 'tenant-b',
    }),
    /not found/i,
  );
  await assert.rejects(
    harness.service.checkout(
      order.id,
      {},
      { ...tenantContext, tenantId: 'tenant-b' },
    ),
    /outside tenant context/i,
  );
  harness.state.tenants[0].status = 'disabled';
  await assert.rejects(
    harness.service.createOrder(
      { rechargePackageId: 'package-a' },
      tenantContext,
    ),
    /active tenant/i,
  );
});
