import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { validate } from 'class-validator';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import {
  CreatePaymentChannelDto,
  UpdatePaymentChannelDto,
} from './dto/billing.dto';
import { PaymentOperationsService } from './payment-operations.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  roleIds: ['role-a'],
};

function serviceWith(
  prisma: Record<string, unknown>,
  config: Record<string, string> = {},
  dispatch = async () => undefined,
  recharge?: Record<string, unknown>,
) {
  return new PaymentOperationsService(
    prisma as never,
    new ConfigService(config),
    { dispatch } as never,
    recharge as never,
  );
}

test('payment channel updates allow clearing a secret reference explicitly', async () => {
  const body = Object.assign(new UpdatePaymentChannelDto(), {
    secretRef: '',
  });
  assert.deepEqual(await validate(body), []);
});

test('payment channel DTOs allow payment namespaces and reject reserved variables', async () => {
  for (const secretRef of [
    'PAYMENT_STRIPE_WEBHOOK_SECRET',
    'STRIPE_WEBHOOK_SECRET',
  ]) {
    const createBody = Object.assign(new CreatePaymentChannelDto(), {
      appId: 'app-a',
      provider: 'stripe',
      displayName: 'Stripe',
      secretRef,
    });
    const updateBody = Object.assign(new UpdatePaymentChannelDto(), {
      secretRef,
    });
    assert.deepEqual(await validate(createBody), [], secretRef);
    assert.deepEqual(await validate(updateBody), [], secretRef);
  }

  for (const secretRef of [
    'JWT_SECRET',
    'DATABASE_URL',
    'AUTH_CONFIG_ENCRYPTION_KEY',
    'CHANNEL_WEBHOOK_SECRET',
  ]) {
    const createBody = Object.assign(new CreatePaymentChannelDto(), {
      appId: 'app-a',
      provider: 'stripe',
      displayName: 'Stripe',
      secretRef,
    });
    const updateBody = Object.assign(new UpdatePaymentChannelDto(), {
      secretRef,
    });
    assert.equal(
      (await validate(createBody)).some((error) => error.property === 'secretRef'),
      true,
      secretRef,
    );
    assert.equal(
      (await validate(updateBody)).some((error) => error.property === 'secretRef'),
      true,
      secretRef,
    );
  }
});

test('payment channel service rejects reserved secretRef values before persistence', async () => {
  const service = serviceWith({});

  await assert.rejects(
    service.createPaymentChannel(
      {
        appId: 'app-a',
        provider: 'stripe',
        displayName: 'Stripe',
        secretRef: 'JWT_SECRET',
      },
      tenantContext,
    ),
    /reserved/,
  );
});

test('payment channels redact stored secrets and report completeness', async () => {
  const service = serviceWith(
    {
      paymentChannel: {
        findMany: async () => [
          {
            id: 'channel-a',
            appId: 'app-a',
            provider: 'stripe',
            displayName: 'Stripe',
            enabled: true,
            mode: 'sandbox',
            config: {
              publishableKey: 'pk_test_public',
              nested: { clientSecret: 'must-not-leak' },
            },
            secretRef: 'STRIPE_WEBHOOK_SECRET',
            webhookPath: '/payment/webhook/stripe',
            lastCheckedAt: null,
            lastCheckStatus: null,
            lastCheckMessage: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        count: async () => 1,
      },
    },
    { STRIPE_WEBHOOK_SECRET: 'configured-value' },
  );

  const result = await service.paymentChannels({}, tenantContext);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].secretConfigured, true);
  assert.equal(result.items[0].completeness.complete, true);
  assert.match(JSON.stringify(result.items[0]), /\[REDACTED\]/);
  assert.doesNotMatch(JSON.stringify(result.items[0]), /must-not-leak/);
  assert.doesNotMatch(JSON.stringify(result.items[0]), /configured-value/);
});

