import { ActiveContext } from '../../types';
import {
  PaymentChannel,
  PaymentChannelInput,
  PaymentChannelListQuery,
  PaymentChannelListResponse,
  RefundOrderInput,
  RefundOrderResult,
  RenewSubscriptionResult,
  SubscriptionListQuery,
  SubscriptionListResponse,
} from '../../types/payment-operations';
import { apiRequest } from '../../api';

function queryString(values: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listPaymentChannels(
  query: PaymentChannelListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<PaymentChannelListResponse>(
    `/admin/v1/payment-channels${queryString({
      ...query,
      enabled: query.enabled,
    })}`,
    { context, signal },
  );
}

export function getPaymentChannel(
  id: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<PaymentChannel>(
    `/admin/v1/payment-channels/${encodeURIComponent(id)}`,
    { context, signal },
  );
}

export function createPaymentChannel(
  input: PaymentChannelInput,
  context?: ActiveContext,
) {
  return apiRequest<PaymentChannel>('/admin/v1/payment-channels', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updatePaymentChannel(
  id: string,
  input: Omit<PaymentChannelInput, 'appId' | 'provider'>,
  context?: ActiveContext,
) {
  return apiRequest<PaymentChannel>(
    `/admin/v1/payment-channels/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function checkPaymentChannel(id: string, context?: ActiveContext) {
  return apiRequest<PaymentChannel>(
    `/admin/v1/payment-channels/${encodeURIComponent(id)}/check`,
    { method: 'POST', context },
  );
}

export function refundOrder(
  id: string,
  input: RefundOrderInput,
  context?: ActiveContext,
) {
  return apiRequest<RefundOrderResult>(
    `/admin/v1/orders/${encodeURIComponent(id)}/refund`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function listSubscriptions(
  query: SubscriptionListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<SubscriptionListResponse>(
    `/admin/v1/subscriptions${queryString({
      ...query,
      paginated: true,
    })}`,
    { context, signal },
  );
}

export function renewSubscription(
  id: string,
  input: { idempotencyKey: string; months: number },
  context?: ActiveContext,
) {
  return apiRequest<RenewSubscriptionResult>(
    `/admin/v1/subscriptions/${encodeURIComponent(id)}/renew`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function updateSubscriptionAutoRenew(
  id: string,
  enabled: boolean,
  context?: ActiveContext,
) {
  return apiRequest<SubscriptionListResponse['items'][number]>(
    `/admin/v1/subscriptions/${encodeURIComponent(id)}/auto-renew`,
    {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
      context,
    },
  );
}
