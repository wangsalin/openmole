import type { MfaRequiredResponse } from './types/mfa';

export interface ApiErrorBody {
  requestId?: string;
  code?: string;
  message?: string;
  details?: unknown;
  statusCode?: number;
  path?: string;
}

export interface SessionUser {
  id: string;
  email?: string | null;
  emailVerifiedAt?: string | null;
  displayName?: string | null;
}

export interface SessionRole {
  id: string;
  roleKey: string;
  name?: string;
  dataScope?: string;
  appId?: string | null;
  tenantId?: string | null;
}

export interface ActiveContext {
  appId?: string;
  tenantId?: string | null;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  sessionId?: string;
  expiresAt?: string;
  accessTokenExpiresAt?: string;
  refreshExpiresAt?: string;
  user: SessionUser;
  roles: SessionRole[];
  activeContext?: ActiveContext;
}

export type LoginResponse = AuthSession | MfaRequiredResponse;

export interface SiteSettings {
  brandName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  siteDomain: string | null;
  footerText: string;
  defaultLocale: 'zh-CN' | 'en-US';
  timezone: string;
  registrationEnabled: boolean;
  registrationGiftCredits: number;
  registrationAppId: string | null;
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  updatedAt: string | null;
}

export type SiteSettingsDraft = Omit<SiteSettings, 'updatedAt'>;
export type UpdateSiteSettingsPayload = Partial<SiteSettingsDraft>;

export interface ContextOption {
  app?: { id: string; name: string; appKey?: string };
  tenant?: { id: string; name: string } | null;
  role?: { id: string; name: string; roleKey: string };
  membership: {
    appId: string;
    tenantId?: string | null;
    roleId: string;
  };
}

export interface MenuItem {
  id: string;
  menuKey?: string;
  parentId?: string | null;
  title?: string;
  name?: string;
  path?: string | null;
  icon?: string | null;
  componentKey?: string | null;
  moduleId?: string | null;
  sortOrder?: number;
  permissionKey?: string | null;
  children?: MenuItem[];
}

export interface AuthPermissionsResponse {
  isSuperAdmin: boolean;
  permissions: string[];
}

export interface CurrentUser {
  sub: string;
  email?: string | null;
  emailVerifiedAt?: string | null;
  displayName?: string;
  activeContext?: ActiveContext;
  roles?: SessionRole[];
}

export interface HealthDependency {
  status: 'ok' | 'error';
  latencyMs: number;
}

export interface HealthReport {
  status: 'ok' | 'degraded';
  timestamp: string;
  latencyMs: number;
  checks: Record<'postgres' | 'redis' | 'minio', HealthDependency>;
}

export interface DashboardTodos {
  pendingTasks: number;
  failedTasks: number;
  aiFailures24h: number;
  expiringSubscriptions7d: number;
  failedWebhooks: number;
  lowBalanceTenants?: number;
  expiringTenants7d?: number;
  disabledWorkflows?: number;
  workflowFailures24h?: number;
  highFailureProviders?: number;
  pendingVerifications?: number;
  openSupportTickets?: number;
}

export interface DashboardTrendPoint {
  date: string;
  orders: number;
  revenueCents: number;
  aiCalls: number;
  aiCostAmount: number;
  failedTasks: number;
}

export interface DashboardExceptionItem {
  id: string;
  source: 'task' | 'ai_call' | string;
  title: string;
  reason?: string | null;
  requestId?: string | null;
  createdAt: string;
}

export interface DashboardSummaryResponse {
  tenants: number;
  orders: number;
  aiCalls: number;
  tasks: number;
  todayRevenueCents?: number;
  todayAiCostAmount?: number;
  workflowSuccessRate24h?: number | null;
  todos?: DashboardTodos;
  trends7d?: DashboardTrendPoint[];
  trends30d?: DashboardTrendPoint[];
  recentExceptions?: DashboardExceptionItem[];
}

export interface TenantSummaryCounts {
  all: number;
  active: number;
  suspended: number;
  archived: number;
  expiring7d?: number;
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

export interface TenantOverviewResponse {
  tenant: Record<string, unknown> & {
    lifecycleStatus?: 'active' | 'suspended' | 'archived' | string;
  };
  memberCount: number;
  totalMemberCount?: number;
  activeSubscription?: TenantOverviewSubscription | null;
  quotaSummary?: {
    totalBuckets: number;
    totalLimit: number;
    totalUsed: number;
    utilizationPercent?: number;
    buckets?: Array<Record<string, unknown>>;
  } | null;
  recentOrdersCount: number;
  recentAudits?: Array<Record<string, unknown>>;
}

export interface PaginatedListResponse<T> {
  items: T[];
  page?: number;
  pageSize?: number;
  total?: number;
  hasMore?: boolean;
  counts?: Record<string, number>;
}

export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type SupportTicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface SupportUserSummary {
  id: string;
  email: string | null;
  displayName: string | null;
}

export interface SupportComment {
  id: string;
  ticketId?: string;
  authorUserId?: string;
  author?: SupportUserSummary | null;
  body: string;
  isInternal?: boolean;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketNo?: string;
  appId?: string;
  tenantId: string;
  title: string;
  description?: string;
  category?: string | null;
  priority: SupportTicketPriority | string;
  status: SupportTicketStatus | string;
  creatorUserId?: string;
  assigneeUserId?: string | null;
  assigneeMembershipId?: string | null;
  creator?: SupportUserSummary | null;
  assignee?: SupportUserSummary | null;
  commentCount?: number;
  resolvedAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  comments?: SupportComment[];
}

export interface ResolvedModuleState {
  id: string;
  name: string;
  version?: string;
  description?: string;
  category: 'core' | 'ai' | 'business' | string;
  dependencies?: string[];
  menuKeys?: string[];
  permissions?: string[];
  defaultEnabled?: boolean;
  canDisable?: boolean;
  profileGuard?: 'none' | 'ai' | string;
  profileEnabled: boolean;
  appOverride: boolean | null;
  tenantOverride: boolean | null;
  appEnabled: boolean;
  tenantEnabled: boolean;
  effectiveEnabled: boolean;
  disabledReason?:
    | 'profile_disabled'
    | 'app_disabled'
    | 'tenant_disabled'
    | 'dependency_disabled'
    | null;
}

export interface ModulesListResponse {
  profile: 'core' | 'full' | string;
  appId: string | null;
  tenantId: string | null;
  items: ResolvedModuleState[];
}

export interface AppMemberUser {
  id: string;
  email: string | null;
  displayName: string | null;
  status?: string;
}

export interface AppMemberRole {
  id: string;
  name: string;
  roleKey: string;
  status?: string;
}

export interface AppMember {
  id: string;
  appId?: string;
  status: string;
  userId: string;
  roleId: string;
  createdAt?: string;
  updatedAt?: string;
  user?: AppMemberUser;
  role?: AppMemberRole;
}

export type AppMembersResponse = PaginatedListResponse<AppMember>;

export interface PlatformMemberRole {
  id: string;
  name: string;
  roleKey: string;
  dataScope?: string;
  status?: string;
}

export interface PlatformMember {
  id: string;
  appId?: string;
  status: string;
  userId: string;
  roleId: string;
  createdAt?: string;
  updatedAt?: string;
  user?: AppMemberUser;
  role?: PlatformMemberRole;
}

export type PlatformMembersResponse = PaginatedListResponse<PlatformMember>;
