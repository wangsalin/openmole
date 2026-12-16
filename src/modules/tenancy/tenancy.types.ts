import { Tenant } from '@prisma/client';

export interface TenantSummaryCounts {
  all: number;
  active: number;
  suspended: number;
  archived: number;
  expiring7d: number;
}

export interface TenantOverviewSubscription {
  id: string;
  planId: string;
  planName: string | null;
  status: string;
  startAt: string;
  endAt: string;
  autoRenew: boolean;
}

export interface TenantQuotaBucketSummary {
  id: string;
  featureKey: string;
  metric: string;
  limit: number;
  used: number;
  periodStart: string;
  periodEnd: string;
}

export interface TenantOverviewAuditEntry {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  userId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface TenantOverviewResponse {
  tenant: Tenant & {
    lifecycleStatus: 'active' | 'suspended' | 'archived' | string;
  };
  memberCount: number;
  totalMemberCount: number;
  activeSubscription: TenantOverviewSubscription | null;
  quotaSummary: {
    totalBuckets: number;
    totalLimit: number;
    totalUsed: number;
    utilizationPercent: number;
    buckets: TenantQuotaBucketSummary[];
  };
  recentOrdersCount: number;
  recentAudits: TenantOverviewAuditEntry[];
}

export type TenantLifecycleAction = 'suspend' | 'restore' | 'archive';

export interface TenantLifecycleActionResponse {
  tenant: Tenant;
  action: TenantLifecycleAction;
  reason: string;
  revokedUsers: number;
  revokedSessions: number;
  auditLogId: string | null;
}
