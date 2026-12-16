import type { PermissionChecker } from './PermissionContext';

export type TenantOperationTabKey =
  | 'subscriptions'
  | 'orders'
  | 'ledger'
  | 'quotas'
  | 'audit';

export const tenantOperationReadPermissions: Record<
  TenantOperationTabKey,
  string
> = {
  subscriptions: 'billing.subscription.read',
  orders: 'billing.order.read',
  ledger: 'usage.ledger.read',
  quotas: 'usage.quota.read',
  audit: 'system.audit.read',
};

export const tenantOperationWritePermissions = {
  subscriptions: 'billing.subscription.create',
  ledger: 'usage.ledger.create',
  quotas: 'usage.entitlement.check',
} as const;

export function canReadTenantOperation(
  key: TenantOperationTabKey,
  permissions: PermissionChecker,
) {
  return permissions.can(tenantOperationReadPermissions[key]);
}

export function canWriteTenantOperation(
  key: keyof typeof tenantOperationWritePermissions,
  permissions: PermissionChecker,
) {
  return permissions.can(tenantOperationWritePermissions[key]);
}

export function filterReadableTenantOperationTabs<
  T extends { key: TenantOperationTabKey },
>(tabs: readonly T[], permissions: PermissionChecker): T[] {
  return tabs.filter((tab) => canReadTenantOperation(tab.key, permissions));
}

export function hasTenantOperationReadAccess(
  permissions: PermissionChecker,
) {
  return (
    Object.keys(tenantOperationReadPermissions) as TenantOperationTabKey[]
  ).some((key) => canReadTenantOperation(key, permissions));
}
