export interface TenantExportSection<T> {
  items: T[];
  total: number | null;
  returned: number;
  truncated: boolean;
  skipped: boolean;
}

export interface TenantExportTenantProfile {
  id: string;
  appId: string;
  name: string;
  tenantType: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  industry: string | null;
  region: string | null;
  status: string;
  lifecycleStatus: string;
  currentPlanId: string | null;
  subscriptionStatus: string | null;
  expiredAt: string | null;
  source: string | null;
  remark: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TenantExportAppProfile {
  id: string;
  name: string;
  appKey: string;
  appType: string;
  domain: string | null;
  status: string;
  createdAt: string;
}

export interface TenantExportMember {
  membershipId: string;
  status: string;
  joinedAt: string;
  updatedAt: string;
  user: {
    id: string;
    email: string | null;
    displayName: string | null;
    status: string;
  } | null;
  role: {
    id: string;
    roleKey: string;
    name: string;
    dataScope: string;
    isBuiltin: boolean;
  } | null;
}

export interface TenantExportSubscription {
  id: string;
  planId: string;
  planName: string | null;
  status: string;
  startAt: string;
  endAt: string;
  autoRenew: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantExportOrder {
  id: string;
  orderNo: string;
  kind: string;
  planId: string | null;
  rechargePackageId: string | null;
  amount: string;
  currency: string;
  status: string;
  paidAt: string | null;
  paymentExpiresAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantExportUsageRow {
  featureKey: string;
  metric: string;
  quantity: number;
  callCount: number;
  costAmount: number | null;
  chargeAmount: number | null;
}

export interface TenantExportQuotaBucket {
  id: string;
  featureKey: string;
  metric: string;
  limit: number;
  used: number;
  periodStart: string;
  periodEnd: string;
  updatedAt: string;
}

export interface TenantExportWallet {
  balance: number;
  reservedBalance: number;
  lowBalanceThreshold: number;
  updatedAt: string;
}

export interface TenantExportSupportTicket {
  id: string;
  ticketNo: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface TenantExportAnnouncement {
  id: string;
  title: string;
  level: string;
  status: string;
  pinned: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantExportAuditEntry {
  id: string;
  action: string;
  resource: string;
  resourceId: string | null;
  userId: string | null;
  createdAt: string;
}

export interface TenantExportBundle {
  schemaVersion: '1.0';
  exportedAt: string;
  scope: {
    appId: string;
    tenantId: string;
    generatedBy: string | null;
  };
  limits: {
    perSection: number;
    maxPerSection: number;
  };
  tenant: TenantExportTenantProfile;
  app: TenantExportAppProfile | null;
  sections: {
    members: TenantExportSection<TenantExportMember>;
    subscriptions: TenantExportSection<TenantExportSubscription>;
    orders: TenantExportSection<TenantExportOrder>;
    usage: TenantExportSection<TenantExportUsageRow>;
    quotaBuckets: TenantExportSection<TenantExportQuotaBucket>;
    wallet: TenantExportSection<TenantExportWallet>;
    supportTickets: TenantExportSection<TenantExportSupportTicket>;
    announcements: TenantExportSection<TenantExportAnnouncement>;
    audits: TenantExportSection<TenantExportAuditEntry>;
  };
}
