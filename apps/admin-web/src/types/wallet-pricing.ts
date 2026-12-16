export type WalletTransactionType =
  | 'recharge'
  | 'gift'
  | 'adjustment'
  | 'usage'
  | 'refund'
  | string;

export interface TenantWallet {
  id: string | null;
  appId: string;
  tenantId: string;
  tenantName?: string | null;
  balance: number;
  reservedBalance: number;
  availableBalance: number;
  lowBalanceThreshold: number;
  isLowBalance: boolean;
  updatedAt?: string | null;
}

export interface WalletListQuery {
  page: number;
  pageSize: number;
  search?: string;
  lowBalance?: boolean;
}

export interface WalletListResponse {
  items: TenantWallet[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  summary?: {
    totalBalance?: number;
    lowBalanceCount?: number;
  };
}

export interface WalletTransaction {
  id: string;
  walletId?: string | null;
  type: WalletTransactionType;
  points: number;
  balanceBefore: number;
  balanceAfter: number;
  note?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface WalletTransactionListQuery {
  page: number;
  pageSize: number;
  type?: string;
}

export interface WalletTransactionListResponse {
  items: WalletTransaction[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface WalletAdjustmentInput {
  points: number;
  note: string;
  idempotencyKey: string;
}

export interface WalletAdjustmentResult {
  wallet: TenantWallet;
  transaction: WalletTransaction;
  idempotent?: boolean;
}

export interface RechargePackage {
  id: string;
  appId: string;
  name: string;
  amount: number;
  basePoints: number;
  giftRate: number;
  giftPoints: number;
  totalPoints: number;
  enabled: boolean;
  status?: string;
  sortOrder: number;
  note?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RechargePackageListQuery {
  page: number;
  pageSize: number;
  search?: string;
  enabled?: boolean;
}

export interface RechargePackageListResponse {
  items: RechargePackage[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface RechargePackageInput {
  appId?: string;
  name: string;
  amount: number;
  basePoints: number;
  giftRate: number;
  enabled: boolean;
  status?: string;
  sortOrder: number;
  note?: string;
}

export interface PricingPlan {
  id: string;
  appId: string;
  name: string;
  description?: string | null;
  priceMonthly: number;
  priceYearly: number;
  status: string;
  isPublic: boolean;
  isRecommended: boolean;
  giftPoints?: number | null;
  storageQuotaMb?: number | null;
}

export interface PricingPlanUpdateInput {
  name?: string;
  description?: string;
  priceMonthly?: number;
  priceYearly?: number;
  giftPoints?: number;
  storageQuotaMb?: number | null;
  status?: string;
  isPublic?: boolean;
  isRecommended?: boolean;
}

export interface PricingFeature {
  id: string;
  planId: string;
  planName?: string | null;
  featureId: string;
  featureKey: string;
  featureName?: string | null;
  module?: string | null;
  enabled: boolean;
  quotaType?: string | null;
  quotaLimit?: number | null;
  resetCycle?: string | null;
  unitPricePoints: number;
  advancedAddonPoints: number;
  pricingNote?: string | null;
}

export interface PricingFeatureListQuery {
  page: number;
  pageSize: number;
  planId?: string;
  search?: string;
}

export interface PricingFeatureListResponse {
  items: PricingFeature[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface PricingFeatureUpdateInput {
  unitPricePoints: number;
  advancedAddonPoints: number;
  pricingNote?: string;
  enabled?: boolean;
}

export interface PricingFeatureBatchUpdateItem
  extends PricingFeatureUpdateInput {
  id: string;
}

export interface PricingFeatureBatchResponse {
  items: PricingFeature[];
  updated: number;
}
