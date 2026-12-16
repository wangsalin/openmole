import { Prisma } from '@prisma/client';

export interface RefundEntitlementResult {
  subscriptionId: string | null;
  quotasClosed: number;
}

export async function revokeRefundedEntitlements(
  tx: Prisma.TransactionClient,
  order: {
    appId: string;
    tenantId: string;
    planId: string | null;
  },
  now = new Date(),
): Promise<RefundEntitlementResult> {
  if (!order.planId) {
    return { subscriptionId: null, quotasClosed: 0 };
  }

  const [tenant, subscription] = await Promise.all([
    tx.tenant.findFirst({
      where: { id: order.tenantId, appId: order.appId },
      select: { currentPlanId: true },
    }),
    tx.subscription.findFirst({
      where: {
        appId: order.appId,
        tenantId: order.tenantId,
        planId: order.planId,
        status: { in: ['active', 'trialing', 'past_due'] },
      },
      orderBy: [{ endAt: 'desc' }, { id: 'desc' }],
    }),
  ]);

  if (!subscription && tenant?.currentPlanId !== order.planId) {
    return { subscriptionId: null, quotasClosed: 0 };
  }

  if (subscription) {
    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: 'cancelled',
        endAt: now,
        autoRenew: false,
      },
    });
  }
  const quotas = await tx.quotaBucket.updateMany({
    where: {
      appId: order.appId,
      tenantId: order.tenantId,
      periodEnd: { gt: now },
    },
    data: { periodEnd: now },
  });
  await tx.tenant.update({
    where: { id: order.tenantId },
    data: {
      currentPlanId: null,
      subscriptionStatus: 'cancelled',
      expiredAt: now,
    },
  });
  return {
    subscriptionId: subscription?.id ?? null,
    quotasClosed: quotas.count,
  };
}
