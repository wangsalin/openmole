export type FinanceRangeDays = 7 | 30 | 90;

export interface FinancePeriod {
  from: string;
  to: string;
}

export interface FinanceAvailability {
  available: boolean;
  reason?: string;
}

export interface FinanceKpis {
  paidRevenue: number | null;
  pendingAmount: number | null;
  refundAmount: number | null;
  activeSubscriptions: number | null;
  expiring7d: number | null;
  aiCost: number | null;
  grossProfit: number | null;
  grossMarginPercent: number | null;
}

export interface FinanceTrendPoint {
  date: string;
  revenue: number;
  refunds: number;
  orders: number;
}

export type FinanceAlertSeverity = 'info' | 'warning' | 'danger';

export interface FinanceAlert {
  id: string;
  severity: FinanceAlertSeverity;
  title: string;
  description: string;
  href?: string;
}

export interface FinanceSummary {
  from: string;
  to: string;
  currency: string;
  kpis: FinanceKpis;
  trends: FinanceTrendPoint[];
  alerts: FinanceAlert[];
  availability: {
    aiCost: FinanceAvailability;
    grossProfit: FinanceAvailability;
  };
}

export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'refunded' | 'failed';
export type OrderKind = 'plan' | 'recharge';
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | string;

export interface OrderTenantSummary {
  id: string;
  name?: string;
}

export interface OrderPlanSummary {
  id: string;
  name?: string;
}

export interface OrderSummary {
  id: string;
  orderNo: string;
  appId: string;
  tenantId: string;
  kind: OrderKind;
  planId?: string | null;
  rechargePackageId?: string | null;
  productSnapshot?: RechargeProductSnapshot | null;
  amount: number;
  currency: string;
  status: OrderStatus | string;
  paidAt?: string | null;
  paymentExpiresAt?: string | null;
  cancelledAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  tenant?: OrderTenantSummary | null;
  plan?: OrderPlanSummary | null;
}

export interface OrderListQuery {
  page: number;
  pageSize: number;
  status?: string;
  search?: string;
  tenantId?: string;
  from?: string;
  to?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface OrderListResponse {
  items: OrderSummary[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface OrderTransaction {
  id: string;
  provider?: string;
  providerTradeNo?: string | null;
  amount: number;
  status: PaymentStatus;
  createdAt: string;
  updatedAt?: string | null;
}

export interface OrderTimelineEvent {
  id: string;
  title: string;
  description?: string;
  status?: string;
  occurredAt: string;
}

export interface OrderDetail extends OrderSummary {
  transactions: OrderTransaction[];
  timeline: OrderTimelineEvent[];
  rechargeRefundClaim?: RechargeRefundClaim | null;
}

export interface OrderExportResult {
  blob: Blob;
  filename: string;
}
import type {
  RechargeProductSnapshot,
  RechargeRefundClaim,
} from './recharge-checkout';
