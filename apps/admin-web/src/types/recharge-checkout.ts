export interface RechargePackageSummary {
  id: string;
  appId: string;
  name: string;
  amount: number;
  currency: string;
  basePoints: number;
  giftRate: number;
  giftPoints: number;
  totalPoints: number;
  enabled: boolean;
  status: string;
  sortOrder: number;
  note?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RechargeProductSnapshot {
  version: 1;
  packageId: string;
  name: string;
  amount: string;
  currency: string;
  basePoints: number;
  giftRate: number;
  giftPoints: number;
  totalPoints: number;
  capturedAt: string;
}

export interface RechargeOrderSummary {
  id: string;
  appId: string;
  tenantId: string;
  kind: 'recharge';
  orderNo: string;
  amount: number;
  currency: string;
  status: string;
  paidAt?: string | null;
  paymentExpiresAt?: string | null;
  cancelledAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  productSnapshot: RechargeProductSnapshot;
}

export interface RechargePaymentTransaction {
  id: string;
  provider: string;
  providerTradeNo?: string | null;
  amount: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface RechargeRefundClaim {
  id: string;
  orderId: string;
  requestedPoints: number;
  recoveredPoints: number;
  outstandingPoints: number;
  status: 'pending' | 'settled';
  settledAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RechargeCheckoutResult {
  idempotent: boolean;
  order: RechargeOrderSummary;
  transaction: RechargePaymentTransaction;
  checkout: {
    provider: 'mock';
    mode: 'mock';
    orderNo: string;
    amount: number;
    currency: string;
    totalPoints: number;
    paymentExpiresAt: string;
    webhookPath: string;
    signatureHeader: string;
  };
}
