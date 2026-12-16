import { ActiveContext } from '../../types';
import {
  RechargeCheckoutResult,
  RechargeOrderSummary,
  RechargePackageSummary,
  RechargePaymentTransaction,
  RechargeRefundClaim,
} from '../../types/recharge-checkout';
import { apiRequest } from '../../api';

export function listTenantRechargePackages(
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<{ items: RechargePackageSummary[]; total: number }>(
    '/tenant/v1/recharge-packages',
    { context, signal },
  );
}

export function createRechargeOrder(
  rechargePackageId: string,
  context?: ActiveContext,
) {
  return apiRequest<RechargeOrderSummary>('/tenant/v1/recharge-orders', {
    method: 'POST',
    body: JSON.stringify({ rechargePackageId }),
    context,
  });
}

export function getRechargeOrder(
  id: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<
    RechargeOrderSummary & {
      transactions: RechargePaymentTransaction[];
      refundClaim: RechargeRefundClaim | null;
    }
  >(`/tenant/v1/recharge-orders/${encodeURIComponent(id)}`, {
    context,
    signal,
  });
}

export function startRechargeCheckout(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<RechargeCheckoutResult>(
    `/tenant/v1/recharge-orders/${encodeURIComponent(id)}/checkout`,
    {
      method: 'POST',
      body: JSON.stringify({ provider: 'mock' }),
      context,
    },
  );
}

export function cancelRechargeOrder(
  id: string,
  reason: string,
  context?: ActiveContext,
) {
  return apiRequest<{
    idempotent: boolean;
    order: RechargeOrderSummary;
    cancelledPendingPayments?: number;
    failedPendingPayments?: number;
  }>(`/tenant/v1/recharge-orders/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
    context,
  });
}
