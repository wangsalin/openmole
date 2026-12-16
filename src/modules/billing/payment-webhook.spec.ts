import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { BillingService } from './billing.service';
import { PaymentWebhookDto } from './dto/billing.dto';

const provider = 'mockpay';
const secret = 'payment-webhook-unit-test';
const payment: PaymentWebhookDto = {
  orderNo: 'TEST-ORDER',
  providerTradeNo: 'TEST-TRADE',
  status: 'succeeded',
  amount: 19,
  months: 1,
};

function signature(body: PaymentWebhookDto) {
  return createHmac('sha256', secret)
    .update(
      [
        provider,
        body.orderNo,
        body.providerTradeNo ?? '',
        body.status,
        body.amount.toFixed(2),
        body.currency ?? '',
        body.providerEventId ?? '',
      ].join(':'),
    )
    .digest('hex');
}

function fixture(
  config: Record<string, string> = {
    NODE_ENV: 'production',
    PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
  },
  options: {
    recharge?: boolean;
    orderStatus?: string;
    checkoutStatus?: string;
  } = {},
) {
  let transactionCount = 0;
  let eventCount = 0;
  let rechargeCredits = 0;
  let rechargeRefunds = 0;
  let failQuotaWrite = false;
  let state = {
    order: {
      id: 'order',
      appId: 'app',
      tenantId: 'tenant',
      kind: options.recharge ? 'recharge' : 'plan',
      orderNo: payment.orderNo,
      planId: 'plan',
      productSnapshot: options.recharge
        ? {
            version: 1,
            packageId: 'package',
            name: 'Recharge',
            amount: '19.00',
            currency: 'CNY',
            basePoints: 100,
            giftRate: 0,
            giftPoints: 0,
            totalPoints: 100,
            capturedAt: new Date(0).toISOString(),
          }
        : null,
      amount: payment.amount,
      currency: 'CNY',
      status: options.orderStatus ?? 'pending',
      paidAt: null as Date | null,
      cancelledAt: null as Date | null,
      createdBy: 'user',
    },
    tenant: {
      id: 'tenant',
      appId: 'app',
      currentPlanId: null as string | null,
      subscriptionStatus: null as string | null,
      expiredAt: null as Date | null,
    },
    payments: (options.recharge
      ? [
          {
            id: 'checkout-payment',
            orderId: 'order',
            appId: 'app',
            tenantId: 'tenant',
            provider,
            providerTradeNo: `MOCK-${payment.orderNo}`,
            providerEventId: null as string | null,
            status: options.checkoutStatus ?? 'pending',
          },
        ]
      : []) as Array<{
      id?: string;
      orderId: string;
      appId: string;
      tenantId: string;
      provider: string;
      providerTradeNo: string | null;
      providerEventId: string | null;
      status: string;
    }>,
    subscriptions: 0,
    quotas: 0,
  };
  const prisma = {
    order: {
      findUnique: async ({ where }: { where: { orderNo: string } }) =>
        where.orderNo === state.order.orderNo
          ? { appId: state.order.appId, kind: state.order.kind }
          : null,
    },
    paymentChannel: {
      findFirst: async () => null,
    },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      transactionCount++;
      const draft = structuredClone(state);
      const matches = (
        record: Record<string, unknown>,
        where: Record<string, unknown>,
      ) =>
        Object.entries(where).every(([key, expected]) => {
          const actual = record[key];
          if (
            expected &&
            typeof expected === 'object' &&
            'in' in expected &&
            Array.isArray((expected as { in?: unknown[] }).in)
          ) {
            return (expected as { in: unknown[] }).in.includes(actual);
          }
          return actual === expected;
        });
      const result = await callback({
        $queryRaw: async (query: TemplateStringsArray, orderNo: string) => {
          assert.match(query.join(''), /FOR UPDATE/);
          assert.equal(orderNo, payment.orderNo);
          return [{ id: draft.order.id }];
        },
        order: {
          findUniqueOrThrow: async () => draft.order,
          update: async ({ data }: { data: Partial<typeof state.order> }) => {
            Object.assign(draft.order, data);
            return draft.order;
          },
        },
        paymentTransaction: {
          findFirst: async ({ where }: { where: Record<string, unknown> }) =>
            draft.payments.find((record) =>
              matches(record as unknown as Record<string, unknown>, where),
            ) ?? null,
          create: async ({ data }: { data: typeof state.payments[number] }) => {
            draft.payments.push(data);
            return data;
          },
          update: async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<typeof state.payments[number]>;
          }) => {
            const record = draft.payments.find(
              (candidate) => candidate.id === where.id,
            );
            if (!record) throw new Error('Payment transaction not found');
            Object.assign(record, data);
            return record;
          },
        },
        tenant: {
          findUnique: async () => draft.tenant,
          findFirst: async () => draft.tenant,
          update: async ({ data }: { data: Partial<typeof state.tenant> }) => {
            Object.assign(draft.tenant, data);
          },
        },
        plan: {
          findUnique: async () => ({
            id: 'plan',
            appId: 'app',
            status: 'active',
          }),
        },
        planFeature: { findMany: async () => [{ featureId: 'feature', quotaLimit: 25 }] },
        feature: { findMany: async () => [{ id: 'feature', featureKey: 'test_feature' }] },
        subscription: {
          findFirst: async () =>
            draft.subscriptions
              ? {
                  id: 'subscription',
                  appId: 'app',
                  tenantId: 'tenant',
                  planId: 'plan',
                  status: 'active',
                  endAt: new Date(Date.now() + 86_400_000),
                  autoRenew: false,
                }
              : null,
          update: async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'subscription',
            ...data,
          }),
          create: async ({ data }: { data: Record<string, unknown> }) => {
            draft.subscriptions++;
            return { id: 'subscription', ...data };
          },
        },
        quotaBucket: {
          createMany: async ({ data }: { data: unknown[] }) => {
            if (failQuotaWrite) throw new Error('Quota write failed');
            draft.quotas += data.length;
            return { count: data.length };
          },
          updateMany: async () => ({ count: draft.quotas }),
        },
        auditLog: {
          create: async ({ data }: { data: Record<string, unknown> }) => data,
        },
      });
      state = draft;
      return result;
    },
  };
  const webhook = {
    dispatch: async () => {
      assert.equal(state.order.status, 'paid');
      if (!options.recharge) {
        assert.equal(state.subscriptions, 1);
        assert.equal(state.quotas, 1);
      }
      eventCount++;
    },
  };
  const recharge = {
    fulfillInTransaction: async () => {
      rechargeCredits += 1;
      return { idempotent: false };
    },
    reverseRefundInTransaction: async () => {
      rechargeRefunds += 1;
      return {
        idempotent: false,
        claim: {
          id: 'claim',
          recoveredPoints: 100,
          outstandingPoints: 0,
          status: 'settled',
        },
      };
    },
  };
  const service = new BillingService(
    prisma as never,
    webhook as never,
    new ConfigService(config),
    undefined,
    recharge as never,
  );
  return {
    service,
    get state() { return state; },
    get eventCount() { return eventCount; },
    get rechargeCredits() { return rechargeCredits; },
    get rechargeRefunds() { return rechargeRefunds; },
    get transactionCount() { return transactionCount; },
    failQuotaWrite: (fail: boolean) => { failQuotaWrite = fail; },
  };
}

