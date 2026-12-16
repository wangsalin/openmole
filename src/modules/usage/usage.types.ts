export interface QuotaMetricSummary {
  metric: string;
  buckets: number;
  totalLimit: number;
  totalUsed: number;
  remaining: number;
  utilizationPercent: number;
}

export interface UsageQuotaSummary {
  unit: 'quota_units';
  bucketCount: number;
  activeBucketCount: number;
  totalLimit: number;
  totalUsed: number;
  remaining: number;
  utilizationPercent: number;
  byMetric: QuotaMetricSummary[];
}

export interface UsageReservation {
  operationId?: string;
  quotaId?: string;
  appId: string;
  tenantId: string;
  featureKey: string;
  metric: string;
  quantity: number;
  walletReservation?: {
    reservationId: string;
    walletId: string;
    appId: string;
    tenantId: string;
    points: number;
    status: 'reserved' | 'confirmed' | 'released';
    expiresAt?: Date | null;
  };
}

export interface UsageEntitlementQuota {
  id: string;
  appId: string;
  tenantId: string;
  featureKey: string;
  metric: string;
  limit: number;
  used: number;
  periodStart: Date;
  periodEnd: Date;
}

export interface UsageEntitlementSnapshot {
  allowed: boolean;
  reason: string;
  requested?: number;
  remaining?: number;
  appId?: string;
  subscriptionId?: string;
  planId?: string;
  featureKey?: string;
  metric?: string;
  unitPricePoints?: number;
  quota?: UsageEntitlementQuota;
  reservation?: UsageReservation;
}

export interface BeginUsageOperationInput {
  appId: string;
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  featureKey: string;
  metric: string;
  quantity: number;
  createdBy?: string;
  ttlSeconds?: number;
}

export interface UsageOperationStart {
  operationId: string;
  requestHash: string;
  entitlement: UsageEntitlementSnapshot;
  reservation?: UsageReservation;
}

export type BeginUsageOperationResult =
  | {
      replay: true;
      operationId: string;
      status: 'succeeded' | 'failed';
      errorCode?: string | null;
      httpStatus?: number | null;
      response: unknown;
    }
  | {
      replay: false;
      operation: UsageOperationStart;
    };

export interface UsageMaintenanceScope {
  appId?: string;
  tenantId?: string;
}

export interface UsageOperationCleanupResult {
  scanned: number;
  expired: number;
  failed: number;
  walletReservations: {
    scanned: number;
    released: number;
    failed: number;
  };
}

export interface UsageMaintenanceRun extends UsageOperationCleanupResult {
  status: 'completed';
  trigger: 'scheduler' | 'manual';
  startedAt: Date;
  completedAt: Date;
  durationMs: number;
  scope: UsageMaintenanceScope;
  auditRecorded?: boolean;
}

export interface UsageMaintenanceSkipped {
  status: 'skipped';
  reason: 'already_running';
  startedAt: Date;
  runningSince?: Date;
}
