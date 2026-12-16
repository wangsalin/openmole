export type PaymentProvider = 'stripe' | 'wechat' | 'alipay' | 'offline' | 'custom';
export type PaymentChannelMode = 'sandbox' | 'live';
export type PaymentCheckStatus = 'complete' | 'incomplete';

export interface PaymentChannel {
  id: string;
  appId: string;
  provider: PaymentProvider | string;
  displayName: string;
  enabled: boolean;
  mode: PaymentChannelMode | string;
  config: Record<string, unknown>;
  secretRef?: string | null;
  secretConfigured: boolean;
  webhookPath: string;
  lastCheckedAt?: string | null;
  lastCheckStatus?: PaymentCheckStatus | string | null;
  lastCheckMessage?: string | null;
  completeness: {
    complete: boolean;
    missingFields: string[];
  };
  createdAt: string;
  updatedAt: string;
}

export interface PaymentChannelListQuery {
  page: number;
  pageSize: number;
  provider?: string;
  mode?: string;
  enabled?: boolean;
}

export interface PaymentChannelListResponse {
  items: PaymentChannel[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface PaymentChannelInput {
  appId: string;
  provider: PaymentProvider;
  displayName: string;
  enabled: boolean;
  mode: PaymentChannelMode;
  config: Record<string, unknown>;
  secretRef?: string;
  webhookPath: string;
}

export interface RefundOrderInput {
  reason: string;
  provider?: string;
  providerTradeNo?: string;
}

export interface RefundOrderResult {
  idempotent: boolean;
  order: Record<string, unknown>;
  transaction?: Record<string, unknown> | null;
}

export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'expired'
  | 'cancelled'
  | 'past_due';

export interface SubscriptionSummary {
  id: string;
  appId: string;
  tenantId: string;
  planId: string;
  status: SubscriptionStatus | string;
  startAt: string;
  endAt: string;
  autoRenew: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface SubscriptionListQuery {
  page: number;
  pageSize: number;
  status?: string;
  tenantId?: string;
  from?: string;
  to?: string;
}

export interface SubscriptionListResponse {
  items: SubscriptionSummary[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface RenewSubscriptionResult {
  idempotent: boolean;
  subscription: SubscriptionSummary;
  renewal: {
    id: string;
    months: number;
    previousEndAt: string;
    newEndAt: string;
    quotasCreated: number;
  };
  quotasCreated: number;
}