test('payment channel writes reject secrets in config and cross-app scopes', async () => {
  let created = false;
  const service = serviceWith({
    app: {
      findUnique: async () => ({ id: 'app-a', status: 'active' }),
    },
    paymentChannel: {
      findUnique: async () => null,
      create: async () => {
        created = true;
        return {};
      },
    },
  });

  await assert.rejects(
    service.createPaymentChannel(
      {
        appId: 'app-a',
        provider: 'stripe',
        displayName: 'Stripe',
        config: { clientSecret: 'plain-text-secret' },
      },
      tenantContext,
    ),
    /Secrets must use secretRef/,
  );
  await assert.rejects(
    service.createPaymentChannel(
      {
        appId: 'app-b',
        provider: 'stripe',
        displayName: 'Stripe',
      },
      tenantContext,
    ),
    ForbiddenException,
  );
  assert.equal(created, false);
});

test('manual refund is scoped, transactional, audited, and idempotent', async () => {
  const state = {
    order: {
      id: 'order-a',
      appId: 'app-a',
      tenantId: 'tenant-a',
      planId: 'plan-a',
      amount: 99,
      status: 'paid',
    },
    refunds: [] as Array<Record<string, unknown>>,
    audits: 0,
    quotasClosed: 0,
    subscriptionStatus: 'active',
  };
  const tx = {
    $queryRaw: async () => [{ id: state.order.id }],
    order: {
      findUnique: async () => state.order,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(state.order, data);
        return state.order;
      },
    },
    paymentTransaction: {
      findFirst: async () => state.refunds.at(-1) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const transaction = { id: 'refund-a', ...data };
        state.refunds.push(transaction);
        return transaction;
      },
    },
    auditLog: {
      create: async () => {
        state.audits += 1;
      },
    },
    tenant: {
      findFirst: async () => ({
        id: state.order.tenantId,
        currentPlanId: state.order.planId,
      }),
      update: async () => ({ id: state.order.tenantId }),
    },
    subscription: {
      findFirst: async () => ({
        id: 'subscription-a',
        appId: state.order.appId,
        tenantId: state.order.tenantId,
        planId: state.order.planId,
        status: state.subscriptionStatus,
        endAt: new Date('2027-01-01T00:00:00.000Z'),
        autoRenew: true,
      }),
      update: async ({
        data,
      }: {
        data: { status?: string; autoRenew?: boolean };
      }) => {
        state.subscriptionStatus = data.status ?? state.subscriptionStatus;
        return { id: 'subscription-a', ...data };
      },
    },
    quotaBucket: {
      updateMany: async () => {
        state.quotasClosed += 2;
        return { count: 2 };
      },
    },
  };
  const service = serviceWith({
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  });

  const first = await service.refundOrder(
    state.order.id,
    { reason: 'customer request', provider: 'stripe' },
    tenantContext,
  );
  const repeated = await service.refundOrder(
    state.order.id,
    { reason: 'customer request', provider: 'stripe' },
    tenantContext,
  );

  assert.equal(first.idempotent, false);
  assert.equal(first.order.status, 'refunded');
  assert.equal(first.entitlement.subscriptionId, 'subscription-a');
  assert.equal(first.entitlement.quotasClosed, 2);
  assert.equal(state.subscriptionStatus, 'cancelled');
  assert.equal(repeated.idempotent, true);
  assert.equal(state.refunds.length, 1);
  assert.equal(state.audits, 1);
});

test('refund rejects an order outside the authenticated tenant', async () => {
  const tx = {
    $queryRaw: async () => [{ id: 'order-b' }],
    order: {
      findUnique: async () => ({
        id: 'order-b',
        appId: 'app-a',
        tenantId: 'tenant-b',
        amount: 20,
        status: 'paid',
      }),
    },
  };
  const service = serviceWith({
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
      callback(tx),
  });

  await assert.rejects(
    service.refundOrder('order-b', { reason: 'invalid scope' }, tenantContext),
    ForbiddenException,
  );
});

