import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  PricingFeature,
  PricingFeatureBatchResponse,
  PricingFeatureBatchUpdateItem,
  PricingFeatureListQuery,
  PricingFeatureListResponse,
  PricingFeatureUpdateInput,
  PricingPlan,
  PricingPlanUpdateInput,
  RechargePackage,
  RechargePackageInput,
  RechargePackageListQuery,
  RechargePackageListResponse,
  TenantWallet,
  WalletAdjustmentInput,
  WalletAdjustmentResult,
  WalletListQuery,
  WalletListResponse,
  WalletTransactionListQuery,
  WalletTransactionListResponse,
} from '../../types/wallet-pricing';

function queryString(
  values: Record<string, string | number | boolean | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

function normalizePage<T>(
  value: T[] | {
    items?: T[];
    page?: number;
    pageSize?: number;
    total?: number;
    hasMore?: boolean;
  },
  requestedPage: number,
  requestedPageSize: number,
) {
  if (Array.isArray(value)) {
    return {
      items: value,
      page: requestedPage,
      pageSize: requestedPageSize,
      total: value.length,
      hasMore: false,
    };
  }
  const items = value.items ?? [];
  return {
    items,
    page: value.page ?? requestedPage,
    pageSize: value.pageSize ?? requestedPageSize,
    total: value.total ?? items.length,
    hasMore: value.hasMore ?? false,
  };
}

export function listWallets(
  query: WalletListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<WalletListResponse>(
    `/admin/v1/wallets${queryString({ ...query })}`,
    { context, signal },
  );
}

export function getTenantWallet(
  tenantId: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<TenantWallet>(
    `/admin/v1/tenants/${encodeURIComponent(tenantId)}/wallet`,
    { context, signal },
  );
}

export async function listTenantWalletTransactions(
  tenantId: string,
  query: WalletTransactionListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const value = await apiRequest<
    WalletTransactionListResponse | WalletTransactionListResponse['items']
  >(
    `/admin/v1/tenants/${encodeURIComponent(tenantId)}/wallet/transactions${queryString({
      ...query,
    })}`,
    { context, signal },
  );
  return normalizePage(value, query.page, query.pageSize);
}

export function adjustTenantWallet(
  tenantId: string,
  input: WalletAdjustmentInput,
  context?: ActiveContext,
) {
  return apiRequest<WalletAdjustmentResult>(
    `/admin/v1/tenants/${encodeURIComponent(tenantId)}/wallet/adjustments`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

export async function listRechargePackages(
  query: RechargePackageListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const value = await apiRequest<
    RechargePackageListResponse | RechargePackageListResponse['items']
  >(
    `/admin/v1/recharge-packages${queryString({ ...query })}`,
    { context, signal },
  );
  return normalizePage(value, query.page, query.pageSize);
}

export function createRechargePackage(
  input: RechargePackageInput,
  context?: ActiveContext,
) {
  return apiRequest<RechargePackage>('/admin/v1/recharge-packages', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateRechargePackage(
  id: string,
  input: RechargePackageInput,
  context?: ActiveContext,
) {
  return apiRequest<RechargePackage>(
    `/admin/v1/recharge-packages/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export async function listPricingFeatures(
  query: PricingFeatureListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const value = await apiRequest<
    PricingFeatureListResponse | PricingFeatureListResponse['items']
  >(
    `/admin/v1/pricing/features${queryString({ ...query })}`,
    { context, signal },
  );
  return normalizePage(value, query.page, query.pageSize);
}

export function updatePricingFeature(
  id: string,
  input: PricingFeatureUpdateInput,
  context?: ActiveContext,
) {
  return apiRequest<PricingFeature>(
    `/admin/v1/pricing/features/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export async function updatePricingFeaturesBatch(
  items: PricingFeatureBatchUpdateItem[],
  context?: ActiveContext,
) {
  const value = await apiRequest<
    PricingFeature[] | {
      items?: PricingFeature[];
      updated?: number;
    }
  >('/admin/v1/pricing/features/batch', {
    method: 'PATCH',
    body: JSON.stringify({ items }),
    context,
  });
  const savedItems = Array.isArray(value) ? value : value.items ?? [];
  return {
    items: savedItems,
    updated:
      Array.isArray(value) || value.updated === undefined
        ? savedItems.length
        : value.updated,
  } satisfies PricingFeatureBatchResponse;
}

export async function listPricingPlans(
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const value = await apiRequest<{ items: PricingPlan[] }>('/admin/v1/plans', {
    context,
    signal,
  });
  return value.items;
}

export function updatePricingPlan(
  id: string,
  input: PricingPlanUpdateInput,
  context?: ActiveContext,
) {
  return apiRequest<PricingPlan>(
    `/admin/v1/plans/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}