test('commits the signed payment with the subscription and quotas once', async () => {
  const billing = fixture();
  const first = await billing.service.handlePaymentWebhook(provider, payment, signature(payment));
  const repeated = await billing.service.handlePaymentWebhook(provider, payment, signature(payment));
  assert.equal(first.order.status, 'paid');
  assert.equal(first.subscription?.quotasCreated, 1);
  assert.equal(repeated.idempotent, true);
  assert.equal(repeated.subscription, null);
  assert.equal(billing.state.tenant.currentPlanId, 'plan');
  assert.equal(billing.state.payments.length, 1);
  assert.equal(billing.state.subscriptions, 1);
  assert.equal(billing.eventCount, 1);
});

test('discards all writes when creating quotas fails and accepts the retry', async () => {
  const billing = fixture();
  billing.failQuotaWrite(true);
  await assert.rejects(
    billing.service.handlePaymentWebhook(provider, payment, signature(payment)),
    /Quota write failed/,
  );
  assert.equal(billing.state.order.status, 'pending');
  assert.equal(billing.state.tenant.currentPlanId, null);
  assert.equal(billing.state.payments.length, 0);
  assert.equal(billing.state.subscriptions, 0);
  assert.equal(billing.eventCount, 0);

  billing.failQuotaWrite(false);
  const retry = await billing.service.handlePaymentWebhook(provider, payment, signature(payment));
  assert.equal(retry.order.status, 'paid');
  assert.equal(billing.eventCount, 1);
});

