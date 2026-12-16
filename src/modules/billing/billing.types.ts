export type PlanValidationCheckStatus = 'pass' | 'warn' | 'block';
export type BillingOrderStatus =
  | 'pending'
  | 'paid'
  | 'cancelled'
  | 'refunded'
  | 'failed';

export interface PlanValidationCheck {
  key: string;
  label: string;
  status: PlanValidationCheckStatus;
  message: string;
}

export interface PlanValidationResult {
  planId: string;
  valid: boolean;
  canSave: boolean;
  impactedSubscriptions: number;
  checks: PlanValidationCheck[];
}

export interface CurrencyAmountBreakdown {
  currency: string;
  paidAmount: number;
  pendingAmount: number;
  failedAmount: number;
  refundedAmount: number;
  cancelledAmount: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
  refundedCount: number;
  cancelledCount: number;
  orderCount: number;
}

export interface DailyCurrencyBreakdown {
  currency: string;
  revenueAmount: number;
  refundAmount: number;
  orderCount: number;
}

export interface DailyBillingTrend {
  date: string;
  orderCount: number;
  byCurrency: DailyCurrencyBreakdown[];
}

export interface PaginatedBillingResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface BillingSummaryResponse {
  scope: {
    appId: string | null;
    tenantId: string | null;
  };
  period: {
    from: string;
    to: string;
  };
  cash: {
    totalOrderCount: number;
    byCurrency: CurrencyAmountBreakdown[];
    orderCountsByStatus: {
      paid: number;
      pending: number;
      failed: number;
      refunded: number;
      cancelled: number;
      total: number;
    };
  };
  subscriptions: {
    activeCount: number;
    trialingCount: number;
    pastDueCount: number;
    expiring7dCount: number;
  };
  dailyTrend: DailyBillingTrend[];
  usage: {
    costAmount: number;
    chargeAmount: number;
    quantity: number;
    recordCount: number;
  };
}

export interface ExportedOrderRow {
  id: string;
  orderNo: string;
  appId: string;
  tenantId: string;
  kind: string;
  planId: string | null;
  rechargePackageId: string | null;
  creditedPoints: number | null;
  amount: number;
  currency: string;
  status: string;
  paidAt: string | null;
  createdAt: string;
}

export interface OrdersExportResponse {
  filename: string;
  contentType: string;
  rowCount: number;
  truncated: boolean;
  limit: number;
  csv: string;
  rows: ExportedOrderRow[];
}