test('manual recharge refund delegates to wallet reversal and records the claim', async () => {
  const state = {
    order: {
      id: 'recharge-order',
      appId: 'app-a',
      tenantId: 'tenant-a',
      kind: 'recharge',
      planId: null,
      amount: 99,
      status: 'paid',
    },
    audits: [] as Array<Record<string, unknown>>,
  };
  const tx = {
    $queryRaw: async () => [{ id: state.order.id }],
    order: {
      findUnique: async () => state.order,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(state.order, data);
        return state.order;
      },
    },
    paymentTransaction: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'refund-payment',
        ...data,
      }),
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
      },
    },
  };
  let reversals = 0;
  const service = serviceWith(
    {
      $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
        callback(tx),
    },
    {},
    async () => undefined,
    {
      reverseRefundInTransaction: async () => {
        reversals += 1;
        return {
          idempotent: false,
          claim: {
            id: 'claim-a',
            recoveredPoints: 60,
            outstandingPoints: 40,
            status: 'pending',
          },
          walletTransaction: { id: 'wallet-refund' },
        };
      },
    },
  );

  const result = await service.refundOrder(
    state.order.id,
    { reason: 'provider refund' },
    tenantContext,
  );

  assert.equal(reversals, 1);
  assert.equal(result.order.status, 'refunded');
  assert.equal(result.rechargeRefund?.claim.outstandingPoints, 40);
  assert.equal(state.audits.length, 1);
});

test('subscription renewal extends once per idempotency key and validates app ownership', async () => {
  const previousEndAt = new Date('2027-01-01T00:00:00.000Z');
  const state = {
    subscription: {
      id: 'subscription-a',
      appId: 'app-a',
      tenantId: 'tenant-a',
      planId: 'plan-a',
      status: 'active',
      startAt: new Date('2026-01-01T00:00:00.000Z'),
      endAt: previousEndAt,
      autoRenew: false,
    },
    tenant: { id: 'tenant-a', appId: 'app-a' },
    plan: { id: 'plan-a', appId: 'app-a', status: 'active' },
    renewals: new Map<string, Record<string, unknown>>(),
    quotas: 0,
    audits: 0,
    events: 0,
  };
  const tx = {
    $queryRaw: async () => [{ id: state.subscription.id }],
    subscription: {
      findUnique: async () => state.subscription,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(state.subscription, data);
        return state.subscription;
      },
    },
    subscriptionRenewal: {
      findUnique: async ({ where }: {
        where: { subscriptionId_idempotencyKey: { idempotencyKey: string } };
      }) =>
        state.renewals.get(
          where.subscriptionId_idempotencyKey.idempotencyKey,
        ) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const renewal = { id: 'renewal-a', ...data };
        state.renewals.set(String(data.idempotencyKey), renewal);
        return renewal;
      },
    },
    tenant: {
      findUnique: async () => state.tenant,
      update: async () => state.tenant,
    },
    plan: { findUnique: async () => state.plan },
    planFeature: {
      findMany: async () => [{ featureId: 'feature-a', quotaLimit: 100 }],
    },
    feature: {
      findMany: async () => [{ id: 'feature-a', featureKey: 'ai.call' }],
    },
    quotaBucket: {
      createMany: async ({ data }: { data: unknown[] }) => {
        state.quotas += data.length;
        return { count: data.length };
      },
    },
    auditLog: {
      create: async () => {
        state.audits += 1;
      },
    },
  };
  const service = serviceWith(
    {
      $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
        callback(tx),
    },
    {},
    async () => {
      state.events += 1;
    },
  );

  const first = await service.renewSubscription(
    state.subscription.id,
    { idempotencyKey: 'renew-request-1', months: 1 },
    tenantContext,
  );
  const repeated = await service.renewSubscription(
    state.subscription.id,
    { idempotencyKey: 'renew-request-1', months: 1 },
    tenantContext,
  );

  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(state.subscription.endAt.toISOString(), '2027-02-01T00:00:00.000Z');
  assert.equal(state.quotas, 1);
  assert.equal(state.audits, 1);
  assert.equal(state.events, 1);

  state.plan.appId = 'app-b';
  await assert.rejects(
    service.renewSubscription(
      state.subscription.id,
      { idempotencyKey: 'renew-request-2', months: 1 },
      tenantContext,
    ),
    /different apps/,
  );
});