test('keeps the paid order state when a delayed failure arrives', async () => {
  const billing = fixture();
  await billing.service.handlePaymentWebhook(provider, payment, signature(payment));
  const delayedFailure = { ...payment, status: 'failed' as const };
  const result = await billing.service.handlePaymentWebhook(provider, delayedFailure, signature(delayedFailure));
  assert.equal(result.order.status, 'paid');
  assert.equal(result.subscription, null);
  assert.equal(billing.state.payments.length, 2);
  assert.equal(billing.state.subscriptions, 1);
});

test('a signed refund callback revokes the matching subscription and quotas', async () => {
  const billing = fixture();
  await billing.service.handlePaymentWebhook(
    provider,
    payment,
    signature(payment),
  );
  const refund = {
    ...payment,
    providerTradeNo: 'TEST-REFUND',
    status: 'refunded' as const,
  };
  const result = await billing.service.handlePaymentWebhook(
    provider,
    refund,
    signature(refund),
  );
  assert.equal(result.order.status, 'refunded');
  assert.equal(result.entitlement?.subscriptionId, 'subscription');
  assert.equal(billing.state.tenant.currentPlanId, null);
  assert.equal(billing.state.tenant.subscriptionStatus, 'cancelled');
});

test('a recharge webhook credits once and refunds once across repeated callbacks', async () => {
  const billing = fixture(
    {
      NODE_ENV: 'production',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    },
    { recharge: true },
  );
  const first = await billing.service.handlePaymentWebhook(
    provider,
    payment,
    signature(payment),
  );
  const repeated = await billing.service.handlePaymentWebhook(
    provider,
    payment,
    signature(payment),
  );
  assert.equal(first.order.status, 'paid');
  assert.equal(first.rechargeCredit?.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(billing.rechargeCredits, 1);
  assert.equal(billing.state.subscriptions, 0);

  const refund = {
    ...payment,
    providerTradeNo: 'TEST-RECHARGE-REFUND',
    status: 'refunded' as const,
  };
  const refunded = await billing.service.handlePaymentWebhook(
    provider,
    refund,
    signature(refund),
  );
  const refundRepeated = await billing.service.handlePaymentWebhook(
    provider,
    refund,
    signature(refund),
  );
  assert.equal(refunded.order.status, 'refunded');
  assert.equal(refunded.rechargeRefund?.claim.recoveredPoints, 100);
  assert.equal(refundRepeated.idempotent, true);
  assert.equal(billing.rechargeRefunds, 1);
  assert.equal(billing.eventCount, 0);
});

test('provider event ids make recharge callbacks idempotent and reject status reuse', async () => {
  const billing = fixture(
    {
      NODE_ENV: 'production',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    },
    { recharge: true },
  );
  const eventPayment = {
    ...payment,
    providerEventId: 'evt-recharge-1',
  };

  const first = await billing.service.handlePaymentWebhook(
    provider,
    eventPayment,
    signature(eventPayment),
  );
  const repeated = await billing.service.handlePaymentWebhook(
    provider,
    {
      ...eventPayment,
      providerTradeNo: 'PROVIDER-RETRY-WITH-SAME-EVENT',
    },
    signature({
      ...eventPayment,
      providerTradeNo: 'PROVIDER-RETRY-WITH-SAME-EVENT',
    }),
  );

  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(billing.rechargeCredits, 1);
  assert.equal(billing.state.payments.length, 1);

  const conflictingStatus = {
    ...eventPayment,
    status: 'failed' as const,
  };
  await assert.rejects(
    billing.service.handlePaymentWebhook(
      provider,
      conflictingStatus,
      signature(conflictingStatus),
    ),
    /different status/i,
  );
});

test('recharge callbacks without a provider trade number remain idempotent', async () => {
  const billing = fixture(
    {
      NODE_ENV: 'production',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    },
    { recharge: true },
  );
  const noTradeNumber = {
    ...payment,
    providerTradeNo: undefined,
  };

  const first = await billing.service.handlePaymentWebhook(
    provider,
    noTradeNumber,
    signature(noTradeNumber),
  );
  const repeated = await billing.service.handlePaymentWebhook(
    provider,
    noTradeNumber,
    signature(noTradeNumber),
  );

  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(billing.rechargeCredits, 1);
  assert.equal(billing.state.payments.length, 1);
});

test('a late signed success after recharge cancellation is credited instead of lost', async () => {
  const billing = fixture(
    {
      NODE_ENV: 'production',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    },
    {
      recharge: true,
      orderStatus: 'cancelled',
      checkoutStatus: 'cancelled',
    },
  );

  const result = await billing.service.handlePaymentWebhook(
    provider,
    payment,
    signature(payment),
  );

  assert.equal(result.order.status, 'paid');
  assert.equal(result.transaction.status, 'succeeded');
  assert.equal(result.rechargeCredit?.idempotent, false);
  assert.equal(billing.rechargeCredits, 1);
  assert.equal(billing.state.payments.length, 1);
  assert.equal(billing.state.payments[0].status, 'succeeded');
});

test('an expired checkout accepts a late success and advances the original transaction', async () => {
  const billing = fixture(
    {
      NODE_ENV: 'production',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    },
    {
      recharge: true,
      checkoutStatus: 'expired',
    },
  );

  const result = await billing.service.handlePaymentWebhook(
    provider,
    payment,
    signature(payment),
  );

  assert.equal(result.order.status, 'paid');
  assert.equal(result.transaction.id, 'checkout-payment');
  assert.equal(billing.state.payments.length, 1);
  assert.equal(billing.state.payments[0].status, 'succeeded');
});

test('rejects a callback whose explicit currency differs from the order currency', async () => {
  const billing = fixture();
  const mismatched = { ...payment, currency: 'USD' };

  await assert.rejects(
    billing.service.handlePaymentWebhook(
      provider,
      mismatched,
      signature(mismatched),
    ),
    /currency does not match/i,
  );
  assert.equal(billing.state.order.status, 'pending');
  assert.equal(billing.state.payments.length, 0);
});

test('rejects production callbacks until a signing secret is configured', async () => {
  const billing = fixture({ NODE_ENV: 'production', PAYMENT_WEBHOOK_SECRET: '   ' });
  await assert.rejects(
    billing.service.handlePaymentWebhook(provider, payment),
    (error: { getStatus(): number; message: string }) =>
      error.getStatus() === 403 && error.message === 'Payment webhook is not configured',
  );
  assert.equal(billing.transactionCount, 0);
});

test('rejects unsigned recharge callbacks outside production', async () => {
  const billing = fixture({ NODE_ENV: 'development' }, { recharge: true });
  await assert.rejects(
    billing.service.handlePaymentWebhook(provider, payment),
    (error: { getStatus(): number; message: string }) =>
      error.getStatus() === 403 && error.message === 'Payment webhook is not configured',
  );
  assert.equal(billing.transactionCount, 0);
});

test('uses the app payment channel secretRef ahead of the provider fallback', async () => {
  const channelSecret = 'channel-specific-webhook-secret';
  const fallbackSecret = 'provider-fallback-secret';
  const service = new BillingService(
    {
      order: {
        findUnique: async () => ({ appId: 'app' }),
      },
      paymentChannel: {
        findFirst: async () => ({
          secretRef: 'STRIPE_WEBHOOK_SECRET',
          enabled: true,
        }),
      },
    } as never,
    { dispatch: async () => undefined } as never,
    new ConfigService({
      NODE_ENV: 'production',
      STRIPE_WEBHOOK_SECRET: channelSecret,
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: fallbackSecret,
    }),
  );
  const fallbackSignature = createHmac('sha256', fallbackSecret)
    .update(
      [
        provider,
        payment.orderNo,
        payment.providerTradeNo ?? '',
        payment.status,
        payment.amount.toFixed(2),
        payment.currency ?? '',
        payment.providerEventId ?? '',
      ].join(':'),
    )
    .digest('hex');

  await assert.rejects(
    service.handlePaymentWebhook(provider, payment, fallbackSignature),
    (error: { getStatus(): number; message: string }) =>
      error.getStatus() === 403 && error.message === 'Invalid payment signature',
  );
});

test('rejects reserved payment channel secretRef values before reading config', async () => {
  const service = new BillingService(
    {
      order: {
        findUnique: async () => ({ appId: 'app' }),
      },
      paymentChannel: {
        findFirst: async () => ({
          secretRef: 'JWT_SECRET',
          enabled: true,
        }),
      },
    } as never,
    { dispatch: async () => undefined } as never,
    new ConfigService({
      NODE_ENV: 'production',
      JWT_SECRET: 'must-not-be-used',
      PAYMENT_MOCKPAY_WEBHOOK_SECRET: secret,
    }),
  );

  await assert.rejects(
    service.handlePaymentWebhook(provider, payment, signature(payment)),
    /reserved/,
  );
});
