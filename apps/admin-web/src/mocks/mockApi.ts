import type {
  ActiveContext,
  AuthSession,
  CurrentUser,
  MenuItem,
  SessionRole,
  SiteSettings,
} from "../types";
import type { WorkflowGraph } from "../types/workflow";
import {
  isMockToken,
  MOCK_ROLE_OPTIONS,
  MOCK_TOKEN_PREFIX,
  type MockRoleKey,
} from "./mockMode";
import {
  createMockDashboardSummary,
  createMockSiteSettings,
  createMockWorkflowValidation,
  mockAiCalls,
  mockAiModels,
  mockAiProviders,
  mockAiRoutes,
  mockAnnouncements,
  mockApps,
  mockAppMembers,
  mockAuthPolicy,
  mockBackupDrills,
  mockBackupPolicy,
  mockBackupRuns,
  mockDeveloperApiKeys,
  mockDeveloperCatalog,
  mockDeveloperDeliveries,
  mockDeveloperWebhooks,
  mockHealth,
  mockKnowledgeBases,
  mockKnowledgeIndexVersions,
  mockKnowledgeUsage,
  mockNotificationDeliveries,
  mockNotificationTemplates,
  mockNotifications,
  mockOrders,
  mockPaymentChannels,
  mockPermissions,
  mockPlatformMembers,
  mockPlans,
  mockPricingFeatures,
  mockPromptVersions,
  mockPrompts,
  mockRagConfig,
  mockRechargePackages,
  mockRoles,
  mockScenarios,
  mockSessions,
  mockStorageConfigurations,
  mockSubscriptions,
  mockTenants,
  mockUsers,
  mockWalletTransactions,
  mockWallets,
  mockWorkflowGraph,
  mockWorkflowTemplates,
  mockWorkflowTestRuns,
  mockWorkflowVersions,
  mockWorkflows,
} from "./mockFixtures";

export { isMockModeEnabled, isMockToken, MOCK_ROLE_OPTIONS } from "./mockMode";
export type { MockRoleKey, MockRoleOption } from "./mockMode";

export interface MockApiRequest {
  method?: string;
  body?: BodyInit | null;
  token?: string | null;
  context?: ActiveContext;
}

export interface MockApiResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface MockDownloadResponse {
  blob: Blob;
  filename: string;
}

const DEFAULT_CONTEXT: ActiveContext = {
  appId: "app-aurora",
  tenantId: null,
};

const APP_IDS = new Set(["app-aurora", "app-nova", "app-lab"]);
const ROLE_KEYS = new Set<MockRoleKey>(
  MOCK_ROLE_OPTIONS.map((option) => option.roleKey),
);
const ALL_MENU_KEYS = [
  "dashboard",
  "app-center",
  "notification.center",
  "notification.manage",
  "tenancy",
  "tenancy.recovery",
  "tenancy.verifications",
  "identity.users",
  "identity.roles",
  "identity.permissions",
  "platform.members",
  "billing.finance",
  "billing",
  "billing.pricing",
  "billing.wallets",
  "billing.orders",
  "billing.subscriptions",
  "billing.payments",
  "billing.providerCosts",
  "ai-center",
  "ai.prompts",
  "ai.scenarios",
  "ai.workflows",
  "ai.monitor",
  "knowledge",
  "knowledge.rag",
  "knowledge.usage",
  "knowledge.files",
  "knowledge.public",
  "developer",
  "support",
  "system.settings",
  "system.dict",
  "system.auth",
  "system.sessions",
  "system.backups",
  "system.storage",
  "system.tasks",
  "system.audit",
];

const FINANCE_MENU_KEYS = [
  "dashboard",
  "notification.center",
  "tenancy",
  "identity.users",
  "billing.finance",
  "billing",
  "billing.pricing",
  "billing.wallets",
  "billing.orders",
  "billing.subscriptions",
  "billing.payments",
  "billing.providerCosts",
  "support",
  "system.audit",
];

const MENU_PERMISSIONS: Record<string, string> = {
  "notification.center": "notification.read",
  "notification.manage": "notification.manage",
  "tenancy.recovery": "tenant.update",
  "tenancy.verifications": "tenant.verification.read",
  "billing.finance": "billing.finance.read",
  "billing.pricing": "finance.pricing.read",
  "billing.wallets": "finance.wallet.read",
  "billing.orders": "billing.order.read",
  "billing.payments": "billing.payment.read",
  "billing.providerCosts": "billing.provider_cost.read",
  "ai.prompts": "ai.prompt.read",
  "ai.scenarios": "ai.scenario.read",
  "ai.workflows": "ai.workflow.read",
  "ai.monitor": "ai.call.read",
  "knowledge.rag": "knowledge.config.read",
  "knowledge.usage": "knowledge.analytics.read",
  "knowledge.files": "knowledge.file.read",
  "knowledge.public": "knowledge.public.read",
  "system.auth": "auth.policy.read",
  "system.sessions": "auth.session.read",
  "system.backups": "system.backup.read",
  "system.storage": "system.storage.read",
};

const MOCK_OPERATOR_PERMISSIONS = [
  "dashboard.read",
  "app.read",
  "tenant.read",
  "tenant.create",
  "tenant.update",
  "tenant.export",
  "tenant.member.read",
  "tenant.member.create",
  "tenant.member.update",
  "tenant.member.disable",
  "tenant.verification.read",
  "tenant.verification.review",
  "identity.user.read",
  "identity.user.create",
  "identity.user.update",
  "identity.user.delete",
  "identity.user.restore",
  "permission.role.read",
  "system.audit.read",
  "system.setting.read",
  "auth.policy.read",
  "auth.session.read",
  "auth.session.revoke",
  "system.backup.read",
  "system.storage.read",
  "system.storage.update",
  "system.storage.test",
  "task.read",
  "billing.plan.read",
  "finance.wallet.read",
  "finance.recharge.read",
  "finance.pricing.read",
  "billing.subscription.read",
  "billing.order.read",
  "billing.provider_cost.read",
  "billing.provider_cost.update",
  "billing.provider_cost.review",
  "usage.operations.read",
  "usage.operations.cleanup",
  "ai.provider.read",
  "ai.model.read",
  "ai.route.read",
  "ai.call.read",
  "ai.call.retry",
  "ai.call.reconcile",
  "ai.prompt.read",
  "ai.prompt.update",
  "ai.prompt.test-run",
  "ai.scenario.read",
  "ai.scenario.create",
  "ai.scenario.update",
  "ai.scenario.publish",
  "ai.scenario.test-run",
  "ai.workflow.read",
  "ai.workflow.create",
  "ai.workflow.update",
  "ai.workflow.publish",
  "ai.workflow.test-run",
  "knowledge.base.read",
  "knowledge.config.read",
  "knowledge.config.update",
  "knowledge.rag.test",
  "knowledge.file.read",
  "knowledge.chunk.read",
  "knowledge.integrity.read",
  "knowledge.analytics.read",
  "knowledge.public.read",
  "knowledge.public.update",
  "knowledge.public.publish",
  "knowledge.public.analytics.read",
  "notification.read",
  "notification.manage",
  "notification.publish",
  "support.ticket.read",
  "support.ticket.create",
  "support.ticket.assign",
  "support.ticket.update",
  "support.ticket.resolve",
  "support.ticket.close",
  "support.ticket.reopen",
  "support.comment.create",
];

const MOCK_FINANCE_PERMISSIONS = [
  "dashboard.read",
  "app.read",
  "tenant.read",
  "identity.user.read",
  "system.audit.read",
  "billing.feature.read",
  "billing.feature.create",
  "billing.feature.update",
  "billing.plan.read",
  "billing.plan.create",
  "billing.plan.update",
  "finance.wallet.read",
  "finance.wallet.adjust",
  "finance.recharge.read",
  "finance.recharge.update",
  "finance.pricing.read",
  "finance.pricing.update",
  "billing.subscription.read",
  "billing.subscription.create",
  "billing.subscription.renew",
  "billing.order.read",
  "billing.order.create",
  "billing.order.pay",
  "billing.order.refund",
  "billing.payment.read",
  "billing.payment.update",
  "billing.provider_cost.read",
  "billing.provider_cost.update",
  "billing.provider_cost.review",
  "usage.ledger.read",
  "usage.quota.read",
  "usage.entitlement.check",
  "usage.operations.read",
  "ai.provider.read",
  "ai.call.read",
  "ai.call.refund",
  "ai.workflow.read",
  "notification.read",
];

const MENU_COMPONENTS: Record<string, string> = {
  dashboard: "overview",
  "app-center": "apps",
  "notification.center": "notifications",
  "notification.manage": "notifications-manage",
  tenancy: "tenants",
  "tenancy.recovery": "tenant-recovery",
  "tenancy.verifications": "verifications",
  "identity.users": "users",
  "identity.roles": "roles",
  "identity.permissions": "permissions",
  "platform.members": "platform-members",
  "billing.finance": "finance-overview",
  billing: "plans",
  "billing.pricing": "pricing-studio",
  "billing.wallets": "wallets",
  "billing.orders": "orders",
  "billing.subscriptions": "subscriptions",
  "billing.payments": "payment-channels",
  "billing.providerCosts": "provider-costs",
  "ai-center": "ai-center",
  "ai.prompts": "prompts",
  "ai.scenarios": "scenarios",
  "ai.workflows": "workflow-studio",
  "ai.monitor": "ai-monitor",
  knowledge: "knowledge-bases",
  "knowledge.rag": "rag-config",
  "knowledge.usage": "knowledge-usage",
  "knowledge.files": "knowledge-files",
  "knowledge.public": "public-knowledge",
  developer: "developer",
  support: "support",
  "system.settings": "site-settings",
  "system.dict": "dictionary",
  "system.auth": "auth-policy",
  "system.sessions": "sessions",
  "system.backups": "backups",
  "system.storage": "storage",
  "system.tasks": "tasks",
  "system.audit": "audit",
};

const MODULE_MENU_KEYS: Record<string, string[]> = {
  core: [
    "dashboard",
    "app-center",
    "notification.center",
    "notification.manage",
    "tenancy",
    "tenancy.recovery",
    "tenancy.verifications",
    "identity.users",
    "identity.roles",
    "identity.permissions",
    "platform.members",
    "system.settings",
    "system.dict",
    "system.auth",
    "system.sessions",
    "system.backups",
    "system.storage",
    "system.tasks",
    "system.audit",
  ],
  billing: [
    "billing.finance",
    "billing",
    "billing.pricing",
    "billing.wallets",
    "billing.orders",
    "billing.subscriptions",
    "billing.payments",
    "billing.providerCosts",
  ],
  "ai-center": [
    "ai-center",
    "ai.prompts",
    "ai.scenarios",
    "ai.workflows",
    "ai.monitor",
  ],
  knowledge: [
    "knowledge",
    "knowledge.rag",
    "knowledge.usage",
    "knowledge.files",
    "knowledge.public",
  ],
  developer: ["developer"],
  support: ["support"],
};

function moduleIdForMenuKey(menuKey: string) {
  return (
    Object.entries(MODULE_MENU_KEYS).find(([, keys]) =>
      keys.includes(menuKey),
    )?.[0] ?? null
  );
}

const ROLE_PROFILES: Record<
  MockRoleKey,
  { id: string; name: string; userId: string; displayName: string }
> = {
  platform_super_admin: {
    id: "role-platform-super",
    name: "平台超级管理员",
    userId: "user-platform-super",
    displayName: "平台超管",
  },
  platform_operator: {
    id: "role-platform-operator",
    name: "平台运营",
    userId: "user-platform-operator",
    displayName: "平台运营",
  },
  platform_finance: {
    id: "role-platform-finance",
    name: "平台财务",
    userId: "user-platform-finance",
    displayName: "平台财务",
  },
};

const tenantState = mockTenants.map((tenant) => ({ ...tenant }));
const walletState = mockWallets.map((wallet) => ({ ...wallet }));
const walletTransactionState = mockWalletTransactions.map((item) => ({
  ...item,
}));
const planState = mockPlans.map((plan) => ({ ...plan }));
const pricingFeatureState = mockPricingFeatures.map((item) => ({ ...item }));
const rechargePackageState = mockRechargePackages.map((item) => ({ ...item }));
const subscriptionState = mockSubscriptions.map((item) => ({ ...item }));
const paymentChannelState = mockPaymentChannels.map((item) => ({ ...item }));
const notificationState = mockNotifications.map((item) => ({ ...item }));
const notificationTemplateState = mockNotificationTemplates.map((item) => ({
  ...item,
}));
const notificationDeliveryState = mockNotificationDeliveries.map((item) => ({
  ...item,
}));
let notificationTemplateSequence = 0;
const sessionState = mockSessions.map((item) => ({ ...item }));
const backupRunState = mockBackupRuns.map((item) => ({ ...item }));
const backupDrillState = mockBackupDrills.map((item) => ({ ...item }));
const developerApiKeyState = mockDeveloperApiKeys.map((item) => ({ ...item }));
const developerWebhookState = mockDeveloperWebhooks.map((item) => ({
  ...item,
}));
const developerDeliveryState = mockDeveloperDeliveries.map((item) => ({
  ...item,
}));
let backupPolicyState = { ...mockBackupPolicy };
const promptState = mockPrompts.map((item) => cloneJson(item));
let ragConfigState = cloneJson(mockRagConfig);
const knowledgeIndexVersionState: Array<Record<string, unknown>> = cloneJson(
  mockKnowledgeIndexVersions,
);
let knowledgeIndexVersionSequence = 3;
let siteSettingsState = createMockSiteSettings();
type MockWorkflowRunRecord = Record<string, unknown> & { id: string };

const workflowRunState: MockWorkflowRunRecord[] = mockWorkflowTestRuns.map(
  (item) => ({ ...item }) as MockWorkflowRunRecord,
);
const workflowState: Array<Record<string, unknown>> = mockWorkflows.map(
  (item) => ({ ...item }),
);
const workflowVersionState: Array<Record<string, unknown>> =
  mockWorkflowVersions.map((item) => cloneJson(item));
const workflowRunIdempotency = new Map<string, string>();
let workflowRunSequence = 0;
let workflowSequence = 0;
const aiCallOperationState = new Map<string, Array<Record<string, unknown>>>();
let aiCallOperationSequence = 0;
let developerSequence = 0;
type MockKnowledgeFileRecord = {
  id: string;
  knowledgeBaseId: string;
  parseStatus: string;
  file: {
    fileName: string;
    sizeBytes: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};
const uploadedKnowledgeFileState: MockKnowledgeFileRecord[] = [];
const knowledgeFileOverrides = new Map<string, Record<string, unknown>>();
const hiddenKnowledgeFileIds = new Set<string>();

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function ok(body: unknown, status = 200): MockApiResponse {
  return { status, body };
}

function fail(status: number, code: string, message: string): MockApiResponse {
  return {
    status,
    body: {
      statusCode: status,
      code,
      message,
    },
  };
}

function mockWriteDisabled(pathname: string): MockApiResponse {
  return fail(
    403,
    "MOCK_WRITE_DISABLED",
    `演示模式未连接后端，${pathname} 的写操作已禁用。刷新页面会恢复初始演示数据。`,
  );
}

function readJsonBody(body: BodyInit | null | undefined) {
  if (typeof body !== "string" || !body.trim()) return {};
  try {
    const parsed = JSON.parse(body) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function numberValue(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function paginate<T>(
  items: T[],
  page: number,
  pageSize: number,
): {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
} {
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page,
    pageSize,
    total: items.length,
    hasMore: start + pageSize < items.length,
  };
}

function queryPage(searchParams: URLSearchParams) {
  return {
    page: numberValue(searchParams.get("page"), 1),
    pageSize: numberValue(searchParams.get("pageSize"), 20),
  };
}

function sortMockRows<T extends { id?: unknown }>(
  rows: T[],
  searchParams: URLSearchParams,
  whitelist: readonly string[],
): T[] {
  const sortBy = searchParams.get("sortBy")?.trim();
  if (!sortBy || !whitelist.includes(sortBy)) return rows;
  const direction = searchParams.get("sortOrder") === "asc" ? 1 : -1;
  const compareValues = (left: unknown, right: unknown) => {
    if (left === right) return 0;
    if (left === null || left === undefined) return -1;
    if (right === null || right === undefined) return 1;
    if (typeof left === "number" && typeof right === "number") {
      return left - right;
    }
    const leftText = String(left);
    const rightText = String(right);
    const leftNumber = Number(leftText);
    const rightNumber = Number(rightText);
    if (
      leftText.trim() !== "" &&
      rightText.trim() !== "" &&
      Number.isFinite(leftNumber) &&
      Number.isFinite(rightNumber)
    ) {
      return leftNumber - rightNumber;
    }
    return leftText.localeCompare(rightText, "zh-CN", {
      numeric: true,
      sensitivity: "base",
    });
  };
  return [...rows].sort((left, right) => {
    const leftValue = (left as Record<string, unknown>)[sortBy];
    const rightValue = (right as Record<string, unknown>)[sortBy];
    const primary = compareValues(leftValue, rightValue) * direction;
    if (primary !== 0) return primary;
    return (
      String(left.id ?? "").localeCompare(String(right.id ?? "")) * direction
    );
  });
}

function roleFromEmail(email: unknown): MockRoleKey {
  const normalized = typeof email === "string" ? email.toLowerCase() : "";
  if (normalized.includes("finance")) return "platform_finance";
  if (normalized.includes("operator")) return "platform_operator";
  return "platform_super_admin";
}

function roleProfile(roleKey: MockRoleKey): SessionRole {
  const profile = ROLE_PROFILES[roleKey];
  return {
    id: profile.id,
    roleKey,
    name: profile.name,
    dataScope: "platform",
    appId: null,
    tenantId: null,
  };
}

function userForRole(roleKey: MockRoleKey) {
  const option =
    MOCK_ROLE_OPTIONS.find((item) => item.roleKey === roleKey) ??
    MOCK_ROLE_OPTIONS[0];
  const profile = ROLE_PROFILES[roleKey];
  return {
    id: profile.userId,
    email: option.email,
    displayName: profile.displayName,
  };
}

function normalizeContext(context?: ActiveContext): ActiveContext {
  const appId =
    context?.appId && APP_IDS.has(context.appId)
      ? context.appId
      : DEFAULT_CONTEXT.appId;
  return {
    appId,
    tenantId: context?.tenantId ?? null,
  };
}

function createToken(roleKey: MockRoleKey, context?: ActiveContext) {
  const normalized = normalizeContext(context);
  return `${MOCK_TOKEN_PREFIX}${roleKey}:${normalized.appId}:${
    normalized.tenantId ?? "-"
  }`;
}

function createRefreshToken(roleKey: MockRoleKey, context?: ActiveContext) {
  const normalized = normalizeContext(context);
  return `mock-refresh:${roleKey}:${normalized.appId}:${
    normalized.tenantId ?? "-"
  }`;
}

function parseRefreshToken(token?: string | null) {
  if (!token?.startsWith("mock-refresh:")) return undefined;
  const [, roleKeyValue, appIdValue, tenantValue] = token.split(":");
  if (!ROLE_KEYS.has(roleKeyValue as MockRoleKey)) return undefined;
  const roleKey = roleKeyValue as MockRoleKey;
  const appId = APP_IDS.has(appIdValue) ? appIdValue : DEFAULT_CONTEXT.appId;
  return {
    roleKey,
    context: {
      appId,
      tenantId: tenantValue && tenantValue !== "-" ? tenantValue : null,
    } satisfies ActiveContext,
  };
}

function parseToken(token?: string | null) {
  if (!token || !isMockToken(token)) return undefined;
  const [, roleKeyValue, appIdValue, tenantValue] = token.split(":");
  if (!ROLE_KEYS.has(roleKeyValue as MockRoleKey)) return undefined;
  const roleKey = roleKeyValue as MockRoleKey;
  const appId = APP_IDS.has(appIdValue) ? appIdValue : DEFAULT_CONTEXT.appId;
  return {
    roleKey,
    context: {
      appId,
      tenantId: tenantValue && tenantValue !== "-" ? tenantValue : null,
    } satisfies ActiveContext,
  };
}

export function createMockSession(
  roleKey: MockRoleKey,
  context?: ActiveContext,
): AuthSession {
  const normalized = normalizeContext(context);
  return {
    accessToken: createToken(roleKey, normalized),
    refreshToken: createRefreshToken(roleKey, normalized),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    accessTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    refreshExpiresAt: new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000,
    ).toISOString(),
    user: userForRole(roleKey),
    roles: [roleProfile(roleKey)],
    activeContext: normalized,
  };
}

function currentSession(request: MockApiRequest) {
  const parsed = parseToken(request.token);
  if (!parsed) return undefined;
  return createMockSession(parsed.roleKey, parsed.context);
}

function currentContext(request: MockApiRequest): ActiveContext {
  if (request.context?.appId) return normalizeContext(request.context);
  return normalizeContext(parseToken(request.token)?.context);
}

function currentRole(request: MockApiRequest): MockRoleKey {
  return parseToken(request.token)?.roleKey ?? "platform_super_admin";
}

function menusForRole(roleKey: MockRoleKey): MenuItem[] {
  const keys =
    roleKey === "platform_super_admin"
      ? ALL_MENU_KEYS
      : roleKey === "platform_finance"
        ? FINANCE_MENU_KEYS
        : ALL_MENU_KEYS;
  return keys.map((menuKey, index) => ({
    id: `mock-menu-${menuKey}`,
    menuKey,
    title: menuKey,
    name: menuKey,
    path: null,
    componentKey: MENU_COMPONENTS[menuKey] ?? null,
    moduleId: moduleIdForMenuKey(menuKey),
    sortOrder: (index + 1) * 10,
    permissionKey: MENU_PERMISSIONS[menuKey] ?? null,
    children: [],
  }));
}

function contextsForRole(roleKey: MockRoleKey) {
  const role = roleProfile(roleKey);
  return [
    {
      app: { id: "app-aurora", name: "Aurora AI", appKey: "aurora-ai" },
      tenant: null,
      role,
      membership: { appId: "app-aurora", tenantId: null, roleId: role.id },
    },
    {
      app: { id: "app-aurora", name: "Aurora AI", appKey: "aurora-ai" },
      tenant: { id: "tenant-acme", name: "Acme 智造" },
      role,
      membership: {
        appId: "app-aurora",
        tenantId: "tenant-acme",
        roleId: role.id,
      },
    },
    {
      app: { id: "app-aurora", name: "Aurora AI", appKey: "aurora-ai" },
      tenant: { id: "tenant-byteflow", name: "ByteFlow 科技" },
      role,
      membership: {
        appId: "app-aurora",
        tenantId: "tenant-byteflow",
        roleId: role.id,
      },
    },
    {
      app: { id: "app-nova", name: "Nova Workspace", appKey: "nova-workspace" },
      tenant: null,
      role,
      membership: { appId: "app-nova", tenantId: null, roleId: role.id },
    },
    {
      app: { id: "app-nova", name: "Nova Workspace", appKey: "nova-workspace" },
      tenant: { id: "tenant-northstar", name: "Northstar Labs" },
      role,
      membership: {
        appId: "app-nova",
        tenantId: "tenant-northstar",
        roleId: role.id,
      },
    },
  ];
}

function filteredTenants(
  request: MockApiRequest,
  searchParams: URLSearchParams,
) {
  const context = currentContext(request);
  const appId = searchParams.get("appId") || context.appId;
  const deleted = searchParams.get("deleted") ?? "active";
  const status = searchParams.get("status");
  const search = (searchParams.get("search") ?? "").toLowerCase().trim();
  const expiring7d = searchParams.get("expiring7d") === "true";
  return tenantState.filter((tenant) => {
    if (appId && tenant.appId !== appId) return false;
    if (deleted === "active" && tenant.deletedAt) return false;
    if (deleted === "deleted" && !tenant.deletedAt) return false;
    if (status && tenant.status !== status) return false;
    if (
      expiring7d &&
      !["tenant-byteflow", "tenant-lumen"].includes(String(tenant.id))
    ) {
      return false;
    }
    if (!search) return true;
    return [
      tenant.id,
      tenant.name,
      tenant.contactName,
      tenant.email,
      tenant.industry,
    ].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(search),
    );
  });
}

function tenantCounts(request: MockApiRequest) {
  const context = currentContext(request);
  const rows = tenantState.filter(
    (tenant) => !context.appId || tenant.appId === context.appId,
  );
  return {
    all: rows.filter((tenant) => !tenant.deletedAt).length,
    active: rows.filter(
      (tenant) => !tenant.deletedAt && tenant.status === "active",
    ).length,
    suspended: rows.filter((tenant) => tenant.status === "suspended").length,
    archived: rows.filter((tenant) => tenant.status === "archived").length,
    expiring7d: 2,
  };
}

function tenantOverview(tenantId: string, request: MockApiRequest) {
  const context = currentContext(request);
  const tenant =
    tenantState.find(
      (item) => item.id === tenantId && item.appId === context.appId,
    ) ?? tenantState.find((item) => item.id === tenantId);
  if (!tenant) return fail(404, "TENANT_NOT_FOUND", "演示租户不存在");
  return ok({
    tenant,
    memberCount: tenantId === "tenant-acme" ? 18 : 7,
    totalMemberCount: tenantId === "tenant-acme" ? 21 : 9,
    activeSubscription: {
      id: `subscription-${tenantId}`,
      planId: tenantId === "tenant-acme" ? "plan-enterprise" : "plan-growth",
      planName: tenantId === "tenant-acme" ? "Enterprise" : "Growth",
      status: "active",
      startAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      endAt: new Date(Date.now() + 335 * 86_400_000).toISOString(),
      autoRenew: true,
    },
    quotaSummary: {
      totalBuckets: 6,
      totalLimit: 500_000,
      totalUsed: 184_240,
      utilizationPercent: 36.8,
      buckets: [],
    },
    recentOrdersCount: 3,
    recentAudits: [
      {
        id: "audit-demo-tenant-1",
        action: "tenant.update",
        resource: "tenant",
        resourceId: tenantId,
        createdAt: new Date(Date.now() - 90 * 60_000).toISOString(),
      },
    ],
  });
}

function filteredWallets(
  request: MockApiRequest,
  searchParams: URLSearchParams,
) {
  const context = currentContext(request);
  const search = (searchParams.get("search") ?? "").toLowerCase().trim();
  const lowBalance = searchParams.get("lowBalance");
  return walletState.filter((wallet) => {
    if (context.appId && wallet.appId !== context.appId) return false;
    if (lowBalance === "true" && wallet.isLowBalance !== true) return false;
    if (lowBalance === "false" && wallet.isLowBalance === true) return false;
    if (!search) return true;
    return [wallet.tenantId, wallet.tenantName].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(search),
    );
  });
}

function walletById(tenantId: string) {
  return walletState.find((wallet) => wallet.tenantId === tenantId);
}

function walletTransactionsForTenant(
  tenantId: string,
  searchParams: URLSearchParams,
) {
  const wallet = walletById(tenantId);
  const type = searchParams.get("type");
  const rows = walletTransactionState.filter(
    (item) =>
      (!wallet?.id || item.walletId === wallet.id) &&
      (!type || item.type === type),
  );
  const { page, pageSize } = queryPage(searchParams);
  return paginate(rows, page, pageSize);
}

function normalizedQueryValue(searchParams: URLSearchParams, key: string) {
  return (searchParams.get(key) ?? "").trim();
}

function filteredAiCalls(
  searchParams: URLSearchParams,
  context?: ActiveContext,
  roleKey?: MockRoleKey,
) {
  const requestedAppId = normalizedQueryValue(searchParams, "appId");
  const requestedTenantId = normalizedQueryValue(searchParams, "tenantId");
  const contextTenantId = context?.tenantId ?? null;
  if (
    roleKey !== "platform_super_admin" &&
    contextTenantId &&
    requestedTenantId &&
    requestedTenantId !== contextTenantId
  ) {
    return [];
  }
  const appId =
    roleKey === "platform_super_admin" && requestedAppId
      ? requestedAppId
      : context?.appId;
  const tenantId =
    roleKey === "platform_super_admin"
      ? requestedTenantId || contextTenantId
      : contextTenantId || requestedTenantId;
  const exactKeys = [
    "status",
    "providerKey",
    "modelKey",
    "routeKey",
    "promptKey",
    "sourceType",
    "sourceId",
  ] as const;
  const from = normalizedQueryValue(searchParams, "from");
  const to = normalizedQueryValue(searchParams, "to");
  return mockAiCalls.filter((item) => {
    if (appId && item.appId && item.appId !== appId) return false;
    if (tenantId && item.tenantId !== tenantId) return false;
    for (const key of exactKeys) {
      const expected = normalizedQueryValue(searchParams, key);
      if (expected && String(item[key] ?? "") !== expected) return false;
    }
    if (from || to) {
      const createdAt = new Date(String(item.createdAt ?? "")).getTime();
      if (!Number.isFinite(createdAt)) return false;
      if (from) {
        const fromTime = new Date(from).getTime();
        if (Number.isFinite(fromTime) && createdAt < fromTime) return false;
      }
      if (to) {
        const toDate = new Date(to);
        if (!Number.isNaN(toDate.getTime())) {
          if (!to.includes("T")) toDate.setUTCDate(toDate.getUTCDate() + 1);
          if (createdAt >= toDate.getTime()) return false;
        }
      }
    }
    return true;
  });
}

function aiMonitorSummaryFor(rows: Array<Record<string, unknown>>) {
  let success = 0;
  let rejected = 0;
  let timeoutCount = 0;
  let errorCount = 0;
  let fallbackCount = 0;
  let totalTokens = 0;
  let totalCostAmount = 0;
  let latencySum = 0;
  let latencyCount = 0;
  let matchedCount = 0;
  let failedWithCostOrUsageCount = 0;
  let succeededMissingLedgerCount = 0;
  let totalDiscrepancyCost = 0;
  const latencies: number[] = [];
  const anomalies: Array<Record<string, unknown>> = [];
  const recentFailures: Array<Record<string, unknown>> = [];

  for (const row of rows) {
    const status = String(row.status ?? "unknown");
    const errorMessage = String(row.errorMessage ?? "");
    const cost = Number(row.costAmount ?? row.cost ?? 0) || 0;
    const tokens = Number(row.totalTokens ?? 0) || 0;
    const latency = Number(row.latencyMs ?? row.durationMs ?? NaN);
    const ledgers = Array.isArray(row.usageLedger)
      ? (row.usageLedger as Array<Record<string, unknown>>)
      : [];
    const ledgerQuantity = ledgers.reduce(
      (sum, ledger) => sum + (Number(ledger.quantity) || 0),
      0,
    );
    const ledgerCost = ledgers.reduce(
      (sum, ledger) => sum + (Number(ledger.costAmount) || 0),
      0,
    );
    const ledgerCharge = ledgers.reduce(
      (sum, ledger) => sum + (Number(ledger.chargeAmount) || 0),
      0,
    );
    const isSuccess = status === "succeeded";
    const isRejected = status === "rejected";
    const isTimeout =
      !isSuccess &&
      (status === "timeout" ||
        /timeout|timed out|etimedout|504/i.test(errorMessage));
    const isFallback =
      status === "fallback" || /fallback/i.test(errorMessage);

    if (isSuccess) {
      success += 1;
    } else {
      if (isRejected) rejected += 1;
      else if (isTimeout) timeoutCount += 1;
      else errorCount += 1;
      if (recentFailures.length < 10) {
        recentFailures.push({
          id: row.id,
          tenantId: row.tenantId ?? null,
          sourceType: row.sourceType ?? null,
          sourceId: row.sourceId ?? null,
          providerKey: row.providerKey ?? null,
          modelKey: row.modelKey ?? null,
          routeKey: row.routeKey ?? null,
          promptKey: row.promptKey ?? null,
          status,
          latencyMs: Number.isFinite(latency) ? latency : null,
          totalTokens: row.totalTokens ?? null,
          costAmount: cost,
          errorMessage: errorMessage || null,
          createdAt: row.createdAt ?? null,
        });
      }
    }
    if (isFallback) fallbackCount += 1;
    totalTokens += tokens;
    totalCostAmount += cost;
    if (Number.isFinite(latency)) {
      latencySum += latency;
      latencyCount += 1;
      latencies.push(latency);
    }

    if (isSuccess) {
      if (ledgers.length > 0) {
        matchedCount += 1;
      } else {
        succeededMissingLedgerCount += 1;
        anomalies.push({
          aiCallLogId: row.id,
          usageLedgerId: null,
          issueType: "succeeded_missing_ledger",
          callStatus: status,
          providerKey: row.providerKey ?? null,
          modelKey: row.modelKey ?? null,
          routeKey: row.routeKey ?? null,
          callCostAmount: cost,
          ledgerQuantity: 0,
          ledgerChargeAmount: 0,
          createdAt: row.createdAt ?? null,
          message: "Succeeded AI call has no matching usage_ledger record",
        });
      }
    } else if (
      cost > 0 ||
      ledgerQuantity > 0 ||
      ledgerCost > 0 ||
      ledgerCharge > 0
    ) {
      failedWithCostOrUsageCount += 1;
      totalDiscrepancyCost += Math.max(cost, ledgerCharge, ledgerCost);
      anomalies.push({
        aiCallLogId: row.id,
        usageLedgerId: ledgers[0]?.id ?? null,
        issueType: "failed_call_charged",
        callStatus: status,
        providerKey: row.providerKey ?? null,
        modelKey: row.modelKey ?? null,
        routeKey: row.routeKey ?? null,
        callCostAmount: cost,
        ledgerQuantity,
        ledgerChargeAmount: ledgerCharge,
        createdAt: row.createdAt ?? null,
        message: "Non-succeeded AI call still recorded cost or usage",
      });
    }
  }

  latencies.sort((left, right) => left - right);
  const p95DurationMs = latencies.length
    ? latencies[
        Math.min(
          latencies.length - 1,
          Math.ceil(latencies.length * 0.95) - 1,
        )
      ]
    : null;
  const total = rows.length;
  const failed = total - success;
  const successRate =
    total > 0 ? Math.round((success / total) * 10000) / 100 : 0;
  const totalCost =
    Math.round(totalCostAmount * 1_000_000) / 1_000_000;
  const reconciliationAnomalies =
    failedWithCostOrUsageCount + succeededMissingLedgerCount;

  return {
    successRate,
    failures: failed,
    p95DurationMs,
    cost: totalCost,
    reconciliationAnomalies,
    metrics: {
      total,
      success,
      failed,
      rejected,
      timeoutCount,
      errorCount,
      fallbackCount,
      successRate,
      avgLatencyMs:
        latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
      p95DurationMs,
      totalTokens,
      totalCostAmount: totalCost,
    },
    reconciliation: {
      matchedCount,
      failedWithCostOrUsageCount,
      succeededMissingLedgerCount,
      statusMismatchCount: reconciliationAnomalies,
      totalDiscrepancyCost:
        Math.round(totalDiscrepancyCost * 1_000_000) / 1_000_000,
      anomalies: anomalies.slice(0, 20),
    },
    recentFailures,
  };
}

const MOCK_PROMPT_CONTEXT_BOOLEAN_KEYS = [
  "privateKnowledge",
  "publicKnowledge",
  "structuredAssets",
  "runtimeParameters",
] as const;
const MOCK_PROMPT_CONTEXT_STRATEGIES = ["balanced", "precision", "compact"];

function updateMockPromptMetadata(
  prompt: Record<string, unknown>,
  body: Record<string, unknown>,
): MockApiResponse | null {
  if (body.category !== undefined && typeof body.category !== "string") {
    return fail(400, "INVALID_PROMPT_METADATA", "category 必须为字符串");
  }
  for (const [field, label] of [
    ["tags", "tags"],
    ["applicableScenarioKeys", "applicableScenarioKeys"],
  ] as const) {
    const value = body[field];
    if (
      value !== undefined &&
      (!Array.isArray(value) ||
        value.some((item) => typeof item !== "string"))
    ) {
      return fail(
        400,
        "INVALID_PROMPT_METADATA",
        `${label} 必须为字符串数组`,
      );
    }
  }

  let contextPolicyUpdate: Record<string, unknown> | undefined;
  if (body.contextPolicy !== undefined) {
    if (
      !body.contextPolicy ||
      typeof body.contextPolicy !== "object" ||
      Array.isArray(body.contextPolicy)
    ) {
      return fail(
        400,
        "INVALID_PROMPT_METADATA",
        "contextPolicy 必须为 JSON 对象",
      );
    }
    contextPolicyUpdate = body.contextPolicy as Record<string, unknown>;
    const allowedKeys = new Set<string>([
      ...MOCK_PROMPT_CONTEXT_BOOLEAN_KEYS,
      "maxContextTokens",
      "strategy",
    ]);
    for (const key of Object.keys(contextPolicyUpdate)) {
      if (!allowedKeys.has(key)) {
        return fail(
          400,
          "INVALID_PROMPT_METADATA",
          `不支持的 contextPolicy 字段：${key}`,
        );
      }
    }
    for (const key of MOCK_PROMPT_CONTEXT_BOOLEAN_KEYS) {
      const value = contextPolicyUpdate[key];
      if (value !== undefined && typeof value !== "boolean") {
        return fail(
          400,
          "INVALID_PROMPT_METADATA",
          `contextPolicy.${key} 必须为布尔值`,
        );
      }
    }
    const maxContextTokens = contextPolicyUpdate.maxContextTokens;
    if (
      maxContextTokens !== undefined &&
      maxContextTokens !== null &&
      (typeof maxContextTokens !== "number" ||
        !Number.isInteger(maxContextTokens) ||
        maxContextTokens < 256 ||
        maxContextTokens > 128000)
    ) {
      return fail(
        400,
        "INVALID_PROMPT_METADATA",
        "maxContextTokens 必须为 256 到 128000 的整数",
      );
    }
    const strategy = contextPolicyUpdate.strategy;
    if (
      strategy !== undefined &&
      strategy !== null &&
      (typeof strategy !== "string" ||
        !MOCK_PROMPT_CONTEXT_STRATEGIES.includes(strategy))
    ) {
      return fail(
        400,
        "INVALID_PROMPT_METADATA",
        "strategy 不在允许范围内",
      );
    }
  }

  if (typeof body.category === "string") {
    const normalized = body.category
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-");
    prompt.category = normalized || "general";
  }
  if (Array.isArray(body.tags)) {
    prompt.tags = Array.from(
      new Set(
        body.tags
          .map((item) => String(item).normalize("NFKC").trim().toLowerCase())
          .filter(Boolean),
      ),
    );
  }
  if (Array.isArray(body.applicableScenarioKeys)) {
    prompt.applicableScenarioKeys = Array.from(
      new Set(
        body.applicableScenarioKeys
          .map((item) => String(item).trim())
          .filter(Boolean),
      ),
    );
  }
  if (contextPolicyUpdate) {
    const current =
      prompt.contextPolicy &&
      typeof prompt.contextPolicy === "object" &&
      !Array.isArray(prompt.contextPolicy)
        ? (prompt.contextPolicy as Record<string, unknown>)
        : {};
    const next: Record<string, unknown> = {
      privateKnowledge: current.privateKnowledge === true,
      publicKnowledge: current.publicKnowledge === true,
      structuredAssets: current.structuredAssets === true,
      runtimeParameters: current.runtimeParameters === true,
    };
    if (current.maxContextTokens !== undefined) {
      next.maxContextTokens = current.maxContextTokens;
    }
    if (current.strategy !== undefined) {
      next.strategy = current.strategy;
    }
    for (const key of MOCK_PROMPT_CONTEXT_BOOLEAN_KEYS) {
      if (typeof contextPolicyUpdate[key] === "boolean") {
        next[key] = contextPolicyUpdate[key];
      }
    }
    if ("maxContextTokens" in contextPolicyUpdate) {
      if (contextPolicyUpdate.maxContextTokens === null) {
        delete next.maxContextTokens;
      } else if (typeof contextPolicyUpdate.maxContextTokens === "number") {
        next.maxContextTokens = contextPolicyUpdate.maxContextTokens;
      }
    }
    if ("strategy" in contextPolicyUpdate) {
      if (contextPolicyUpdate.strategy === null) {
        delete next.strategy;
      } else if (typeof contextPolicyUpdate.strategy === "string") {
        next.strategy = contextPolicyUpdate.strategy;
      }
    }
    prompt.contextPolicy = next;
  }
  prompt.updatedAt = new Date().toISOString();
  return null;
}

function promptVersionsFor(promptId: string) {
  const configured = mockPromptVersions
    .filter((version) => version.promptId === promptId)
    .sort((left, right) => Number(right.version ?? 0) - Number(left.version ?? 0));
  if (configured.length) return configured;
  const prompt = promptState.find((item) => item.id === promptId);
  return prompt
    ? [
        {
          id: `${prompt.id}-version-${prompt.currentVersion}`,
          version: prompt.currentVersion,
          content: prompt.content,
          variables: prompt.variables,
          status: prompt.status,
          createdAt: prompt.updatedAt,
        },
      ]
    : [];
}

function filteredWorkflows(searchParams: URLSearchParams) {
  const search = (searchParams.get("search") ?? "").toLowerCase().trim();
  const status = searchParams.get("status");
  return workflowState.filter((item) => {
    if (status && item.status !== status) return false;
    if (!search) return true;
    return [item.name, item.workflowKey, item.description].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(search),
    );
  });
}

function workflowDetail(id: string) {
  const workflow = workflowState.find((item) => item.id === id);
  if (!workflow) return undefined;
  const ownVersions = workflowVersionState.filter(
    (version) => version.workflowId === id,
  );
  const versions: Array<Record<string, unknown>> = (
    ownVersions.length ? ownVersions : workflowVersionState
  ).map((version) => ({
    ...cloneJson(version),
    workflowId: id,
  }));
  const draft =
    versions.find(
      (version) =>
        version.status === "draft" &&
        Number(version.version) === Number(workflow.draftVersion),
    ) ??
    versions.find((version) => version.status === "draft") ??
    versions[0];
  return {
    workflow,
    draft,
    versions,
    testRuns: workflowRunState.filter(
      (run) => !run.workflowId || run.workflowId === id,
    ),
  };
}

function workflowValidationForGraph(graph: WorkflowGraph) {
  const base = createMockWorkflowValidation();
  const enabledNodes = graph.nodes.filter(
    (node) => node.enabled !== false,
  );
  return {
    ...base,
    summary: {
      ...base.summary,
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      enabledNodeCount: enabledNodes.length,
      inputCount: enabledNodes.filter((node) => node.type === "input")
        .length,
      outputCount: enabledNodes.filter((node) => node.type === "output")
        .length,
      reachableNodeCount: enabledNodes.length,
      unreachableNodeIds: [],
      cycleNodeIds: [],
    },
    topologicalOrder: graph.nodes.map((node) => node.id),
  };
}

function mockNodeTestUpstream(
  graph: WorkflowGraph,
  nodeId: string,
  mockContext: Record<string, unknown> | undefined,
) {
  const incoming = graph.edges.filter((edge) => edge.target === nodeId);
  if (!incoming.length) {
    return { upstream: [], missing: [] as string[] };
  }
  const outputs = new Map<string, unknown>();
  const candidates = mockContext
    ? [
        mockContext.upstream,
        mockContext.outputs,
        mockContext.nodeOutputs,
      ]
    : [];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          continue;
        }
        const record = item as Record<string, unknown>;
        const source = [
          record.source,
          record.nodeId,
          record.nodeKey,
          record.id,
        ].find(
          (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
        );
        if (!source) continue;
        outputs.set(
          source.trim(),
          Object.prototype.hasOwnProperty.call(record, "output")
            ? record.output
            : record,
        );
      }
    } else if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate)
    ) {
      for (const [source, output] of Object.entries(candidate)) {
        outputs.set(source, output);
      }
    }
  }
  if (mockContext) {
    for (const [key, value] of Object.entries(mockContext)) {
      if (
        key === "upstream" ||
        key === "outputs" ||
        key === "nodeOutputs"
      ) {
        continue;
      }
      if (!outputs.has(key)) outputs.set(key, value);
    }
  }
  const sources = [...new Set(incoming.map((edge) => edge.source))];
  const missing = sources.filter((source) => !outputs.has(source));
  return {
    upstream: incoming.map((edge) => ({
      source: edge.source,
      branch: edge.condition ?? edge.label ?? null,
      output: outputs.get(edge.source),
    })),
    missing,
  };
}

function mockEvaluateCondition(expression: string, input: unknown) {
  if (!expression || expression === "always") return true;
  const serialized = JSON.stringify(input) ?? "";
  if (expression.startsWith("contains:")) {
    return serialized.includes(expression.slice("contains:".length));
  }
  if (expression.startsWith("equals:")) {
    return serialized === expression.slice("equals:".length);
  }
  if (expression.startsWith("truthy:")) {
    const path = expression.slice("truthy:".length).split(".");
    const value = path.reduce<unknown>((current, segment) => {
      if (Array.isArray(current)) return current[Number(segment)];
      if (
        current &&
        typeof current === "object" &&
        Object.prototype.hasOwnProperty.call(current, segment)
      ) {
        return (current as Record<string, unknown>)[segment];
      }
      return undefined;
    }, input);
    return Boolean(value);
  }
  return false;
}

function mockWorkflowRunNodes(count: number) {
  return mockWorkflowGraph.nodes.slice(0, count).map((node, index) => ({
    nodeId: node.id,
    type: node.type,
    title: node.title,
    status: "succeeded",
    output:
      node.type === "output"
        ? { answer: "演示模式返回的确定性工作流结果。" }
        : node.type === "input"
          ? { query: "演示问题" }
          : { preview: `${node.title} 已完成` },
    latencyMs: 120 + index * 80,
  }));
}

function advanceMockWorkflowRun(run: MockWorkflowRunRecord) {
  if (run.status === "queued") {
    run.status = "running";
    run.progress = 35;
    run.startedAt = new Date().toISOString();
    run.heartbeatAt = run.startedAt;
    run.nodeResults = mockWorkflowRunNodes(2);
    return;
  }
  if (run.status !== "running") return;
  if (run.cancelRequestedAt) {
    run.status = "cancelled";
    run.completedAt = new Date().toISOString();
    run.errorCode = "WORKFLOW_CANCELLED";
    return;
  }
  run.status = "succeeded";
  run.ok = true;
  run.progress = 100;
  run.completedAt = new Date().toISOString();
  run.heartbeatAt = run.completedAt;
  run.latencyMs = 1_160;
  run.nodeResults = mockWorkflowRunNodes(mockWorkflowGraph.nodes.length);
  run.finalOutput = {
    answer: "演示模式返回的确定性工作流结果。",
    citations: ["退款政策-2026.pdf"],
  };
  run.providerCalls = [
    {
      nodeId: "prompt-answer",
      routeKey: "support-chat",
      promptKey: "support.answer",
      providerKey: "openai",
      modelKey: "gpt-4.1-mini",
      attempt: 1,
      status: "succeeded",
      requestTokens: 240,
      responseTokens: 64,
      totalTokens: 304,
      costAmount: 0.00048,
      latencyMs: 840,
    },
  ];
  run.totalCostAmount = 0.00048;
}

function filteredWorkflowRuns(
  workflowId: string,
  searchParams: URLSearchParams,
) {
  const status = searchParams.get("status");
  const mode = searchParams.get("mode");
  return workflowRunState.filter(
    (run) =>
      run.workflowId === workflowId &&
      (!status || run.status === status) &&
      (!mode || run.mode === mode),
  );
}

function backupRunById(id: string) {
  return backupRunState.find((run) => run.id === id);
}

function backupDrillsFor(
  runId: string | undefined,
  searchParams: URLSearchParams,
) {
  const status = searchParams.get("status");
  const rows = backupDrillState.filter(
    (drill) =>
      (!runId || drill.backupRunId === runId) &&
      (!status || drill.status === status),
  );
  const { page, pageSize } = queryPage(searchParams);
  return paginate(rows, page, pageSize);
}

function financeSummary(searchParams: URLSearchParams) {
  const now = new Date();
  const from =
    searchParams.get("from") ??
    new Date(now.getTime() - 29 * 86_400_000).toISOString();
  const to = searchParams.get("to") ?? now.toISOString();
  const dailyTrend = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now.getTime() - (6 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      orderCount: 18 + index * 3,
      byCurrency: [
        {
          currency: "CNY",
          revenueAmount: 12_800 + index * 1_640,
          refundAmount: index === 4 ? 399 : 0,
          orderCount: 18 + index * 3,
        },
      ],
    };
  });
  return {
    from,
    to,
    currency: "CNY",
    kpis: {
      paidRevenue: 128_460,
      pendingAmount: 1_980,
      refundAmount: 399,
      activeSubscriptions: 42,
      expiring7d: 3,
      aiCost: 18.7426,
      grossProfit: 128_441.2574,
      grossMarginPercent: 99.99,
    },
    dailyTrend,
    alerts: [
      {
        id: "finance-alert-demo-1",
        severity: "warning",
        title: "3 个订阅将在 7 天内到期",
        description: "建议运营在到期前完成续费确认。",
        href: "/billing/subscriptions",
      },
      {
        id: "finance-alert-demo-2",
        severity: "info",
        title: "Stripe 沙箱渠道配置完整",
        description: "最近一次渠道自检在 30 分钟前完成。",
        href: "/finance/payments",
      },
    ],
  };
}

function providerCostSummary() {
  const now = new Date();
  const metric = {
    totalCost: 18.7426,
    failedSunkCost: 0.00061,
    callCount: 12_840,
    failedCount: 4,
    totalTokens: 8_942_400,
    averageCallCost: 0.00146,
  };
  return {
    scope: { appId: "app-aurora", tenantId: null },
    period: {
      from: new Date(now.getTime() - 29 * 86_400_000).toISOString(),
      to: now.toISOString(),
    },
    currency: "USD",
    metrics: metric,
    dailyTrend: Array.from({ length: 7 }, (_, index) => ({
      ...metric,
      date: new Date(now.getTime() - (6 - index) * 86_400_000)
        .toISOString()
        .slice(0, 10),
      totalCost: Number((2.1 + index * 0.18).toFixed(4)),
      callCount: 1_600 + index * 90,
    })),
    byProvider: [
      {
        ...metric,
        key: "openai",
        label: "OpenAI",
        providerKey: "openai",
        totalCost: 12.48,
        callCount: 8_240,
      },
      {
        ...metric,
        key: "deepseek",
        label: "DeepSeek",
        providerKey: "deepseek",
        totalCost: 4.2,
        callCount: 3_260,
      },
      {
        ...metric,
        key: "minimax",
        label: "MiniMax",
        providerKey: "minimax",
        totalCost: 2.0626,
        callCount: 1_340,
      },
    ],
    byModel: [
      {
        ...metric,
        key: "gpt-4.1-mini",
        label: "GPT-4.1 mini",
        providerKey: "openai",
        modelKey: "gpt-4.1-mini",
        totalCost: 9.82,
        callCount: 6_420,
      },
    ],
    byModality: [
      {
        ...metric,
        key: "text",
        label: "文本",
        modality: "text",
      },
    ],
  };
}

function providerCostDetails(searchParams: URLSearchParams) {
  const { page, pageSize } = queryPage(searchParams);
  const rows = mockAiCalls.map((call) => ({
    id: call.id,
    createdAt: call.createdAt ?? null,
    status: call.status ?? "succeeded",
    providerKey: call.providerKey ?? null,
    modelKey: call.modelKey ?? null,
    modality: "text",
    routeKey: call.routeKey ?? null,
    promptKey: call.promptKey ?? null,
    totalTokens: Number(call.totalTokens ?? 0),
    costAmount: Number(call.costAmount ?? call.cost ?? 0),
    latencyMs: Number(call.latencyMs ?? call.durationMs ?? 0),
  }));
  return paginate(rows, page, pageSize);
}

function providerCostRules(searchParams: URLSearchParams) {
  const { page, pageSize } = queryPage(searchParams);
  const now = new Date();
  return paginate(
    [
      {
        id: "cost-rule-openai-gpt41-mini",
        providerKey: "openai",
        modelKey: "gpt-4.1-mini",
        modality: "text",
        currency: "USD",
        inputTokenPricePerMillion: 0.4,
        outputTokenPricePerMillion: 1.6,
        unitPrice: null,
        effectiveFrom: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
        effectiveTo: null,
        version: 2,
        status: "active",
        notes: "演示版本化成本规则。",
        reviewNotes: "已由平台财务审核。",
        createdBy: "platform-finance",
        reviewedBy: "platform-super-admin",
        reviewedAt: new Date(now.getTime() - 29 * 86_400_000).toISOString(),
        createdAt: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
        updatedAt: new Date(now.getTime() - 29 * 86_400_000).toISOString(),
      },
      {
        id: "cost-rule-deepseek-chat",
        providerKey: "deepseek",
        modelKey: "deepseek-chat",
        modality: "text",
        currency: "USD",
        inputTokenPricePerMillion: 0.14,
        outputTokenPricePerMillion: 0.28,
        unitPrice: null,
        effectiveFrom: new Date(now.getTime() - 20 * 86_400_000).toISOString(),
        effectiveTo: null,
        version: 1,
        status: "active",
        notes: "标准文本模型成本。",
        reviewNotes: null,
        createdBy: "platform-finance",
        reviewedBy: "platform-super-admin",
        reviewedAt: new Date(now.getTime() - 19 * 86_400_000).toISOString(),
        createdAt: new Date(now.getTime() - 20 * 86_400_000).toISOString(),
        updatedAt: new Date(now.getTime() - 19 * 86_400_000).toISOString(),
      },
    ],
    page,
    pageSize,
  );
}

function knowledgeFilePage(searchParams: URLSearchParams) {
  const { page, pageSize } = queryPage(searchParams);
  const files = [
    {
      id: "knowledge-file-refund",
      appId: "app-aurora",
      tenantId: null,
      knowledgeBaseId: "kb-support",
      fileId: "file-refund",
      parseStatus: "succeeded",
      createdAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
      updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      file: {
        id: "file-refund",
        appId: "app-aurora",
        tenantId: null,
        bucket: "openmole-media",
        objectKey: "knowledge/refund-policy.pdf",
        fileName: "退款政策-2026.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1_842_000,
        hash: "demo-hash-refund",
        status: "active",
        metadata: { pages: 18 },
        createdAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
        updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
    },
    {
      id: "knowledge-file-sop",
      appId: "app-aurora",
      tenantId: null,
      knowledgeBaseId: "kb-support",
      fileId: "file-sop",
      parseStatus: "succeeded",
      createdAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
      updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      file: {
        id: "file-sop",
        appId: "app-aurora",
        tenantId: null,
        bucket: "openmole-media",
        objectKey: "knowledge/support-sop.md",
        fileName: "客服 SOP.md",
        mimeType: "text/markdown",
        sizeBytes: 128_400,
        hash: "demo-hash-sop",
        status: "active",
        metadata: { chunks: 86 },
        createdAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
        updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      },
    },
    ...uploadedKnowledgeFileState,
  ]
    .filter((file) => !hiddenKnowledgeFileIds.has(String(file.id)))
    .map((file) => ({
      ...file,
      ...(knowledgeFileOverrides.get(String(file.id)) ?? {}),
    }))
    .filter((file) => {
      const knowledgeBaseId = searchParams.get("knowledgeBaseId");
      const parseStatus = searchParams.get("parseStatus");
      const search = (searchParams.get("q") ?? "").toLowerCase().trim();
      if (knowledgeBaseId && file.knowledgeBaseId !== knowledgeBaseId) {
        return false;
      }
      if (parseStatus && file.parseStatus !== parseStatus) return false;
      if (
        search &&
        !String(file.file?.fileName ?? "")
          .toLowerCase()
          .includes(search)
      ) {
        return false;
      }
      return true;
    });
  return paginate(files, page, pageSize);
}

function knowledgeFileDetail(id: string) {
  const item = knowledgeFilePage(
    new URLSearchParams("page=1&pageSize=20"),
  ).items.find((file) => file.id === id);
  if (!item) return undefined;
  return {
    knowledgeFile: item,
    file: item.file,
    chunks: [
      {
        id: `${id}-chunk-0`,
        appId: "app-aurora",
        tenantId: null,
        knowledgeBaseId: item.knowledgeBaseId,
        knowledgeFileId: item.id,
        chunkIndex: 0,
        content:
          "企业版客户可在合同生效后 14 天内申请退款，已消耗点数与已交付服务费用将按合同约定扣除。",
        metadata: { page: 1, section: "退款政策" },
        createdAt: item.createdAt,
      },
      {
        id: `${id}-chunk-1`,
        appId: "app-aurora",
        tenantId: null,
        knowledgeBaseId: item.knowledgeBaseId,
        knowledgeFileId: item.id,
        chunkIndex: 1,
        content:
          "退款申请需由租户所有者提交工单，平台财务将在 3 个工作日内完成审核。",
        metadata: { page: 1, section: "申请流程" },
        createdAt: item.createdAt,
      },
    ],
    chunksTruncated: false,
  };
}

function objectStorageResponse() {
  return {
    items: mockStorageConfigurations.map((item, index) => ({
      id: item.id,
      purpose: item.purpose,
      provider: item.provider,
      displayName: index === 0 ? "媒体对象存储" : "备份对象存储",
      endpoint: item.endpoint,
      region: item.region,
      bucket: item.bucket,
      prefix: item.prefix,
      useSsl: true,
      pathStyle: item.forcePathStyle,
      accessKeyRef: "OBJECT_STORAGE_ACCESS_KEY",
      secretKeyRef: "OBJECT_STORAGE_SECRET_KEY",
      accessKeyConfigured: item.accessKeyConfigured,
      secretKeyConfigured: item.secretKeyConfigured,
      allowPrivateNetwork: true,
      enabled: item.enabled,
      lastCheckedAt: item.lastCheckedAt,
      lastCheckStatus: item.lastCheckStatus,
      lastCheckMessage: item.lastCheckMessage,
      lastCheckLatencyMs: 42,
      createdBy: "platform-super-admin",
      updatedBy: "platform-super-admin",
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    })),
    allowedPrivateHosts: ["minio"],
  };
}

function authPolicyResponse() {
  return {
    emailPasswordEnabled: mockAuthPolicy.emailPasswordEnabled,
    registrationEnabled: mockAuthPolicy.registrationEnabled,
    passwordMinLength: mockAuthPolicy.passwordMinLength,
    loginLockoutThreshold: mockAuthPolicy.loginMaxAttempts,
    loginLockoutMinutes: mockAuthPolicy.loginLockMinutes,
    sessionHours: 12,
    mfaPolicy: mockAuthPolicy.mfaPolicy,
    oauthProviders: mockAuthPolicy.oauthProviders,
  };
}

function sessionListResponse(searchParams: URLSearchParams) {
  const { page, pageSize } = queryPage(searchParams);
  const rows = sessionState.map((session) => ({
    id: session.id,
    userId: session.userId,
    appId: session.appId,
    tenantId: session.tenantId,
    authVersion: 1,
    ip: session.ipAddress,
    userAgent: session.userAgent,
    expiresAt: session.expiresAt,
    lastSeenAt: session.lastSeenAt,
    revokedAt: null,
    revokedReason: null,
    createdAt: session.createdAt,
    status: session.status,
    isCurrent: session.id === "session-demo-1",
    user: {
      id: session.userId,
      email: session.email,
      displayName: session.displayName,
      authVersion: 1,
      status: "active",
    },
  }));
  return {
    ...paginate(rows, page, pageSize),
    counts: {
      active: rows.filter((session) => session.status === "active").length,
      stale: 0,
      revoked: 0,
      expired: 0,
    },
    currentSessionId: "session-demo-1",
  };
}

function developerRowsForContext(
  rows: Array<Record<string, unknown>>,
  context: ActiveContext,
) {
  return rows.filter(
    (row) =>
      (!context.appId || row.appId === context.appId) &&
      (!context.tenantId || row.tenantId === context.tenantId),
  );
}

function nextDeveloperId(prefix: string) {
  developerSequence += 1;
  return `${prefix}-${Date.now()}-${developerSequence}`;
}

function isMockWebhookUrlSafe(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      return false;
    }
    const host = url.hostname.toLowerCase();
    return !(
      host === "localhost" ||
      host === "::1" ||
      host.endsWith(".localhost") ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}

function catalogEvents(value: unknown) {
  if (!Array.isArray(value) || !value.length) return undefined;
  const allowed = new Set(
    mockDeveloperCatalog.events.map((event) => event.eventType),
  );
  const events = value.filter(
    (event): event is string => typeof event === "string" && allowed.has(event),
  );
  return events.length === value.length ? events : undefined;
}

function presentDeveloperWebhook(webhook: Record<string, unknown>) {
  const previousSecretExpiresAt =
    typeof webhook.previousSecretExpiresAt === "string"
      ? webhook.previousSecretExpiresAt
      : null;
  return {
    ...webhook,
    previousSecretConfigured: Boolean(
      webhook.previousSecretConfigured &&
      previousSecretExpiresAt &&
      Date.parse(previousSecretExpiresAt) > Date.now(),
    ),
  };
}

export function resolveMockRequest(
  path: string,
  request: MockApiRequest = {},
): MockApiResponse {
  const url = new URL(path, "http://mock.openmole.local");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const searchParams = url.searchParams;
  const method = (request.method ?? "GET").toUpperCase();
  const body = readJsonBody(request.body);
  const formData =
    typeof FormData !== "undefined" && request.body instanceof FormData
      ? request.body
      : undefined;
  const session = currentSession(request);
  const context = currentContext(request);

  if (method === "GET" && pathname === "/auth/config") {
    return ok({
      emailPasswordEnabled: true,
      registrationEnabled: false,
      passwordMinLength: 1,
      mfaPolicy: "disabled",
      oauthProviders: [],
    });
  }

  if (method === "POST" && pathname === "/auth/login") {
    return ok(
      createMockSession(
        roleFromEmail(body.identifier ?? body.email),
        DEFAULT_CONTEXT,
      ),
      201,
    );
  }

  if (method === "POST" && pathname === "/auth/refresh") {
    const parsed = parseRefreshToken(
      typeof body.refreshToken === "string" ? body.refreshToken : undefined,
    );
    if (!parsed) {
      return fail(401, "INVALID_REFRESH_TOKEN", "Mock 续期凭据无效");
    }
    return ok(createMockSession(parsed.roleKey, parsed.context), 200);
  }

  if (method === "POST" && pathname === "/auth/refresh/logout") {
    return ok({ ok: true }, 200);
  }

  if (method === "POST" && pathname === "/auth/register") {
    return ok(
      {
        ok: true,
        verificationRequired: true,
      },
      202,
    );
  }

  if (method === "GET" && pathname === "/auth/me") {
    if (!session) return fail(401, "UNAUTHORIZED", "Mock 会话无效，请重新登录");
    const identity: CurrentUser = {
      sub: session.user.id,
      email: session.user.email,
      displayName: session.user.displayName ?? undefined,
      activeContext: session.activeContext,
      roles: session.roles,
    };
    return ok(identity);
  }

  if (method === "GET" && pathname === "/auth/contexts") {
    if (!session) return fail(401, "UNAUTHORIZED", "Mock 会话无效，请重新登录");
    return ok(contextsForRole(currentRole(request)));
  }

  if (method === "GET" && pathname === "/auth/menus") {
    if (!session) return fail(401, "UNAUTHORIZED", "Mock 会话无效，请重新登录");
    return ok(menusForRole(currentRole(request)));
  }

  if (method === "GET" && pathname === "/auth/permissions") {
    if (!session) return fail(401, "UNAUTHORIZED", "Mock 会话无效，请重新登录");
    const roleKey = currentRole(request);
    if (roleKey === "platform_super_admin") {
      return ok({ isSuperAdmin: true, permissions: [] });
    }
    return ok({
      isSuperAdmin: false,
      permissions:
        roleKey === "platform_finance"
          ? MOCK_FINANCE_PERMISSIONS
          : MOCK_OPERATOR_PERMISSIONS,
    });
  }

  if (method === "POST" && pathname === "/auth/switch-context") {
    if (!session) return fail(401, "UNAUTHORIZED", "Mock 会话无效，请重新登录");
    const nextContext = normalizeContext({
      appId: typeof body.appId === "string" ? body.appId : context.appId,
      tenantId: typeof body.tenantId === "string" ? body.tenantId : null,
    });
    return ok(createMockSession(currentRole(request), nextContext));
  }

  if (method === "POST" && pathname === "/auth/logout") {
    return ok({ ok: true });
  }

  if (method === "GET" && pathname === "/public/v1/site-settings") {
    return ok(siteSettingsState);
  }

  if (method === "GET" && pathname === "/public/v1/site-status") {
    return ok({
      brandName: siteSettingsState.brandName,
      maintenanceEnabled: siteSettingsState.maintenanceEnabled,
      maintenanceMessage: siteSettingsState.maintenanceMessage,
      registrationEnabled:
        siteSettingsState.registrationEnabled &&
        Boolean(siteSettingsState.registrationAppId),
      registrationAppConfigured: Boolean(siteSettingsState.registrationAppId),
    });
  }

  if (method === "GET" && pathname === "/admin/v1/system/site-settings") {
    return ok(siteSettingsState);
  }

  if (method === "PATCH" && pathname === "/admin/v1/system/site-settings") {
    siteSettingsState = {
      ...siteSettingsState,
      ...(body as Partial<SiteSettings>),
      updatedAt: new Date().toISOString(),
    };
    return ok(siteSettingsState);
  }

  if (method === "GET" && pathname === "/health") {
    return ok({ ...mockHealth, timestamp: new Date().toISOString() });
  }

  if (method === "GET" && pathname === "/admin/v1/dashboard/summary") {
    return ok(createMockDashboardSummary());
  }

  if (method === "GET" && pathname === "/admin/v1/dashboard/insights") {
    const summary = createMockDashboardSummary();
    return ok({
      todos: summary.todos,
      trends7d: summary.trends7d,
      trends30d: summary.trends30d,
      recentExceptions: summary.recentExceptions,
    });
  }

  if (method === "GET" && pathname === "/admin/v1/notifications/unread-count") {
    return ok({
      count: notificationState.filter((item) => item.read === false).length,
    });
  }

  if (method === "GET" && pathname === "/admin/v1/notifications") {
    const unread = searchParams.get("unread") === "true";
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = notificationState.filter((item) => {
      if (unread && item.read !== false) return false;
      if (!search) return true;
      return [item.title, item.content].some((value) =>
        String(value).toLowerCase().includes(search),
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        all: notificationState.length,
        unread: notificationState.filter((item) => item.read === false).length,
        pinned: notificationState.filter((item) => item.pinned === true).length,
      },
    });
  }

  if (
    method === "POST" &&
    /^\/admin\/v1\/notifications\/[^/]+\/read$/.test(pathname)
  ) {
    const id = pathname.split("/")[4];
    const item = notificationState.find((entry) => entry.id === id);
    if (item) {
      item.read = true;
      item.readAt = new Date().toISOString();
    }
    return ok({ ok: true, announcementId: id });
  }

  if (method === "POST" && pathname === "/admin/v1/notifications/read-all") {
    let marked = 0;
    for (const item of notificationState) {
      if (item.read === false) {
        item.read = true;
        item.readAt = new Date().toISOString();
        marked += 1;
      }
    }
    return ok({ ok: true, marked });
  }

  if (method === "GET" && pathname === "/admin/v1/announcements") {
    const status = searchParams.get("status");
    const rows = mockAnnouncements.filter(
      (item) => !status || item.status === status,
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        all: mockAnnouncements.length,
        draft: mockAnnouncements.filter((item) => item.status === "draft")
          .length,
        published: mockAnnouncements.filter(
          (item) => item.status === "published",
        ).length,
        archived: mockAnnouncements.filter((item) => item.status === "archived")
          .length,
      },
    });
  }

  if (
    method === "GET" &&
    /^\/admin\/v1\/announcements\/[^/]+$/.test(pathname)
  ) {
    const id = pathname.split("/").at(-1);
    const item = mockAnnouncements.find((entry) => entry.id === id);
    return item
      ? ok(item)
      : fail(404, "ANNOUNCEMENT_NOT_FOUND", "演示公告不存在");
  }

  if (method === "GET" && pathname === "/admin/v1/notification-templates") {
    const status = searchParams.get("status");
    const scope = searchParams.get("scope");
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = notificationTemplateState.filter((item) => {
      if (status && item.status !== status) return false;
      if (scope && item.scope !== scope) return false;
      if (!search) return true;
      return [item.name, item.templateKey, item.subject].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        all: notificationTemplateState.length,
        active: notificationTemplateState.filter(
          (item) => item.status === "active",
        ).length,
        inactive: notificationTemplateState.filter(
          (item) => item.status === "inactive",
        ).length,
        archived: notificationTemplateState.filter(
          (item) => item.status === "archived",
        ).length,
      },
    });
  }

  if (
    method === "GET" &&
    /^\/admin\/v1\/notification-templates\/[^/]+$/.test(pathname)
  ) {
    const id = decodeURIComponent(pathname.split("/").at(-1) ?? "");
    const item = notificationTemplateState.find((entry) => entry.id === id);
    return item
      ? ok(item)
      : fail(404, "NOTIFICATION_TEMPLATE_NOT_FOUND", "演示邮件模板不存在");
  }

  if (method === "POST" && pathname === "/admin/v1/notification-templates") {
    notificationTemplateSequence += 1;
    const scope = String(body.scope ?? (context.tenantId ? "tenant" : "app"));
    const appId = scope === "platform" ? null : context.appId;
    const tenantId = scope === "tenant" ? context.tenantId : null;
    const item = {
      id: `notification-template-mock-${notificationTemplateSequence}`,
      scopeKey:
        scope === "platform"
          ? "platform"
          : scope === "tenant"
            ? `tenant:${appId}:${tenantId}`
            : `app:${appId}`,
      appId,
      tenantId,
      templateKey: String(body.templateKey ?? ""),
      name: String(body.name ?? ""),
      description: body.description ? String(body.description) : null,
      channel: "email",
      subject: String(body.subject ?? ""),
      body: String(body.body ?? ""),
      variables: null,
      status: String(body.status ?? "active"),
      scope,
      createdBy: session?.user.id ?? "mock-user",
      updatedBy: session?.user.id ?? "mock-user",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      canManage: true,
    };
    notificationTemplateState.unshift(item);
    return ok(item, 201);
  }

  const notificationTemplateMatch = pathname.match(
    /^\/admin\/v1\/notification-templates\/([^/]+)$/,
  );
  if (method === "PATCH" && notificationTemplateMatch) {
    const id = decodeURIComponent(notificationTemplateMatch[1]);
    const item = notificationTemplateState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "NOTIFICATION_TEMPLATE_NOT_FOUND", "演示邮件模板不存在");
    Object.assign(item, body, {
      channel: "email",
      updatedBy: session?.user.id ?? "mock-user",
      updatedAt: new Date().toISOString(),
      canManage: true,
    });
    return ok(item);
  }

  const notificationTemplateArchiveMatch = pathname.match(
    /^\/admin\/v1\/notification-templates\/([^/]+)\/archive$/,
  );
  if (method === "POST" && notificationTemplateArchiveMatch) {
    const id = decodeURIComponent(notificationTemplateArchiveMatch[1]);
    const item = notificationTemplateState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "NOTIFICATION_TEMPLATE_NOT_FOUND", "演示邮件模板不存在");
    item.status = "archived";
    item.updatedAt = new Date().toISOString();
    return ok(item);
  }

  const notificationTemplatePreviewMatch = pathname.match(
    /^\/admin\/v1\/notification-templates\/([^/]+)\/preview$/,
  );
  if (method === "POST" && notificationTemplatePreviewMatch) {
    const id = decodeURIComponent(notificationTemplatePreviewMatch[1]);
    const item = notificationTemplateState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "NOTIFICATION_TEMPLATE_NOT_FOUND", "演示邮件模板不存在");
    const variables: Record<string, unknown> = {
      title: "示例公告标题",
      content: "这是一条通知内容预览。",
      level: "info",
      userName: "示例用户",
      userEmail: "user@example.com",
      appName: "示例应用",
      tenantName: "示例租户",
      ...(body.variables && typeof body.variables === "object"
        ? (body.variables as Record<string, unknown>)
        : {}),
    };
    const render = (value: unknown) =>
      String(value ?? "").replace(
        /\{\{\s*([a-zA-Z][a-zA-Z0-9_.]*)\s*\}\}/g,
        (_, key: string) =>
          String((variables as Record<string, unknown>)[key] ?? ""),
      );
    const text = render(item.body);
    return ok({
      subject: render(item.subject),
      text,
      html: `<div>${text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replace(/\n/g, "<br />")}</div>`,
    });
  }

  if (method === "GET" && pathname === "/admin/v1/notification-deliveries") {
    const status = searchParams.get("status");
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = notificationDeliveryState.filter((item) => {
      if (status && item.status !== status) return false;
      if (!search) return true;
      return [item.recipient, item.subject].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        all: notificationDeliveryState.length,
        pending: notificationDeliveryState.filter(
          (item) => item.status === "pending",
        ).length,
        processing: notificationDeliveryState.filter(
          (item) => item.status === "processing",
        ).length,
        succeeded: notificationDeliveryState.filter(
          (item) => item.status === "succeeded",
        ).length,
        failed: notificationDeliveryState.filter(
          (item) => item.status === "failed",
        ).length,
        cancelled: notificationDeliveryState.filter(
          (item) => item.status === "cancelled",
        ).length,
      },
    });
  }

  const notificationDeliveryRetryMatch = pathname.match(
    /^\/admin\/v1\/notification-deliveries\/([^/]+)\/retry$/,
  );
  if (method === "POST" && notificationDeliveryRetryMatch) {
    const id = decodeURIComponent(notificationDeliveryRetryMatch[1]);
    const item = notificationDeliveryState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "NOTIFICATION_DELIVERY_NOT_FOUND", "演示投递记录不存在");
    item.status = "pending";
    item.availableAt = new Date().toISOString();
    item.lastError = null;
    item.updatedAt = new Date().toISOString();
    item.dispatch = { queued: 1, failed: 0 };
    return ok(item);
  }

  if (
    method === "GET" &&
    /^\/admin\/v1\/notification-deliveries\/[^/]+$/.test(pathname)
  ) {
    const id = decodeURIComponent(pathname.split("/").at(-1) ?? "");
    const item = notificationDeliveryState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "NOTIFICATION_DELIVERY_NOT_FOUND", "演示投递记录不存在");
    return ok({
      ...item,
      attempts: [
        {
          id: `${id}-attempt-1`,
          outboxId: id,
          attemptNumber: 1,
          status: item.status === "succeeded" ? "succeeded" : "failed",
          providerMessageId: item.providerMessageId ?? null,
          errorMessage: item.lastError ?? null,
          startedAt: item.createdAt,
          finishedAt: item.updatedAt,
        },
      ],
    });
  }

  if (method === "GET" && pathname === "/admin/v1/tenants/summary") {
    return ok(tenantCounts(request));
  }

  const tenantOverviewMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/overview$/,
  );
  if (method === "GET" && tenantOverviewMatch) {
    return tenantOverview(decodeURIComponent(tenantOverviewMatch[1]), request);
  }

  const tenantMembersMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/members$/,
  );
  if (method === "GET" && tenantMembersMatch) {
    return ok(mockAppMembers);
  }

  const tenantRolesMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/roles$/,
  );
  if (method === "GET" && tenantRolesMatch) {
    return ok(mockRoles);
  }

  const tenantWalletMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/wallet$/,
  );
  if (method === "GET" && tenantWalletMatch) {
    const wallet = walletById(decodeURIComponent(tenantWalletMatch[1]));
    return wallet
      ? ok(wallet)
      : fail(404, "WALLET_NOT_FOUND", "演示租户钱包不存在");
  }

  const walletTransactionsMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/wallet\/transactions$/,
  );
  if (method === "GET" && walletTransactionsMatch) {
    return ok(
      walletTransactionsForTenant(
        decodeURIComponent(walletTransactionsMatch[1]),
        searchParams,
      ),
    );
  }

  const walletAdjustmentMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/wallet\/adjustments$/,
  );
  if (method === "POST" && walletAdjustmentMatch) {
    const tenantId = decodeURIComponent(walletAdjustmentMatch[1]);
    const wallet = walletById(tenantId);
    const points = Number(body.points);
    if (!wallet || !Number.isInteger(points) || points === 0) {
      return fail(400, "INVALID_ADJUSTMENT", "调账点数必须为非零整数");
    }
    const before = Number(wallet.balance ?? 0);
    const after = before + points;
    wallet.balance = after;
    wallet.availableBalance = after - Number(wallet.reservedBalance ?? 0);
    wallet.isLowBalance =
      Number(wallet.availableBalance) < Number(wallet.lowBalanceThreshold ?? 0);
    wallet.updatedAt = new Date().toISOString();
    const transaction = {
      id: `wallet-tx-mock-${walletTransactionState.length + 1}`,
      walletId: wallet.id,
      type: "adjustment",
      points,
      balanceBefore: before,
      balanceAfter: after,
      note: typeof body.note === "string" ? body.note : "演示人工调账",
      referenceType: "manual",
      referenceId: "mock-adjustment",
      createdBy: userForRole(currentRole(request)).displayName,
      createdAt: new Date().toISOString(),
    };
    walletTransactionState.unshift(transaction);
    return ok({ wallet, transaction, idempotent: false });
  }

  const tenantLifecycleMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/(suspend|restore|archive)$/,
  );
  if (method === "POST" && tenantLifecycleMatch) {
    const tenantId = decodeURIComponent(tenantLifecycleMatch[1]);
    const action = tenantLifecycleMatch[2];
    const tenant = tenantState.find((item) => item.id === tenantId);
    if (!tenant) return fail(404, "TENANT_NOT_FOUND", "演示租户不存在");
    tenant.lifecycleStatus =
      action === "suspend"
        ? "suspended"
        : action === "restore"
          ? "active"
          : "archived";
    tenant.status =
      action === "suspend"
        ? "suspended"
        : action === "restore"
          ? "active"
          : "archived";
    tenant.deletedAt =
      action === "archive" ? new Date().toISOString() : undefined;
    return ok(tenant);
  }

  if (method === "GET" && pathname === "/admin/v1/tenants") {
    const rows = sortMockRows(
      filteredTenants(request, searchParams),
      searchParams,
      ["createdAt", "updatedAt", "name", "status", "expiredAt"],
    );
    const { page, pageSize } = queryPage(searchParams);
    if (searchParams.has("page") || searchParams.has("pageSize")) {
      return ok({
        ...paginate(rows, page, pageSize),
        counts: tenantCounts(request),
      });
    }
    return ok(rows);
  }

  if (method === "GET" && pathname === "/admin/v1/apps") {
    const search = (searchParams.get("q") ?? "").toLowerCase().trim();
    const rows = sortMockRows(
      mockApps.filter(
        (app) =>
          !search ||
          [app.name, app.appKey, app.domain].some((value) =>
            String(value ?? "")
              .toLowerCase()
              .includes(search),
          ),
      ),
      searchParams,
      [
        "createdAt",
        "updatedAt",
        "name",
        "status",
        "appKey",
        "appType",
        "domain",
      ],
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const appMembersMatch = pathname.match(
    /^\/admin\/v1\/apps\/([^/]+)\/members$/,
  );
  if (method === "GET" && appMembersMatch) {
    const appId = decodeURIComponent(appMembersMatch[1]);
    const rows = mockAppMembers.filter((member) => member.appId === appId);
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const appMemberRolesMatch = pathname.match(
    /^\/admin\/v1\/apps\/([^/]+)\/member-roles$/,
  );
  if (method === "GET" && appMemberRolesMatch) {
    return ok(
      mockRoles.map((role) => ({
        id: role.id,
        name: role.name,
        roleKey: role.roleKey,
        status: role.status,
      })),
    );
  }

  const appModulesMatch = pathname.match(
    /^\/admin\/v1\/apps\/([^/]+)\/modules$/,
  );
  if (method === "GET" && appModulesMatch) {
    return ok({
      profile: "full",
      appId: decodeURIComponent(appModulesMatch[1]),
      tenantId: null,
      items: [
        {
          id: "module-core",
          name: "核心管理",
          version: "0.1.0",
          description: "租户、身份与权限基础模块。",
          category: "core",
          profileEnabled: true,
          appOverride: null,
          tenantOverride: null,
          appEnabled: true,
          tenantEnabled: true,
          effectiveEnabled: true,
        },
        {
          id: "module-ai",
          name: "AI 中心",
          version: "0.1.0",
          description: "Prompt、RAG、工作流与调用监控。",
          category: "ai",
          profileEnabled: true,
          appOverride: true,
          tenantOverride: null,
          appEnabled: true,
          tenantEnabled: true,
          effectiveEnabled: true,
        },
        {
          id: "module-billing",
          name: "计费与钱包",
          version: "0.1.0",
          description: "套餐、钱包、订单与支付渠道。",
          category: "business",
          profileEnabled: true,
          appOverride: null,
          tenantOverride: null,
          appEnabled: true,
          tenantEnabled: true,
          effectiveEnabled: true,
        },
      ],
    });
  }

  const tenantModulesMatch = pathname.match(
    /^\/admin\/v1\/apps\/([^/]+)\/tenants\/([^/]+)\/modules$/,
  );
  if (method === "GET" && tenantModulesMatch) {
    return ok({
      profile: "full",
      appId: decodeURIComponent(tenantModulesMatch[1]),
      tenantId: decodeURIComponent(tenantModulesMatch[2]),
      items: [],
    });
  }

  if (method === "GET" && pathname === "/admin/v1/platform/members") {
    const status = searchParams.get("status");
    const rows = mockPlatformMembers.filter(
      (member) => !status || member.status === status,
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        active: mockPlatformMembers.filter((item) => item.status === "active")
          .length,
        disabled: mockPlatformMembers.filter(
          (item) => item.status === "disabled",
        ).length,
      },
    });
  }

  if (method === "GET" && pathname === "/admin/v1/platform/member-roles") {
    return ok(
      mockPlatformMembers
        .map((member) => member.role)
        .filter((role) => Boolean(role)),
    );
  }

  if (method === "GET" && pathname === "/admin/v1/users") {
    const deleted = searchParams.get("deleted") ?? "active";
    const status = searchParams.get("status");
    const search = (searchParams.get("q") ?? "").toLowerCase().trim();
    const rows = sortMockRows(
      mockUsers.filter((user) => {
        if (deleted === "active" && user.deletedAt) return false;
        if (deleted === "deleted" && !user.deletedAt) return false;
        if (status && user.status !== status) return false;
        if (!search) return true;
        return [user.email, user.displayName, user.phone].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(search),
        );
      }),
      searchParams,
      [
        "createdAt",
        "updatedAt",
        "email",
        "displayName",
        "status",
        "lastLoginAt",
      ],
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      counts: {
        active: mockUsers.filter((user) => !user.deletedAt).length,
        deleted: mockUsers.filter((user) => Boolean(user.deletedAt)).length,
      },
    });
  }

  if (method === "GET" && pathname === "/admin/v1/permission/roles") {
    const rows = sortMockRows(mockRoles, searchParams, [
      "createdAt",
      "updatedAt",
      "name",
      "status",
      "roleKey",
    ]);
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/permission/permissions") {
    const rows = sortMockRows(mockPermissions, searchParams, [
      "createdAt",
      "name",
      "status",
      "permissionKey",
      "module",
    ]);
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (
    method === "GET" &&
    /^\/admin\/v1\/permission\/roles\/[^/]+\/permissions$/.test(pathname)
  ) {
    return ok(["tenant.read", "tenant.update", "billing.order.read"]);
  }

  if (method === "GET" && pathname === "/admin/v1/wallets") {
    const rows = filteredWallets(request, searchParams);
    const { page, pageSize } = queryPage(searchParams);
    return ok({
      ...paginate(rows, page, pageSize),
      summary: {
        totalBalance: rows.reduce(
          (total, wallet) => total + Number(wallet.availableBalance ?? 0),
          0,
        ),
        lowBalanceCount: rows.filter((wallet) => wallet.isLowBalance).length,
      },
    });
  }

  if (method === "GET" && pathname === "/admin/v1/pricing/features") {
    const planId = searchParams.get("planId");
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = pricingFeatureState.filter((item) => {
      if (planId && item.planId !== planId) return false;
      if (!search) return true;
      return [item.featureKey, item.featureName, item.module].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "PATCH" && pathname === "/admin/v1/pricing/features/batch") {
    const items = Array.isArray(body.items) ? body.items : [];
    let updated = 0;
    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const input = rawItem as Record<string, unknown>;
      const feature = pricingFeatureState.find((item) => item.id === input.id);
      if (!feature) continue;
      Object.assign(feature, input);
      updated += 1;
    }
    return ok({
      items: pricingFeatureState.filter((item) =>
        items.some(
          (rawItem) =>
            rawItem &&
            typeof rawItem === "object" &&
            (rawItem as Record<string, unknown>).id === item.id,
        ),
      ),
      updated,
    });
  }

  const pricingFeatureMatch = pathname.match(
    /^\/admin\/v1\/pricing\/features\/([^/]+)$/,
  );
  if (method === "PATCH" && pricingFeatureMatch) {
    const id = decodeURIComponent(pricingFeatureMatch[1]);
    const feature = pricingFeatureState.find((item) => item.id === id);
    if (!feature)
      return fail(404, "PRICING_FEATURE_NOT_FOUND", "演示功能项不存在");
    Object.assign(feature, body);
    return ok(feature);
  }

  if (method === "GET" && pathname === "/admin/v1/recharge-packages") {
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const enabled = searchParams.get("enabled");
    const rows = rechargePackageState.filter((item) => {
      if (enabled === "true" && item.enabled !== true) return false;
      if (enabled === "false" && item.enabled !== false) return false;
      return (
        !search ||
        String(item.name ?? "")
          .toLowerCase()
          .includes(search)
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "POST" && pathname === "/admin/v1/recharge-packages") {
    const basePoints = Number(body.basePoints ?? 0);
    const giftRate = Number(body.giftRate ?? 0);
    const giftPoints = Math.floor((basePoints * giftRate) / 100);
    const item = {
      ...body,
      id: `recharge-mock-${rechargePackageState.length + 1}`,
      giftPoints,
      totalPoints: basePoints + giftPoints,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    rechargePackageState.push(item);
    return ok(item, 201);
  }

  const rechargePackageMatch = pathname.match(
    /^\/admin\/v1\/recharge-packages\/([^/]+)$/,
  );
  if (method === "PATCH" && rechargePackageMatch) {
    const id = decodeURIComponent(rechargePackageMatch[1]);
    const item = rechargePackageState.find((entry) => entry.id === id);
    if (!item)
      return fail(404, "RECHARGE_PACKAGE_NOT_FOUND", "演示充值包不存在");
    Object.assign(item, body, {
      giftPoints: Math.floor(
        (Number(body.basePoints ?? item.basePoints ?? 0) *
          Number(body.giftRate ?? item.giftRate ?? 0)) /
          100,
      ),
      updatedAt: new Date().toISOString(),
    });
    item.totalPoints =
      Number(item.basePoints ?? 0) + Number(item.giftPoints ?? 0);
    return ok(item);
  }

  if (method === "GET" && pathname === "/admin/v1/plans") {
    const appId = searchParams.get("appId") || context.appId;
    const rows = planState.filter((plan) => !appId || plan.appId === appId);
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const planFeaturesMatch = pathname.match(
    /^\/admin\/v1\/plans\/([^/]+)\/features$/,
  );
  if (method === "GET" && planFeaturesMatch) {
    return ok(
      pricingFeatureState.filter(
        (item) => item.planId === decodeURIComponent(planFeaturesMatch[1]),
      ),
    );
  }

  const planMatch = pathname.match(/^\/admin\/v1\/plans\/([^/]+)$/);
  if (method === "PATCH" && planMatch) {
    const id = decodeURIComponent(planMatch[1]);
    const plan = planState.find((item) => item.id === id);
    if (!plan) return fail(404, "PLAN_NOT_FOUND", "演示套餐不存在");
    Object.assign(plan, body);
    return ok(plan);
  }

  if (method === "GET" && pathname === "/admin/v1/features") {
    const rows = [
      {
        id: "feature-ai-chat",
        featureKey: "ai.chat",
        name: "AI 对话",
        module: "ai-center",
        isMetered: true,
        status: "active",
        createdAt: new Date(Date.now() - 90 * 86_400_000).toISOString(),
      },
      {
        id: "feature-rag",
        featureKey: "knowledge.rag_query",
        name: "RAG 检索",
        module: "knowledge",
        isMetered: true,
        status: "active",
        createdAt: new Date(Date.now() - 90 * 86_400_000).toISOString(),
      },
    ];
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/billing/summary") {
    return ok(financeSummary(searchParams));
  }

  if (method === "GET" && pathname === "/admin/v1/orders") {
    const status = searchParams.get("status");
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = sortMockRows(
      mockOrders.filter((order) => {
        if (status && order.status !== status) return false;
        if (!search) return true;
        return [order.orderNo, order.tenantName, order.planName].some((value) =>
          String(value ?? "")
            .toLowerCase()
            .includes(search),
        );
      }),
      searchParams,
      [
        "createdAt",
        "updatedAt",
        "orderNo",
        "amount",
        "status",
        "paidAt",
        "currency",
      ],
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const orderMatch = pathname.match(/^\/admin\/v1\/orders\/([^/]+)$/);
  if (method === "GET" && orderMatch) {
    const id = decodeURIComponent(orderMatch[1]);
    const order = mockOrders.find((item) => item.id === id);
    if (!order) return fail(404, "ORDER_NOT_FOUND", "演示订单不存在");
    return ok({
      order,
      transactions: [
        {
          id: `transaction-${id}`,
          provider: "stripe",
          providerTradeNo: "mock-trade-20261214",
          amount: order.amount,
          status: order.status,
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
        },
      ],
      timeline: [
        {
          id: `timeline-${id}-created`,
          title: "订单创建",
          status: "pending",
          occurredAt: order.createdAt,
        },
        {
          id: `timeline-${id}-paid`,
          title: "支付完成",
          status: "paid",
          occurredAt: order.paidAt,
        },
      ].filter((item) => Boolean(item.occurredAt)),
    });
  }

  if (method === "GET" && pathname === "/admin/v1/subscriptions") {
    const status = searchParams.get("status");
    const rows = subscriptionState.filter(
      (subscription) => !status || subscription.status === status,
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const subscriptionAutoRenewMatch = pathname.match(
    /^\/admin\/v1\/subscriptions\/([^/]+)\/auto-renew$/,
  );
  if (method === "PATCH" && subscriptionAutoRenewMatch) {
    const id = decodeURIComponent(subscriptionAutoRenewMatch[1]);
    const subscription = subscriptionState.find((item) => item.id === id);
    if (!subscription) {
      return fail(404, "SUBSCRIPTION_NOT_FOUND", "演示订阅不存在");
    }
    subscription.autoRenew = body.enabled === true;
    subscription.updatedAt = new Date().toISOString();
    return ok(subscription);
  }

  const subscriptionRenewMatch = pathname.match(
    /^\/admin\/v1\/subscriptions\/([^/]+)\/renew$/,
  );
  if (method === "POST" && subscriptionRenewMatch) {
    const id = decodeURIComponent(subscriptionRenewMatch[1]);
    const subscription = subscriptionState.find((item) => item.id === id);
    if (!subscription) {
      return fail(404, "SUBSCRIPTION_NOT_FOUND", "演示订阅不存在");
    }
    const months = numberValue(body.months, 1);
    const previousEndAt = String(subscription.endAt);
    const nextEnd = new Date(previousEndAt);
    nextEnd.setMonth(nextEnd.getMonth() + months);
    subscription.endAt = nextEnd.toISOString();
    subscription.updatedAt = new Date().toISOString();
    return ok({
      idempotent: false,
      subscription,
      renewal: {
        id: `renewal-${id}-${Date.now()}`,
        months,
        previousEndAt,
        newEndAt: subscription.endAt,
        quotasCreated: months * 4,
      },
      quotasCreated: months * 4,
    });
  }

  if (method === "GET" && pathname === "/admin/v1/payment-channels") {
    const provider = searchParams.get("provider");
    const enabled = searchParams.get("enabled");
    const rows = paymentChannelState.filter((channel) => {
      if (provider && channel.provider !== provider) return false;
      if (enabled === "true" && channel.enabled !== true) return false;
      if (enabled === "false" && channel.enabled !== false) return false;
      return true;
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const paymentChannelMatch = pathname.match(
    /^\/admin\/v1\/payment-channels\/([^/]+)$/,
  );
  if (method === "GET" && paymentChannelMatch) {
    const channel = paymentChannelState.find(
      (item) => item.id === decodeURIComponent(paymentChannelMatch[1]),
    );
    return channel
      ? ok(channel)
      : fail(404, "PAYMENT_CHANNEL_NOT_FOUND", "演示支付渠道不存在");
  }

  const paymentCheckMatch = pathname.match(
    /^\/admin\/v1\/payment-channels\/([^/]+)\/check$/,
  );
  if (method === "POST" && paymentCheckMatch) {
    const channel = paymentChannelState.find(
      (item) => item.id === decodeURIComponent(paymentCheckMatch[1]),
    );
    if (!channel) {
      return fail(404, "PAYMENT_CHANNEL_NOT_FOUND", "演示支付渠道不存在");
    }
    channel.lastCheckedAt = new Date().toISOString();
    channel.lastCheckStatus = "complete";
    channel.lastCheckMessage = "Mock 自检通过，配置字段完整。";
    return ok(channel);
  }

  if (
    method === "GET" &&
    pathname === "/admin/v1/finance/provider-costs/summary"
  ) {
    return ok(providerCostSummary());
  }

  if (
    method === "GET" &&
    pathname === "/admin/v1/finance/provider-costs/details"
  ) {
    return ok(providerCostDetails(searchParams));
  }

  if (
    method === "GET" &&
    pathname === "/admin/v1/finance/provider-cost-rules"
  ) {
    return ok(providerCostRules(searchParams));
  }

  if (
    method === "GET" &&
    pathname === "/admin/v1/finance/provider-cost-rules/catalog"
  ) {
    return ok({
      providers: mockAiProviders.map((provider) => ({
        id: provider.id,
        providerKey: provider.providerKey,
        name: provider.name,
        status: provider.status,
      })),
      models: mockAiModels.map((model) => ({
        id: model.id,
        providerId: model.providerId,
        modelKey: model.modelKey,
        name: model.name,
        modality: model.modality,
        status: model.status,
      })),
    });
  }

  if (method === "GET" && pathname === "/admin/v1/ai/providers") {
    return ok(mockAiProviders);
  }

  if (method === "GET" && pathname === "/admin/v1/ai/models") {
    return ok(mockAiModels);
  }

  if (method === "GET" && pathname === "/admin/v1/ai/routes") {
    return ok(mockAiRoutes);
  }

  if (method === "GET" && pathname === "/admin/v1/ai/monitor/summary") {
    const rows = filteredAiCalls(
      searchParams,
      currentContext(request),
      currentRole(request),
    );
    return ok(aiMonitorSummaryFor(rows));
  }

  if (method === "GET" && pathname === "/admin/v1/ai/ops/queue-health") {
    return ok({
      status: "ok",
      timestamp: new Date().toISOString(),
      queue: {
        name: "workflow-runs",
        counts: { waiting: 2, active: 1, delayed: 0, failed: 0, paused: 0 },
        waiting: 2,
        active: 1,
        delayed: 0,
        failed: 0,
        paused: 0,
        oldestWaitingAgeMs: 18_000,
        error: null,
      },
      runs: {
        stale: 0,
        oldestQueuedAgeMs: 18_000,
        heartbeatTimeoutMs: 300_000,
      },
      workers: {
        count: 1,
        liveCount: 1,
        staleCount: 0,
        lastHeartbeatAt: new Date().toISOString(),
        staleAfterMs: 45_000,
        heartbeats: [
          {
            workerId: "mock-worker",
            hostname: "mock-api",
            pid: 1,
            heartbeatAt: new Date().toISOString(),
            stale: false,
          },
        ],
      },
      thresholds: {
        waitingWarningAgeMs: 60_000,
        waitingCriticalAgeMs: 300_000,
      },
    });
  }

  const aiCallOperationsMatch = pathname.match(
    /^\/admin\/v1\/ai\/ops\/calls\/([^/]+)$/,
  );
  if (method === "GET" && aiCallOperationsMatch) {
    const callId = decodeURIComponent(aiCallOperationsMatch[1]);
    const call = mockAiCalls.find((item) => item.id === callId);
    if (!call) {
      return fail(404, "AI_CALL_NOT_FOUND", "演示 AI 调用不存在");
    }
    const items = aiCallOperationState.get(callId) ?? [];
    const latestReview = items.find((item) => item.reviewStatus);
    return ok({
      items,
      disposition: {
        status: latestReview?.reviewStatus ?? "open",
        reviewedBy: latestReview?.createdBy ?? null,
        reviewedAt: latestReview?.completedAt ?? null,
      },
      retryable:
        call.status !== "succeeded" &&
        call.sourceType === "workflow_test_run" &&
        Boolean(call.sourceId),
    });
  }

  const aiCallOperationMatch = pathname.match(
    /^\/admin\/v1\/ai\/ops\/calls\/([^/]+)\/(retry|refund|write-off|review|note)$/,
  );
  if (method === "POST" && aiCallOperationMatch) {
    const callId = decodeURIComponent(aiCallOperationMatch[1]);
    const action = aiCallOperationMatch[2];
    const call = mockAiCalls.find((item) => item.id === callId);
    if (!call) {
      return fail(404, "AI_CALL_NOT_FOUND", "演示 AI 调用不存在");
    }
    const type = action === "write-off" ? "write_off" : action;
    const reviewStatus =
      action === "retry"
        ? "investigating"
        : action === "refund" || action === "write-off"
          ? "resolved"
          : action === "review"
            ? String(body.status ?? "investigating")
            : null;
    const operation = {
      id: `ai-call-operation-${++aiCallOperationSequence}`,
      type,
      status: "succeeded",
      reviewStatus,
      points: action === "refund" ? Number(body.points ?? 0) : null,
      note: String(body.note ?? ""),
      workflowRunId:
        action === "retry" ? `workflow-run-retry-${Date.now()}` : null,
      walletTransactionId:
        action === "refund" ? `wallet-refund-${Date.now()}` : null,
      usageLedgerId: action === "refund" ? `usage-refund-${Date.now()}` : null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      createdBy: "mock-operator",
    };
    aiCallOperationState.set(callId, [
      operation,
      ...(aiCallOperationState.get(callId) ?? []),
    ]);
    return ok(operation, 201);
  }

  if (method === "GET" && pathname === "/admin/v1/ai/calls") {
    const rows = filteredAiCalls(
      searchParams,
      currentContext(request),
      currentRole(request),
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const aiCallMatch = pathname.match(/^\/admin\/v1\/ai\/calls\/([^/]+)$/);
  if (method === "GET" && aiCallMatch) {
    const call = mockAiCalls.find(
      (item) => item.id === decodeURIComponent(aiCallMatch[1]),
    );
    return call
      ? ok(call)
      : fail(404, "AI_CALL_NOT_FOUND", "演示 AI 调用不存在");
  }

  if (method === "GET" && pathname === "/admin/v1/prompts") {
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const status = normalizedQueryValue(searchParams, "status");
    const category = normalizedQueryValue(searchParams, "category")
      .toLowerCase()
      .replace(/\s+/g, "-");
    const tag = normalizedQueryValue(searchParams, "tag").toLowerCase();
    const scenarioKey = normalizedQueryValue(searchParams, "scenarioKey");
    const rows = promptState.filter(
      (prompt) =>
        (!status || prompt.status === status) &&
        (!category || prompt.category === category) &&
        (!tag ||
          (Array.isArray(prompt.tags) &&
            prompt.tags.some((value) => String(value).toLowerCase() === tag))) &&
        (!scenarioKey ||
          (Array.isArray(prompt.applicableScenarioKeys) &&
            prompt.applicableScenarioKeys.includes(scenarioKey))) &&
        (!search ||
          [prompt.name, prompt.promptKey, prompt.description].some((value) =>
            String(value ?? "")
              .toLowerCase()
              .includes(search),
          )),
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const promptVersionsMatch = pathname.match(
    /^\/admin\/v1\/prompts\/([^/]+)\/versions$/,
  );
  if (method === "GET" && promptVersionsMatch) {
    const promptId = decodeURIComponent(promptVersionsMatch[1]);
    const prompt = promptState.find(
      (item) => item.id === promptId,
    );
    return ok(prompt ? promptVersionsFor(promptId) : []);
  }

  const promptMetadataMatch = pathname.match(
    /^\/admin\/v1\/prompts\/([^/]+)(?:\/metadata)?$/,
  );
  if (method === "PATCH" && promptMetadataMatch) {
    const promptId = decodeURIComponent(promptMetadataMatch[1]);
    const prompt = promptState.find((item) => item.id === promptId);
    if (!prompt) {
      return fail(404, "PROMPT_NOT_FOUND", "演示 Prompt 不存在");
    }
    const errorResponse = updateMockPromptMetadata(prompt, body);
    return errorResponse ?? ok(prompt);
  }

  const promptMatch = pathname.match(/^\/admin\/v1\/prompts\/([^/]+)$/);
  if (method === "GET" && promptMatch) {
    const promptId = decodeURIComponent(promptMatch[1]);
    const prompt = promptState.find(
      (item) => item.id === promptId,
    );
    return prompt
      ? ok({
          prompt,
          versions: promptVersionsFor(promptId),
        })
      : fail(404, "PROMPT_NOT_FOUND", "演示 Prompt 不存在");
  }

  const promptTestMatch = pathname.match(
    /^\/admin\/v1\/ai\/prompts\/([^/]+)\/test-run$/,
  );
  if (method === "POST" && promptTestMatch) {
    const promptId = decodeURIComponent(promptTestMatch[1]);
    const prompt = promptState.find((item) => item.id === promptId);
    const content =
      typeof body.content === "string" && body.content.trim()
        ? body.content
        : String(prompt?.content ?? "");
    const variables =
      body.variables &&
      typeof body.variables === "object" &&
      !Array.isArray(body.variables)
        ? (body.variables as Record<string, unknown>)
        : {};
    const resolveVariable = (key: string) =>
      key.split(".").reduce<unknown>((current, segment) => {
        if (
          current &&
          typeof current === "object" &&
          !Array.isArray(current)
        ) {
          return (current as Record<string, unknown>)[segment];
        }
        return undefined;
      }, variables);
    const extracted = [
      ...new Set(
        [...content.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map(
          (match) => match[1],
        ),
      ),
    ];
    const missingVariables = extracted.filter((key) => {
      const value = resolveVariable(key);
      return (
        value === undefined ||
        value === null ||
        (typeof value === "string" && value.trim() === "")
      );
    });
    const unusedVariables = Object.keys(variables).filter(
      (key) =>
        !extracted.some(
          (placeholder) =>
            placeholder === key || placeholder.startsWith(`${key}.`),
        ),
    );
    const renderedPrompt = content.replace(
      /\{\{\s*([\w.-]+)\s*\}\}/g,
      (_match, key: string) => {
        const value = resolveVariable(key);
        if (value === undefined || value === null) return "";
        return typeof value === "string" ? value : JSON.stringify(value);
      },
    );
    const live =
      body.dryRun === false && Boolean(String(body.routeKey ?? "").trim());
    const inputTokens = Math.max(1, Math.ceil(renderedPrompt.length / 4));
    const outputTokens = live ? 42 : 0;
    return ok({
      mode: live ? "live" : "dry_run",
      ok: true,
      renderedPrompt,
      missingVariables,
      unusedVariables,
      output: live
        ? "演示模式返回的确定性回答。"
        : { preview: renderedPrompt },
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      durationMs: 680,
      latencyMs: 680,
      fallbackUsed: false,
      modelAttempts: [],
      usage: {
        requestTokens: inputTokens,
        responseTokens: outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
    });
  }

  if (method === "GET" && pathname === "/admin/v1/ai/scenarios") {
    const appId = context.appId ?? "app-aurora";
    const tenantId = context.tenantId;
    const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
    const statusFilter = searchParams.get("status")?.trim() ?? "";
    const driverMode = searchParams.get("driverMode")?.trim() ?? "";
    const outputType = searchParams.get("outputType")?.trim() ?? "";
    const groupKey = searchParams.get("groupKey")?.trim().toLowerCase() ?? "";
    const scoped = mockScenarios.filter((item) => {
      if (item.appId !== appId) return false;
      if (!tenantId) return true;
      return item.tenantId === null || item.tenantId === undefined || item.tenantId === tenantId;
    });
    const searched = scoped.filter((item) => {
      if (driverMode && item.driverMode !== driverMode) return false;
      if (outputType && item.outputType !== outputType) return false;
      if (
        groupKey &&
        String(item.groupKey ?? "").toLowerCase() !== groupKey
      ) {
        return false;
      }
      if (!search) return true;
      return ["scenarioKey", "name", "description", "groupKey", "targetKey"].some(
        (field) => String(item[field] ?? "").toLowerCase().includes(search),
      );
    });
    const rows = searched
      .filter((item) =>
        statusFilter
          ? item.status === statusFilter
          : item.status !== "archived",
      )
      .sort(
        (left, right) =>
          numberValue(left.sortOrder, 0) - numberValue(right.sortOrder, 0) ||
          String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")),
      );
    const counts = {
      draft: searched.filter((item) => item.status === "draft").length,
      published: searched.filter((item) => item.status === "published").length,
      offline: searched.filter((item) => item.status === "offline").length,
      archived: searched.filter((item) => item.status === "archived").length,
    };
    const { page, pageSize } = queryPage(searchParams);
    return ok({ ...paginate(rows, page, pageSize), counts });
  }

  const scenarioMatch = pathname.match(/^\/admin\/v1\/ai\/scenarios\/([^/]+)$/);
  if (method === "GET" && scenarioMatch) {
    const scenario = mockScenarios.find(
      (item) => item.id === decodeURIComponent(scenarioMatch[1]),
    );
    return scenario
      ? ok(scenario)
      : fail(404, "SCENARIO_NOT_FOUND", "演示场景不存在");
  }

  if (method === "GET" && pathname === "/admin/v1/ai/workflows") {
    const rows = filteredWorkflows(searchParams);
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (
    method === "GET" &&
    pathname === "/admin/v1/ai/workflows/templates"
  ) {
    return ok(cloneJson(mockWorkflowTemplates));
  }

  if (method === "POST" && pathname === "/admin/v1/ai/workflows") {
    const templateKey =
      typeof body.templateKey === "string"
        ? body.templateKey.trim()
        : "";
    const template = templateKey
      ? mockWorkflowTemplates.find((item) => item.key === templateKey)
      : undefined;
    if (templateKey && !template) {
      return fail(
        404,
        "WORKFLOW_TEMPLATE_NOT_FOUND",
        "工作流模板不存在",
      );
    }
    if (template && body.graph) {
      return fail(
        400,
        "WORKFLOW_TEMPLATE_GRAPH_CONFLICT",
        "从模板创建时不能同时提供自定义 graph",
      );
    }
    const appId = context.appId ?? "app-aurora";
    const tenantId =
      context.tenantId ??
      (typeof body.tenantId === "string" && body.tenantId.trim()
        ? body.tenantId.trim()
        : null);
    let workflowKey =
      typeof body.workflowKey === "string"
        ? body.workflowKey.trim()
        : "";
    if (template && !workflowKey) {
      const base = template.key.slice(0, 72);
      for (let index = 1; index <= 100; index += 1) {
        const candidate =
          index === 1 ? base : `${base}-${index}`;
        const exists = workflowState.some(
          (item) =>
            item.appId === appId &&
            (item.tenantId ?? null) === tenantId &&
            item.workflowKey === candidate,
        );
        if (!exists) {
          workflowKey = candidate;
          break;
        }
      }
    }
    if (!workflowKey) {
      return fail(
        400,
        "WORKFLOW_KEY_REQUIRED",
        "请提供 workflowKey 或 templateKey",
      );
    }
    const name =
      (typeof body.name === "string" ? body.name.trim() : "") ||
      template?.defaultName ||
      "";
    if (!name) {
      return fail(400, "WORKFLOW_NAME_REQUIRED", "请填写工作流名称");
    }
    const duplicate = workflowState.some(
      (item) =>
        item.appId === appId &&
        (item.tenantId ?? null) === tenantId &&
        item.workflowKey === workflowKey,
    );
    if (duplicate) {
      return fail(
        409,
        "WORKFLOW_KEY_EXISTS",
        "当前作用域已存在相同的工作流 Key",
      );
    }
    const graph: WorkflowGraph = template
      ? cloneJson(template.graph)
      : body.graph && typeof body.graph === "object"
        ? cloneJson(body.graph as WorkflowGraph)
        : { nodes: [], edges: [] };
    const validation = workflowValidationForGraph(graph);
    const now = new Date().toISOString();
    const workflow: Record<string, unknown> = {
      id: `workflow-mock-${++workflowSequence}`,
      appId,
      tenantId,
      workflowKey,
      name,
      description:
        typeof body.description === "string"
          ? body.description
          : (template?.defaultDescription ?? null),
      status: "draft",
      draftVersion: 1,
      publishedVersion: null,
      createdAt: now,
      updatedAt: now,
    };
    const draft: Record<string, unknown> = {
      id: `workflow-version-mock-${workflowSequence}-1`,
      workflowId: workflow.id,
      version: 1,
      status: "draft",
      graph,
      validation,
      changeSummary: template
        ? `从模板 ${template.key} 创建`
        : null,
      createdAt: now,
      updatedAt: now,
    };
    workflowState.unshift(workflow);
    workflowVersionState.unshift(draft);
    return ok({ workflow, draft, validation }, 201);
  }

  const workflowRunsMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/runs$/,
  );
  if (workflowRunsMatch) {
    const workflowId = decodeURIComponent(workflowRunsMatch[1]);
    const workflow = workflowState.find((item) => item.id === workflowId);
    if (!workflow) {
      return fail(404, "WORKFLOW_NOT_FOUND", "演示工作流不存在");
    }
    if (method === "GET") {
      const rows = filteredWorkflowRuns(workflowId, searchParams);
      const { page, pageSize } = queryPage(searchParams);
      return ok(paginate(rows, page, pageSize));
    }
    if (method === "POST") {
      if (body.mode && body.mode !== "live") {
        return fail(
          400,
          "WORKFLOW_RUN_MODE_INVALID",
          "异步运行仅支持 Live 模式",
        );
      }
      const idempotencyKey =
        typeof body.idempotencyKey === "string"
          ? body.idempotencyKey.trim()
          : "";
      if (idempotencyKey.length < 8) {
        return fail(400, "IDEMPOTENCY_KEY_REQUIRED", "Live 运行需要幂等键");
      }
      const idempotencyScope = `${workflowId}:${idempotencyKey}`;
      const existingId = workflowRunIdempotency.get(idempotencyScope);
      const existing = existingId
        ? workflowRunState.find((run) => run.id === existingId)
        : undefined;
      if (existing) return ok(existing, 201);
      const now = new Date();
      const run: MockWorkflowRunRecord = {
        id: `workflow-run-mock-${++workflowRunSequence}`,
        workflowId,
        workflowVersionId: `workflow-version-support-${numberValue(
          body.version,
          5,
        )}`,
        appId: context.appId ?? "app-aurora",
        tenantId:
          typeof body.tenantId === "string" && body.tenantId
            ? body.tenantId
            : (context.tenantId ?? "tenant-aurora"),
        mode: "live",
        status: "queued",
        ok: false,
        progress: 0,
        version: numberValue(body.version, 5),
        validation: createMockWorkflowValidation(),
        input: body.input && typeof body.input === "object" ? body.input : {},
        nodeResults: [],
        finalOutput: null,
        providerCalls: [],
        totalCostAmount: 0,
        latencyMs: 0,
        errorCode: null,
        errorMessage: null,
        retryable: false,
        cancelRequestedAt: null,
        queuedAt: now.toISOString(),
        startedAt: null,
        completedAt: null,
        deadlineAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
        heartbeatAt: null,
        createdBy: "mock-user",
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      workflowRunState.unshift(run);
      workflowRunIdempotency.set(idempotencyScope, run.id);
      return ok(run, 201);
    }
  }

  const workflowRunDetailMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/runs\/([^/]+)$/,
  );
  if (method === "GET" && workflowRunDetailMatch) {
    const workflowId = decodeURIComponent(workflowRunDetailMatch[1]);
    const runId = decodeURIComponent(workflowRunDetailMatch[2]);
    const run = workflowRunState.find(
      (item) => item.id === runId && item.workflowId === workflowId,
    );
    if (!run) {
      return fail(404, "WORKFLOW_RUN_NOT_FOUND", "演示运行不存在");
    }
    advanceMockWorkflowRun(run);
    return ok(run);
  }

  const workflowRunCancelMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/runs\/([^/]+)\/cancel$/,
  );
  if (method === "POST" && workflowRunCancelMatch) {
    const workflowId = decodeURIComponent(workflowRunCancelMatch[1]);
    const runId = decodeURIComponent(workflowRunCancelMatch[2]);
    const run = workflowRunState.find(
      (item) => item.id === runId && item.workflowId === workflowId,
    );
    if (!run) {
      return fail(404, "WORKFLOW_RUN_NOT_FOUND", "演示运行不存在");
    }
    if (
      run.status !== "succeeded" &&
      run.status !== "failed" &&
      run.status !== "cancelled" &&
      run.status !== "timed_out"
    ) {
      const now = new Date().toISOString();
      run.cancelRequestedAt = now;
      run.status = "cancelled";
      run.completedAt = now;
      run.updatedAt = now;
      run.errorCode = "WORKFLOW_CANCELLED";
      run.errorMessage = "演示运行已取消";
    }
    return ok(run);
  }

  const workflowValidateMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/validate$/,
  );
  if (method === "POST" && workflowValidateMatch) {
    return ok(createMockWorkflowValidation());
  }

  const workflowTestMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/test-run$/,
  );
  if (method === "POST" && workflowTestMatch) {
    const graph =
      body.graph && typeof body.graph === "object"
        ? (body.graph as WorkflowGraph)
        : mockWorkflowGraph;
    return ok({
      runId: `workflow-run-mock-${Date.now()}`,
      ok: true,
      mode: body.mode ?? "dry-run",
      status: "succeeded",
      version: 5,
      validation: createMockWorkflowValidation(),
      nodeResults: graph.nodes.map((node, index) => ({
        nodeId: node.id,
        type: node.type,
        title: node.title,
        input: index === 0 ? { query: "演示问题" } : undefined,
        output:
          node.type === "output"
            ? { answer: "演示模式返回的确定性工作流结果。" }
            : undefined,
        latencyMs: 120 + index * 80,
        status: "succeeded",
      })),
      finalOutput: {
        answer: "演示模式返回的确定性工作流结果。",
        citations: ["退款政策-2026.pdf"],
      },
      providerCalls:
        body.mode === "live"
          ? [
              {
                nodeId: "prompt-answer",
                routeKey: "support-chat",
                promptKey: "support.answer",
                providerKey: "openai",
                modelKey: "gpt-4.1-mini",
                attempt: 1,
                status: "succeeded",
                requestTokens: 240,
                responseTokens: 64,
                totalTokens: 304,
                costAmount: 0.00048,
                latencyMs: 840,
              },
            ]
          : [],
      totalCostAmount: body.mode === "live" ? 0.00048 : 0,
      latencyMs: 1_160,
      topologicalOrder: graph.nodes.map((node) => node.id),
    });
  }

  const workflowTestNodeMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/test-node$/,
  );
  if (method === "POST" && workflowTestNodeMatch) {
    const workflowId = decodeURIComponent(workflowTestNodeMatch[1]);
    const detail = workflowDetail(workflowId);
    if (!detail) {
      return fail(404, "WORKFLOW_NOT_FOUND", "演示工作流不存在");
    }
    const candidateGraph =
      body.graph &&
      typeof body.graph === "object" &&
      !Array.isArray(body.graph)
        ? cloneJson(body.graph as WorkflowGraph)
        : cloneJson(
            (detail.draft?.graph as WorkflowGraph) ?? mockWorkflowGraph,
          );
    if (
      !Array.isArray(candidateGraph.nodes) ||
      !Array.isArray(candidateGraph.edges)
    ) {
      return fail(
        400,
        "WORKFLOW_GRAPH_INVALID",
        "工作流图结构不合法",
      );
    }
    const nodeKey =
      typeof body.nodeKey === "string" ? body.nodeKey.trim() : "";
    if (!nodeKey) {
      return fail(
        400,
        "WORKFLOW_NODE_KEY_INVALID",
        "请选择要测试的节点",
      );
    }
    const node = candidateGraph.nodes.find(
      (item) => item.id === nodeKey,
    );
    if (!node) {
      return fail(404, "WORKFLOW_NODE_NOT_FOUND", "节点不存在于当前图中");
    }
    if (node.enabled === false) {
      return fail(400, "WORKFLOW_NODE_DISABLED", "节点已停用，无法测试");
    }
    const input =
      body.input &&
      typeof body.input === "object" &&
      !Array.isArray(body.input)
        ? (body.input as Record<string, unknown>)
        : {};
    const mockContext =
      body.mockContext &&
      typeof body.mockContext === "object" &&
      !Array.isArray(body.mockContext)
        ? (body.mockContext as Record<string, unknown>)
        : undefined;
    if (
      JSON.stringify(input).length > 64 * 1024 ||
      (mockContext &&
        JSON.stringify(mockContext).length > 64 * 1024)
    ) {
      return fail(
        400,
        "WORKFLOW_NODE_TEST_INPUT_TOO_LARGE",
        "单节点测试输入不能超过 64KB",
      );
    }
    const { upstream, missing } = mockNodeTestUpstream(
      candidateGraph,
      node.id,
      mockContext,
    );
    if (missing.length) {
      return fail(
        400,
        "WORKFLOW_NODE_TEST_UPSTREAM_REQUIRED",
        `节点 ${node.id} 需要上游模拟输出：${missing.join("、")}`,
      );
    }
    const mode = body.mode === "live" ? "live" : "dry-run";
    const providerNode = node.type === "rag" || node.type === "llm";
    if (providerNode && mode !== "live") {
      return fail(
        400,
        "WORKFLOW_NODE_TEST_LIVE_REQUIRED",
        "RAG/LLM 节点需要开启 Live 测试，并会预占配额、写入调用日志与审计",
      );
    }
    const context = {
      ...input,
      runtime: input,
      upstream,
    };
    let output: unknown;
    let providerCalls: Array<Record<string, unknown>> = [];
    let totalCostAmount = 0;
    if (node.type === "input") {
      output = input;
    } else if (node.type === "condition") {
      const expression = String(node.config.expression ?? "").trim();
      const matched = mockEvaluateCondition(expression, context);
      output = {
        expression: expression || "always",
        matched,
        branch: matched ? "true" : "false",
      };
    } else if (node.type === "prompt") {
      output = {
        promptKey: node.config.promptKey ?? null,
        rendered: `[mock prompt:${String(
          node.config.promptKey ?? "",
        )}] ${JSON.stringify(context)}`,
      };
    } else if (node.type === "rag") {
      const query =
        typeof input.query === "string"
          ? input.query
          : typeof input.question === "string"
            ? input.question
            : typeof input.input === "string"
              ? input.input
              : "";
      output = {
        ragQueryLogId: `mock-rag-log-${Date.now()}`,
        knowledgeBaseId: node.config.knowledgeBaseId ?? "kb-support",
        query,
        hitCount: 1,
        latencyMs: 260,
        answer: "演示 RAG 命中片段：已按当前作用域完成检索。",
        sources: [
          {
            id: "mock-chunk-1",
            knowledgeBaseId: node.config.knowledgeBaseId ?? "kb-support",
            score: 0.91,
            content: "演示知识库命中内容",
          },
        ],
      };
    } else if (node.type === "llm") {
      const costAmount = 0.00024;
      totalCostAmount = costAmount;
      output = {
        routeKey: node.config.routeKey ?? null,
        modelKey: "gpt-4.1-mini",
        attempt: 1,
        requestTokens: 120,
        responseTokens: 36,
        totalTokens: 156,
        costAmount,
        text: "模拟 Live 单节点输出：已根据输入与上游上下文生成回答。",
      };
      providerCalls = [
        {
          nodeId: node.id,
          routeKey: node.config.routeKey ?? null,
          promptKey: null,
          providerKey: "openai",
          modelKey: "gpt-4.1-mini",
          attempt: 1,
          status: "succeeded",
          requestTokens: 120,
          responseTokens: 36,
          totalTokens: 156,
          costAmount,
          latencyMs: 840,
        },
      ];
    } else if (node.type === "aggregate" || node.type === "output") {
      output = {
        outputKey:
          node.config.outputKey ??
          (node.type === "aggregate" ? "aggregate" : "result"),
        value: upstream,
      };
    } else {
      output = context;
    }
    return ok({
      ok: true,
      mode,
      status: "succeeded",
      nodeKey: node.id,
      nodeId: node.id,
      nodeType: node.type,
      title: node.title,
      output,
      latencyMs: mode === "live" ? (node.type === "llm" ? 840 : 260) : 12,
      providerCalls,
      totalCostAmount,
      ...(mode === "live"
        ? {
            operationId: `workflow-node-test-${Date.now()}`,
            usageLedgerId: `workflow-node-test-ledger-${Date.now()}`,
          }
        : {}),
    });
  }

  const workflowDiffMatch = pathname.match(
    /^\/admin\/v1\/ai\/workflows\/([^/]+)\/diff$/,
  );
  if (method === "GET" && workflowDiffMatch) {
    return ok({
      workflowId: decodeURIComponent(workflowDiffMatch[1]),
      from: {
        version: numberValue(searchParams.get("from"), 4),
        status: "published",
      },
      to: { version: numberValue(searchParams.get("to"), 5), status: "draft" },
      diff: {
        addedNodeIds: [],
        removedNodeIds: [],
        changedNodeIds: ["rag-retrieve"],
        addedEdgeIds: [],
        removedEdgeIds: [],
        changedEdgeIds: [],
        changed: true,
      },
    });
  }

  const workflowMatch = pathname.match(/^\/admin\/v1\/ai\/workflows\/([^/]+)$/);
  if (method === "GET" && workflowMatch) {
    const detail = workflowDetail(decodeURIComponent(workflowMatch[1]));
    return detail
      ? ok(detail)
      : fail(404, "WORKFLOW_NOT_FOUND", "演示工作流不存在");
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge-bases") {
    const search = (searchParams.get("q") ?? "").toLowerCase().trim();
    const appId = context.appId;
    const rows = sortMockRows(
      mockKnowledgeBases.filter(
        (base) =>
          (!appId || base.appId === appId) &&
          (!search ||
            [base.name, base.description].some((value) =>
              String(value ?? "")
                .toLowerCase()
                .includes(search),
            )),
      ),
      searchParams,
      ["createdAt", "updatedAt", "name", "status"],
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge/media-assets") {
    const kind = searchParams.get("kind");
    const search = (searchParams.get("q") ?? "").toLowerCase().trim();
    const rows = [
      {
        id: "media-product-hero",
        appId: context.appId,
        tenantId: context.tenantId ?? null,
        bucket: "openmole-media",
        objectKey: "knowledge/demo/product-hero.svg",
        fileName: "product-hero.svg",
        mimeType: "image/svg+xml",
        sizeBytes: 18_432,
        status: "active",
        createdAt: new Date(Date.now() - 45 * 60_000).toISOString(),
      },
      {
        id: "media-onboarding-video",
        appId: context.appId,
        tenantId: context.tenantId ?? null,
        bucket: "openmole-media",
        objectKey: "knowledge/demo/onboarding.mp4",
        fileName: "onboarding-demo.mp4",
        mimeType: "video/mp4",
        sizeBytes: 5_242_880,
        status: "active",
        createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      },
      {
        id: "media-voice-guide",
        appId: context.appId,
        tenantId: context.tenantId ?? null,
        bucket: "openmole-media",
        objectKey: "knowledge/demo/voice-guide.mp3",
        fileName: "voice-guide.mp3",
        mimeType: "audio/mpeg",
        sizeBytes: 786_432,
        status: "active",
        createdAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
      },
    ].filter(
      (asset) =>
        (!kind || asset.mimeType.startsWith(`${kind}/`)) &&
        (!search || asset.fileName.toLowerCase().includes(search)),
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge-files") {
    return ok(knowledgeFilePage(searchParams));
  }

  const knowledgeBatchUploadMatch = pathname.match(
    /^\/admin\/v1\/knowledge-bases\/([^/]+)\/files\/batch$/,
  );
  if (method === "POST" && knowledgeBatchUploadMatch) {
    const knowledgeBaseId = decodeURIComponent(knowledgeBatchUploadMatch[1]);
    const base = mockKnowledgeBases.find((item) => item.id === knowledgeBaseId);
    if (!base) {
      return fail(404, "KNOWLEDGE_BASE_NOT_FOUND", "演示知识库不存在");
    }
    const selectedFiles =
      typeof File !== "undefined" && formData
        ? formData
            .getAll("files")
            .filter((entry): entry is File => entry instanceof File)
        : [];
    if (!selectedFiles.length) {
      return fail(400, "KNOWLEDGE_UPLOAD_FILES_REQUIRED", "请选择要上传的文件");
    }
    if (selectedFiles.length > 10) {
      return fail(
        400,
        "KNOWLEDGE_UPLOAD_TOO_MANY_FILES",
        "单次最多上传 10 个文件",
      );
    }
    const totalBytes = selectedFiles.reduce(
      (total, file) => total + file.size,
      0,
    );
    if (totalBytes > 100 * 1024 * 1024) {
      return fail(
        413,
        "KNOWLEDGE_UPLOAD_TOTAL_SIZE_EXCEEDED",
        "待上传文件总大小不能超过 100 MB",
      );
    }

    const existingFingerprints = new Set(
      uploadedKnowledgeFileState
        .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
        .map(
          (item) =>
            `${String(item.file?.fileName ?? "")}:${String(item.file?.sizeBytes ?? 0)}`,
        ),
    );
    const now = new Date().toISOString();
    const items = selectedFiles.map((selected, index) => {
      const fingerprint = `${selected.name}:${selected.size}`;
      if (existingFingerprints.has(fingerprint)) {
        return {
          fileName: selected.name,
          status: "rejected",
          fileId: null,
          reason: {
            code: "KNOWLEDGE_FILE_DUPLICATE",
            message: "该文件已存在于当前知识库",
          },
        };
      }
      existingFingerprints.add(fingerprint);
      const id = `knowledge-file-batch-${Date.now()}-${index}`;
      const fileId = `file-batch-${Date.now()}-${index}`;
      const knowledgeFile = {
        id,
        appId: context.appId ?? "app-aurora",
        tenantId: context.tenantId ?? null,
        knowledgeBaseId,
        fileId,
        parseStatus: "pending",
        createdAt: now,
        updatedAt: now,
        file: {
          id: fileId,
          appId: context.appId ?? "app-aurora",
          tenantId: context.tenantId ?? null,
          bucket: "openmole-media",
          objectKey: `media/knowledge/${id}/${selected.name}`,
          fileName: selected.name,
          mimeType: selected.type || "application/octet-stream",
          sizeBytes: selected.size,
          hash: `mock-batch-upload-${Date.now()}-${index}`,
          status: "active",
          metadata: {
            uploadSource: "batch",
            notes: String(formData?.get("notes") ?? ""),
          },
          createdAt: now,
          updatedAt: now,
        },
      };
      uploadedKnowledgeFileState.unshift(knowledgeFile);
      return {
        fileName: selected.name,
        status: "created",
        fileId,
        reason: null,
      };
    });
    const totals = items.reduce(
      (counts, item) => {
        if (item.status === "created") counts.accepted += 1;
        else if (item.status === "rejected") counts.rejected += 1;
        else counts.failed += 1;
        return counts;
      },
      { accepted: 0, rejected: 0, failed: 0 },
    );
    return ok({ items, totals }, 200);
  }

  const knowledgeUploadMatch = pathname.match(
    /^\/admin\/v1\/knowledge-bases\/([^/]+)\/files\/upload$/,
  );
  if (method === "POST" && knowledgeUploadMatch) {
    const knowledgeBaseId = decodeURIComponent(knowledgeUploadMatch[1]);
    const base = mockKnowledgeBases.find((item) => item.id === knowledgeBaseId);
    if (!base) {
      return fail(404, "KNOWLEDGE_BASE_NOT_FOUND", "演示知识库不存在");
    }
    const selected = formData?.get("file");
    const fileName =
      typeof File !== "undefined" && selected instanceof File
        ? selected.name
        : "演示上传文件.txt";
    const sizeBytes =
      typeof File !== "undefined" && selected instanceof File
        ? selected.size
        : 128;
    const id = `knowledge-file-upload-${Date.now()}`;
    const fileId = `file-upload-${Date.now()}`;
    const now = new Date().toISOString();
    const knowledgeFile = {
      id,
      appId: context.appId ?? "app-aurora",
      tenantId: context.tenantId ?? null,
      knowledgeBaseId,
      fileId,
      parseStatus: "pending",
      createdAt: now,
      updatedAt: now,
      file: {
        id: fileId,
        appId: context.appId ?? "app-aurora",
        tenantId: context.tenantId ?? null,
        bucket: "openmole-media",
        objectKey: `media/knowledge/${id}/${fileName}`,
        fileName,
        mimeType: fileName.endsWith(".pdf") ? "application/pdf" : "text/plain",
        sizeBytes,
        hash: `mock-upload-${Date.now()}`,
        status: "active",
        metadata: {
          uploadSource: "multipart",
          notes: String(formData?.get("notes") ?? ""),
        },
        createdAt: now,
        updatedAt: now,
      },
    };
    uploadedKnowledgeFileState.unshift(knowledgeFile);
    return ok(
      {
        file: knowledgeFile.file,
        knowledgeFile,
        taskId: `task-upload-${Date.now()}`,
        jobId: `job-upload-${Date.now()}`,
      },
      201,
    );
  }

  const knowledgeFileMatch = pathname.match(
    /^\/admin\/v1\/knowledge-files\/([^/]+)$/,
  );
  if (method === "GET" && knowledgeFileMatch) {
    const detail = knowledgeFileDetail(
      decodeURIComponent(knowledgeFileMatch[1]),
    );
    return detail
      ? ok(detail)
      : fail(404, "KNOWLEDGE_FILE_NOT_FOUND", "演示知识文件不存在");
  }

  const knowledgeRetryMatch = pathname.match(
    /^\/admin\/v1\/knowledge-files\/([^/]+)\/retry$/,
  );
  if (method === "POST" && knowledgeRetryMatch) {
    const id = decodeURIComponent(knowledgeRetryMatch[1]);
    const file = knowledgeFilePage(
      new URLSearchParams("page=1&pageSize=20"),
    ).items.find((item) => item.id === id);
    if (!file) {
      return fail(404, "KNOWLEDGE_FILE_NOT_FOUND", "演示知识文件不存在");
    }
    knowledgeFileOverrides.set(id, {
      parseStatus: "pending",
      errorMessage: null,
      updatedAt: new Date().toISOString(),
    });
    return ok({
      knowledgeFileId: id,
      taskId: `task-retry-${Date.now()}`,
      jobId: `job-retry-${Date.now()}`,
      parseStatus: "pending",
    });
  }

  if (method === "DELETE" && knowledgeFileMatch) {
    const id = decodeURIComponent(knowledgeFileMatch[1]);
    const file = knowledgeFilePage(
      new URLSearchParams("page=1&pageSize=20"),
    ).items.find((item) => item.id === id);
    if (!file) {
      return fail(404, "KNOWLEDGE_FILE_NOT_FOUND", "演示知识文件不存在");
    }
    const uploadedIndex = uploadedKnowledgeFileState.findIndex(
      (item) => item.id === id,
    );
    if (uploadedIndex >= 0) {
      uploadedKnowledgeFileState.splice(uploadedIndex, 1);
    } else {
      hiddenKnowledgeFileIds.add(id);
    }
    knowledgeFileOverrides.delete(id);
    return ok({
      deleted: true,
      knowledgeFileId: id,
      fileId: file.fileId,
      objectDeleted: true,
    });
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge-chunks") {
    const detail = knowledgeFileDetail("knowledge-file-refund");
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(detail?.chunks ?? [], page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge/integrity") {
    return ok({
      scanned: 2,
      limit: numberValue(searchParams.get("limit"), 100),
      truncated: false,
      counts: {
        present: 1,
        embedded: 1,
        missing: 0,
        unsupported: 0,
        error: 0,
      },
      items: [
        {
          knowledgeFileId: "knowledge-file-refund",
          fileId: "file-refund",
          fileName: "退款政策-2026.pdf",
          status: "embedded",
          detail: "对象存在，向量记录完整。",
        },
        {
          knowledgeFileId: "knowledge-file-sop",
          fileId: "file-sop",
          fileName: "客服 SOP.md",
          status: "present",
          detail: "对象存在，等待增量解析。",
        },
      ],
    });
  }

  if (method === "GET" && pathname === "/admin/v1/ai/knowledge-usage") {
    return ok(mockKnowledgeUsage);
  }

  if (method === "GET" && pathname === "/admin/v1/knowledge/public-bases") {
    return ok(
      mockKnowledgeBases.filter((base) => base.visibility === "public"),
    );
  }

  if (method === "GET" && pathname === "/admin/v1/ai/rag/config") {
    return ok(ragConfigState);
  }

  if (method === "PATCH" && pathname === "/admin/v1/ai/rag/config") {
    const scope = typeof body.scope === "string" ? body.scope : "platform";
    const effective = {
      ...ragConfigState.effective,
      ...Object.fromEntries(
        Object.entries(body).filter(([key]) =>
          [
            "chunkSize",
            "overlap",
            "topK",
            "minScore",
            "rerank",
            "searchDepth",
          ].includes(key),
        ),
      ),
    };
    ragConfigState = {
      ...ragConfigState,
      effective,
      records: {
        ...ragConfigState.records,
        [scope]: {
          ...(ragConfigState.records[
            scope as keyof typeof ragConfigState.records
          ] ?? ragConfigState.records.platform),
          id: `rag-config-mock-${scope}`,
          appId: context.appId ?? "app-aurora",
          tenantId: context.tenantId ?? null,
          name: `${scope} 演示配置`,
          topK: effective.topK,
          scoreThreshold: effective.minScore,
          status: "active",
          config: effective,
          updatedAt: new Date().toISOString(),
        },
      },
    };
    return ok({
      scope,
      config: effective,
      record:
        ragConfigState.records[scope as keyof typeof ragConfigState.records] ??
        null,
    });
  }

  const knowledgeIndexVersionsMatch = pathname.match(
    /^\/admin\/v1\/knowledge-bases\/([^/]+)\/index-versions$/,
  );
  if (method === "GET" && knowledgeIndexVersionsMatch) {
    const knowledgeBaseId = decodeURIComponent(knowledgeIndexVersionsMatch[1]);
    const knowledgeBase = mockKnowledgeBases.find(
      (item) => item.id === knowledgeBaseId,
    );
    if (!knowledgeBase) {
      return fail(404, "NOT_FOUND", "知识库不存在");
    }
    const rows = knowledgeIndexVersionState
      .filter(
        (item) =>
          item.knowledgeBaseId === knowledgeBaseId &&
          item.appId === (context.appId ?? "app-aurora") &&
          (!item.tenantId || item.tenantId === context.tenantId),
      )
      .filter(
        (item) =>
          !searchParams.get("status") ||
          item.status === searchParams.get("status"),
      )
      .sort(
        (left, right) =>
          Number(right.version) - Number(left.version) ||
          String(right.createdAt).localeCompare(String(left.createdAt)),
      );
    const { page, pageSize } = queryPage(searchParams);
    const allRows = knowledgeIndexVersionState
      .filter(
        (item) =>
          item.knowledgeBaseId === knowledgeBaseId &&
          item.appId === (context.appId ?? "app-aurora") &&
          (!item.tenantId || item.tenantId === context.tenantId),
      )
      .sort((left, right) => Number(right.version) - Number(left.version));
    return ok({
      ...paginate(rows, page, pageSize),
      latest: allRows[0] ?? null,
      lastSucceeded:
        allRows.find((item) => item.status === "succeeded") ?? null,
    });
  }

  const rebuildKnowledgeIndexMatch = pathname.match(
    /^\/admin\/v1\/knowledge-bases\/([^/]+)\/rebuild-index$/,
  );
  if (method === "POST" && rebuildKnowledgeIndexMatch) {
    const knowledgeBaseId = decodeURIComponent(rebuildKnowledgeIndexMatch[1]);
    const knowledgeBase = mockKnowledgeBases.find(
      (item) => item.id === knowledgeBaseId,
    );
    if (!knowledgeBase) {
      return fail(404, "NOT_FOUND", "知识库不存在");
    }
    const inProgress = knowledgeIndexVersionState.find(
      (item) =>
        item.knowledgeBaseId === knowledgeBaseId &&
        ["pending", "running"].includes(String(item.status)),
    );
    if (inProgress) {
      return fail(
        409,
        "KNOWLEDGE_INDEX_REBUILD_IN_PROGRESS",
        "已有索引重建任务待执行或运行中",
      );
    }
    const nextVersion =
      Math.max(
        0,
        ...knowledgeIndexVersionState
          .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
          .map((item) => Number(item.version)),
      ) + 1;
    knowledgeIndexVersionSequence += 1;
    const indexVersion = {
      id: `knowledge-index-version-${knowledgeIndexVersionSequence}`,
      appId: knowledgeBase.appId,
      tenantId: knowledgeBase.tenantId ?? null,
      knowledgeBaseId,
      version: nextVersion,
      status: "pending",
      chunkCount: 0,
      errorMessage: null,
      taskId: `task-index-${knowledgeIndexVersionSequence}`,
      createdBy: "user-platform-admin",
      startedAt: null,
      completedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    knowledgeIndexVersionState.push(indexVersion);
    return ok({
      jobId: `job-index-${knowledgeIndexVersionSequence}`,
      taskId: indexVersion.taskId,
      indexVersion,
    });
  }

  if (method === "POST" && pathname === "/admin/v1/ai/rag/debug-query") {
    const topK = numberValue(body.topK, ragConfigState.effective.topK);
    return ok({
      id: `rag-debug-mock-${Date.now()}`,
      scope: {
        appId: context.appId ?? "app-aurora",
        tenantId: context.tenantId ?? null,
        ...(typeof body.knowledgeBaseId === "string"
          ? { knowledgeBaseId: body.knowledgeBaseId }
          : {}),
      },
      effectiveConfig: {
        ...ragConfigState.effective,
        topK,
        minScore:
          typeof body.minScore === "number"
            ? body.minScore
            : ragConfigState.effective.minScore,
        rerank:
          typeof body.rerank === "boolean"
            ? body.rerank
            : ragConfigState.effective.rerank,
        searchDepth:
          typeof body.searchDepth === "number"
            ? body.searchDepth
            : ragConfigState.effective.searchDepth,
      },
      candidateCount: 18,
      hitCount: Math.min(topK, 3),
      latencyMs: 286,
      answer:
        "企业版客户可在合同生效后 14 天内提交退款申请，平台财务会在 3 个工作日内完成审核。",
      sources: [
        {
          citationId: "c1",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-refund",
          title: "退款政策-2026.pdf",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-refund",
          chunkId: "knowledge-file-refund-chunk-0",
          chunkIndex: 0,
          fileName: "退款政策-2026.pdf",
          mimeType: "application/pdf",
          content:
            "企业版客户可在合同生效后 14 天内申请退款，已消耗点数与已交付服务费用将按合同约定扣除。",
          score: 0.9132,
          metadata: { page: 1, section: "退款政策" },
          locator: { kind: "chunk", chunkIndex: 0 },
        },
        {
          citationId: "c2",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-refund",
          title: "退款政策-2026.pdf",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-refund",
          chunkId: "knowledge-file-refund-chunk-1",
          chunkIndex: 1,
          fileName: "退款政策-2026.pdf",
          mimeType: "application/pdf",
          content:
            "退款申请需由租户所有者提交工单，平台财务将在 3 个工作日内完成审核。",
          score: 0.8746,
          metadata: { page: 1, section: "申请流程" },
          locator: { kind: "chunk", chunkIndex: 1 },
        },
        {
          citationId: "c3",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-sop",
          title: "客服 SOP.md",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-sop",
          chunkId: "knowledge-file-sop-chunk-4",
          chunkIndex: 4,
          fileName: "客服 SOP.md",
          mimeType: "text/markdown",
          content:
            "客服收到退款工单后，应核对合同、订单、已消耗点数与交付记录，再转交财务审核。",
          score: 0.8214,
          metadata: { section: "退款工单处理" },
          locator: { kind: "chunk", chunkIndex: 4 },
        },
      ],
      citations: [
        {
          citationId: "c1",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-refund",
          title: "退款政策-2026.pdf",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-refund",
          publicDocumentId: null,
          chunkId: "knowledge-file-refund-chunk-0",
          chunkIndex: 0,
          score: 0.9132,
          locator: { kind: "chunk", chunkIndex: 0 },
          publicDocumentVersion: null,
          publicDocumentSlug: null,
          mimeType: "application/pdf",
        },
        {
          citationId: "c2",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-refund",
          title: "退款政策-2026.pdf",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-refund",
          publicDocumentId: null,
          chunkId: "knowledge-file-refund-chunk-1",
          chunkIndex: 1,
          score: 0.8746,
          locator: { kind: "chunk", chunkIndex: 1 },
          publicDocumentVersion: null,
          publicDocumentSlug: null,
          mimeType: "application/pdf",
        },
        {
          citationId: "c3",
          sourceType: "knowledge_file",
          sourceId: "knowledge-file-sop",
          title: "客服 SOP.md",
          knowledgeBaseId: "kb-support",
          knowledgeFileId: "knowledge-file-sop",
          publicDocumentId: null,
          chunkId: "knowledge-file-sop-chunk-4",
          chunkIndex: 4,
          score: 0.8214,
          locator: { kind: "chunk", chunkIndex: 4 },
          publicDocumentVersion: null,
          publicDocumentSlug: null,
          mimeType: "text/markdown",
        },
      ],
    });
  }

  if (method === "GET" && pathname === "/admin/v1/developer/catalog") {
    return ok(mockDeveloperCatalog);
  }

  if (method === "GET" && pathname === "/admin/v1/developer/api-keys") {
    const status = searchParams.get("status");
    const rows = developerRowsForContext(developerApiKeyState, context).filter(
      (apiKey) => !status || apiKey.status === status,
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "POST" && pathname === "/admin/v1/developer/api-keys") {
    if (!context.tenantId) {
      return fail(
        403,
        "TENANT_CONTEXT_REQUIRED",
        "创建 API 密钥前请切换到具体租户工作区",
      );
    }
    const scopes = Array.isArray(body.scopes)
      ? body.scopes.filter(
          (scope): scope is string =>
            typeof scope === "string" &&
            mockDeveloperCatalog.apiKeyScopes.some(
              (catalogScope) => catalogScope.scope === scope,
            ),
        )
      : [];
    if (
      typeof body.name !== "string" ||
      body.name.trim().length < 2 ||
      !scopes.length
    ) {
      return fail(400, "VALIDATION_FAILED", "密钥名称与至少一个权限范围必填");
    }
    const rawKey = `sk_mock_${crypto.randomUUID().replaceAll("-", "")}`;
    const now = new Date().toISOString();
    const apiKey = {
      id: nextDeveloperId("api-key"),
      appId: context.appId ?? "app-aurora",
      tenantId: context.tenantId,
      name: body.name.trim(),
      keyPrefix: rawKey.slice(0, 10),
      scopes,
      expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : null,
      lastUsedAt: null,
      status: "active",
      createdBy: session?.user.id ?? "mock-user",
      rotatedFromId: null,
      createdAt: now,
      updatedAt: now,
    };
    developerApiKeyState.unshift(apiKey);
    return ok({ ...apiKey, apiKey: rawKey }, 201);
  }

  const apiKeyRotateMatch = pathname.match(
    /^\/admin\/v1\/developer\/api-keys\/([^/]+)\/rotate$/,
  );
  if (method === "POST" && apiKeyRotateMatch) {
    if (!context.tenantId) {
      return fail(
        403,
        "TENANT_CONTEXT_REQUIRED",
        "轮换 API 密钥前请切换到具体租户工作区",
      );
    }
    const id = decodeURIComponent(apiKeyRotateMatch[1]);
    const current = developerRowsForContext(developerApiKeyState, context).find(
      (apiKey) => apiKey.id === id,
    );
    if (!current) {
      return fail(404, "NOT_FOUND", "演示 API 密钥不存在");
    }
    if (current.status !== "active") {
      return fail(400, "VALIDATION_FAILED", "只有启用的 API 密钥可以轮换");
    }
    const scopes = Array.isArray(body.scopes)
      ? body.scopes.filter(
          (scope): scope is string =>
            typeof scope === "string" &&
            mockDeveloperCatalog.apiKeyScopes.some(
              (catalogScope) => catalogScope.scope === scope,
            ),
        )
      : (current.scopes as string[]);
    if (!scopes.length) {
      return fail(400, "VALIDATION_FAILED", "至少需要一个权限范围");
    }
    const overlapSeconds = Math.max(0, numberValue(body.overlapSeconds, 3600));
    const now = new Date();
    const retireAt = new Date(
      now.getTime() + overlapSeconds * 1_000,
    ).toISOString();
    const rawKey = `sk_mock_${crypto.randomUUID().replaceAll("-", "")}`;
    const replacement = {
      ...current,
      id: nextDeveloperId("api-key"),
      name:
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim()
          : current.name,
      keyPrefix: rawKey.slice(0, 10),
      scopes,
      expiresAt:
        typeof body.expiresAt === "string" ? body.expiresAt : current.expiresAt,
      status: "active",
      createdBy: session?.user.id ?? "mock-user",
      rotatedFromId: current.id,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    current.expiresAt = retireAt;
    current.updatedAt = now.toISOString();
    developerApiKeyState.unshift(replacement);
    return ok({
      apiKey: rawKey,
      key: replacement,
      previous: {
        id: current.id,
        name: current.name,
        keyPrefix: current.keyPrefix,
        expiresAt: current.expiresAt,
        status: current.status,
      },
    });
  }

  const apiKeyDisableMatch = pathname.match(
    /^\/admin\/v1\/developer\/api-keys\/([^/]+)\/disable$/,
  );
  if (method === "POST" && apiKeyDisableMatch) {
    const id = decodeURIComponent(apiKeyDisableMatch[1]);
    const apiKey = developerRowsForContext(developerApiKeyState, context).find(
      (item) => item.id === id,
    );
    if (!apiKey) {
      return fail(404, "NOT_FOUND", "演示 API 密钥不存在");
    }
    apiKey.status = "disabled";
    apiKey.updatedAt = new Date().toISOString();
    return ok(apiKey);
  }

  if (method === "GET" && pathname === "/admin/v1/developer/webhooks") {
    const status = searchParams.get("status");
    const rows = developerRowsForContext(developerWebhookState, context)
      .filter((webhook) => !status || webhook.status === status)
      .map((webhook) => presentDeveloperWebhook(webhook));
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "POST" && pathname === "/admin/v1/developer/webhooks") {
    if (!context.tenantId) {
      return fail(
        403,
        "TENANT_CONTEXT_REQUIRED",
        "创建 Webhook 前请切换到具体租户工作区",
      );
    }
    const events = catalogEvents(body.events);
    if (
      typeof body.name !== "string" ||
      body.name.trim().length < 2 ||
      !isMockWebhookUrlSafe(body.url) ||
      !events
    ) {
      return fail(
        400,
        "VALIDATION_FAILED",
        "Webhook 名称、公网回调 URL 与事件目录项必须有效",
      );
    }
    const now = new Date().toISOString();
    const webhook = {
      id: nextDeveloperId("webhook"),
      appId: context.appId ?? "app-aurora",
      tenantId: context.tenantId,
      name: body.name.trim(),
      url: new URL(String(body.url)).toString(),
      events,
      status: "active",
      secretConfigured:
        typeof body.secretRef === "string" && Boolean(body.secretRef.trim()),
      previousSecretConfigured: false,
      previousSecretExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
    developerWebhookState.unshift(webhook);
    return ok(presentDeveloperWebhook(webhook), 201);
  }

  const webhookMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)$/,
  );
  if (method === "PATCH" && webhookMatch) {
    const id = decodeURIComponent(webhookMatch[1]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === id);
    if (!webhook) {
      return fail(404, "NOT_FOUND", "演示 Webhook 不存在");
    }
    if (webhook.status === "archived") {
      return fail(400, "VALIDATION_FAILED", "已归档 Webhook 不能编辑");
    }
    if (body.url !== undefined && !isMockWebhookUrlSafe(body.url)) {
      return fail(400, "VALIDATION_FAILED", "Webhook URL 未通过安全校验");
    }
    const events =
      body.events === undefined ? undefined : catalogEvents(body.events);
    if (body.events !== undefined && !events) {
      return fail(400, "VALIDATION_FAILED", "订阅事件不在事件目录中");
    }
    if (typeof body.name === "string" && body.name.trim()) {
      webhook.name = body.name.trim();
    }
    if (typeof body.url === "string") {
      webhook.url = new URL(body.url).toString();
    }
    if (events) webhook.events = events;
    if (body.status === "active" || body.status === "disabled") {
      webhook.status = body.status;
    }
    if (body.secretRef === null) {
      webhook.secretConfigured = false;
      webhook.previousSecretConfigured = false;
      webhook.previousSecretExpiresAt = null;
    } else if (typeof body.secretRef === "string" && body.secretRef.trim()) {
      webhook.secretConfigured = true;
      webhook.previousSecretConfigured = false;
      webhook.previousSecretExpiresAt = null;
    }
    webhook.updatedAt = new Date().toISOString();
    return ok(presentDeveloperWebhook(webhook));
  }

  if (method === "DELETE" && webhookMatch) {
    const id = decodeURIComponent(webhookMatch[1]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === id);
    if (!webhook) {
      return fail(404, "NOT_FOUND", "演示 Webhook 不存在");
    }
    if (typeof body.reason !== "string" || body.reason.trim().length < 3) {
      return fail(400, "VALIDATION_FAILED", "归档原因至少需要 3 个字符");
    }
    const idempotent = webhook.status === "archived";
    webhook.status = "archived";
    webhook.previousSecretConfigured = false;
    webhook.previousSecretExpiresAt = null;
    webhook.updatedAt = new Date().toISOString();
    return ok({
      idempotent,
      webhook: presentDeveloperWebhook(webhook),
    });
  }

  const webhookTestMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)\/test$/,
  );
  if (method === "POST" && webhookTestMatch) {
    const id = decodeURIComponent(webhookTestMatch[1]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === id);
    if (!webhook) {
      return fail(404, "NOT_FOUND", "演示 Webhook 不存在");
    }
    if (webhook.status === "archived") {
      return fail(400, "VALIDATION_FAILED", "已归档 Webhook 不能测试");
    }
    const now = new Date().toISOString();
    const delivery = {
      id: nextDeveloperId("delivery"),
      webhookId: id,
      eventType: "webhook.test",
      payload: {
        test: true,
        message: "OpenMole webhook delivery test",
        webhookId: id,
        sentAt: now,
      },
      status: "succeeded",
      attemptCount: 1,
      responseStatus: 202,
      responseBody: '{"accepted":true}',
      nextRetryAt: null,
      createdAt: now,
      updatedAt: now,
    };
    developerDeliveryState.unshift(delivery);
    return ok(delivery);
  }

  const webhookRotateSecretMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)\/rotate-secret$/,
  );
  if (method === "POST" && webhookRotateSecretMatch) {
    const id = decodeURIComponent(webhookRotateSecretMatch[1]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === id);
    if (!webhook) {
      return fail(404, "NOT_FOUND", "演示 Webhook 不存在");
    }
    if (
      typeof body.secretRef !== "string" ||
      !/^WEBHOOK_[A-Z0-9_]+$/.test(body.secretRef.trim())
    ) {
      return fail(400, "VALIDATION_FAILED", "签名密钥引用格式无效");
    }
    const overlapSeconds = Math.max(0, numberValue(body.overlapSeconds, 3600));
    webhook.secretConfigured = true;
    webhook.previousSecretConfigured = overlapSeconds > 0;
    webhook.previousSecretExpiresAt =
      overlapSeconds > 0
        ? new Date(Date.now() + overlapSeconds * 1_000).toISOString()
        : null;
    webhook.updatedAt = new Date().toISOString();
    return ok(presentDeveloperWebhook(webhook));
  }

  const deliveryListMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)\/deliveries$/,
  );
  if (method === "GET" && deliveryListMatch) {
    const webhookId = decodeURIComponent(deliveryListMatch[1]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === webhookId);
    if (!webhook) {
      return fail(404, "NOT_FOUND", "演示 Webhook 不存在");
    }
    const status = searchParams.get("status");
    const eventType = searchParams.get("eventType");
    const rows = developerDeliveryState.filter(
      (delivery) =>
        delivery.webhookId === webhookId &&
        (!status || delivery.status === status) &&
        (!eventType || delivery.eventType === eventType),
    );
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  const deliveryDetailMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)\/deliveries\/([^/]+)$/,
  );
  if (method === "GET" && deliveryDetailMatch) {
    const webhookId = decodeURIComponent(deliveryDetailMatch[1]);
    const deliveryId = decodeURIComponent(deliveryDetailMatch[2]);
    const delivery = developerDeliveryState.find(
      (item) => item.id === deliveryId && item.webhookId === webhookId,
    );
    return delivery
      ? ok(delivery)
      : fail(404, "NOT_FOUND", "演示投递记录不存在");
  }

  const deliveryRetryMatch = pathname.match(
    /^\/admin\/v1\/developer\/webhooks\/([^/]+)\/deliveries\/([^/]+)\/retry$/,
  );
  if (method === "POST" && deliveryRetryMatch) {
    const webhookId = decodeURIComponent(deliveryRetryMatch[1]);
    const deliveryId = decodeURIComponent(deliveryRetryMatch[2]);
    const webhook = developerRowsForContext(
      developerWebhookState,
      context,
    ).find((item) => item.id === webhookId);
    if (!webhook || webhook.status === "archived") {
      return fail(400, "VALIDATION_FAILED", "Webhook 不存在或已归档");
    }
    const delivery = developerDeliveryState.find(
      (item) => item.id === deliveryId && item.webhookId === webhookId,
    );
    if (!delivery) {
      return fail(404, "NOT_FOUND", "演示投递记录不存在");
    }
    delivery.status = "succeeded";
    delivery.attemptCount = numberValue(delivery.attemptCount, 0) + 1;
    delivery.responseStatus = 202;
    delivery.responseBody = '{"accepted":true}';
    delivery.nextRetryAt = null;
    delivery.updatedAt = new Date().toISOString();
    return ok(delivery);
  }

  if (method === "GET" && pathname === "/admin/v1/system/backups/policy") {
    return ok(backupPolicyState);
  }

  if (method === "PATCH" && pathname === "/admin/v1/system/backups/policy") {
    backupPolicyState = {
      ...backupPolicyState,
      ...body,
      updatedAt: new Date().toISOString(),
      updatedBy: userForRole(currentRole(request)).displayName,
      nextRunAt: new Date(
        Date.now() +
          numberValue(body.intervalHours, backupPolicyState.intervalHours) *
            3_600_000,
      ).toISOString(),
    };
    return ok(backupPolicyState);
  }

  if (method === "GET" && pathname === "/admin/v1/system/backups") {
    const status = searchParams.get("status");
    const trigger = searchParams.get("trigger");
    const search = (searchParams.get("search") ?? "").toLowerCase().trim();
    const rows = backupRunState.filter((run) => {
      if (status && run.status !== status) return false;
      if (trigger && run.trigger !== trigger) return false;
      if (!search) return true;
      return [run.id, run.archiveFileName].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "POST" && pathname === "/admin/v1/system/backups") {
    const run = {
      id: `backup-mock-${Date.now()}`,
      trigger: "manual",
      status: "queued",
      target:
        backupPolicyState.targetMode === "object-storage"
          ? "object-storage"
          : "local-volume",
      includeDatabase: body.includeDatabase !== false,
      includeObjects: body.includeObjects !== false,
      objectPrefix: backupPolicyState.objectPrefix,
      requestedBy: userForRole(currentRole(request)).displayName,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      archiveFileName: null,
      archivePath: null,
      sizeBytes: null,
      sha256: null,
      objectCount: null,
      remoteUploadStatus:
        backupPolicyState.targetMode === "object-storage"
          ? "pending"
          : "skipped",
      remoteObjectKey: null,
      remoteUploadedAt: null,
      remoteUploadError: null,
      remoteDeletedAt: null,
      errorMessage: null,
      verificationStatus: "pending",
      verificationMessage: null,
      verificationDetails: null,
      verifiedAt: null,
      retentionExpiresAt: null,
      archiveDeletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      downloadAvailable: false,
    };
    backupRunState.unshift(run);
    return ok(run, 201);
  }

  if (method === "GET" && pathname === "/admin/v1/system/backups/drills") {
    return ok(backupDrillsFor(undefined, searchParams));
  }

  const backupRunDrillsMatch = pathname.match(
    /^\/admin\/v1\/system\/backups\/([^/]+)\/drills$/,
  );
  if (method === "GET" && backupRunDrillsMatch) {
    return ok(
      backupDrillsFor(
        decodeURIComponent(backupRunDrillsMatch[1]),
        searchParams,
      ),
    );
  }

  if (method === "POST" && backupRunDrillsMatch) {
    const runId = decodeURIComponent(backupRunDrillsMatch[1]);
    const drill = {
      ...body,
      id: `backup-drill-mock-${Date.now()}`,
      backupRunId: runId,
      performedBy: userForRole(currentRole(request)).displayName,
      createdAt: new Date().toISOString(),
    };
    backupDrillState.unshift(drill);
    return ok(drill, 201);
  }

  const backupVerifyMatch = pathname.match(
    /^\/admin\/v1\/system\/backups\/([^/]+)\/verify$/,
  );
  if (method === "POST" && backupVerifyMatch) {
    const run = backupRunById(decodeURIComponent(backupVerifyMatch[1]));
    if (!run) return fail(404, "BACKUP_RUN_NOT_FOUND", "演示备份不存在");
    run.verificationStatus = "passed";
    run.verificationMessage = "Mock 校验通过";
    run.verifiedAt = new Date().toISOString();
    run.updatedAt = new Date().toISOString();
    return ok(run);
  }

  const backupRunMatch = pathname.match(
    /^\/admin\/v1\/system\/backups\/([^/]+)$/,
  );
  if (method === "GET" && backupRunMatch) {
    const run = backupRunById(decodeURIComponent(backupRunMatch[1]));
    return run ? ok(run) : fail(404, "BACKUP_RUN_NOT_FOUND", "演示备份不存在");
  }

  if (method === "GET" && pathname === "/admin/v1/system/auth-policy") {
    return ok(authPolicyResponse());
  }

  if (method === "GET" && pathname === "/admin/v1/system/sessions") {
    return ok(sessionListResponse(searchParams));
  }

  const sessionMatch = pathname.match(
    /^\/admin\/v1\/system\/sessions\/([^/]+)$/,
  );
  if (method === "DELETE" && sessionMatch) {
    const id = decodeURIComponent(sessionMatch[1]);
    const item = sessionState.find((session) => session.id === id);
    if (!item) return fail(404, "SESSION_NOT_FOUND", "演示会话不存在");
    item.status = "revoked";
    return ok(item);
  }

  if (method === "GET" && pathname === "/admin/v1/system/storage") {
    return ok(objectStorageResponse());
  }

  if (method === "GET" && pathname === "/admin/v1/system/storage/history") {
    const { page, pageSize } = queryPage(searchParams);
    return ok(
      paginate(
        [
          {
            id: "storage-history-demo-1",
            action: "system.storage.connection.test",
            userId: "user-platform-super",
            before: null,
            after: { status: "passed" },
            createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
          },
          {
            id: "storage-history-demo-2",
            action: "system.storage.config.update",
            userId: "user-platform-super",
            before: { prefix: "legacy/" },
            after: { prefix: "production/" },
            createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          },
        ],
        page,
        pageSize,
      ),
    );
  }

  if (method === "GET" && pathname === "/admin/v1/system/dict-items") {
    const rows = [
      {
        id: "dict-demo-1",
        dictKey: "tenant_status",
        itemKey: "active",
        label: "正常",
        value: "active",
        status: "active",
        sortOrder: 10,
      },
      {
        id: "dict-demo-2",
        dictKey: "tenant_status",
        itemKey: "suspended",
        label: "已冻结",
        value: "suspended",
        status: "active",
        sortOrder: 20,
      },
    ];
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/tasks") {
    const rows = [
      {
        id: "task-demo-1042",
        taskType: "knowledge.parse",
        tenantId: "tenant-acme",
        status: "pending",
        createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        startedAt: null,
        finishedAt: null,
        errorMessage: null,
      },
      {
        id: "task-demo-1039",
        taskType: "webhook.delivery",
        tenantId: "tenant-byteflow",
        status: "failed",
        createdAt: new Date(Date.now() - 47 * 60_000).toISOString(),
        startedAt: new Date(Date.now() - 46 * 60_000).toISOString(),
        finishedAt: new Date(Date.now() - 45 * 60_000).toISOString(),
        errorMessage: "接收方返回 503，等待指数退避重试。",
      },
    ];
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET" && pathname === "/admin/v1/audit-logs") {
    const rows = [
      {
        id: "audit-demo-1",
        action: "tenant.update",
        resource: "tenant",
        resourceId: "tenant-acme",
        userId: "user-platform-operator",
        tenantId: "tenant-acme",
        createdAt: new Date(Date.now() - 90 * 60_000).toISOString(),
      },
      {
        id: "audit-demo-2",
        action: "system.backup.verify",
        resource: "backup",
        resourceId: "backup-demo-20261214-0300",
        userId: "user-platform-super",
        tenantId: null,
        createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
    ];
    const { page, pageSize } = queryPage(searchParams);
    return ok(paginate(rows, page, pageSize));
  }

  if (method === "GET") {
    return ok([]);
  }

  return mockWriteDisabled(pathname);
}

export function resolveMockDownload(
  path: string,
): MockDownloadResponse | undefined {
  const url = new URL(path, "http://mock.openmole.local");
  const pathname = url.pathname;

  const tenantExportMatch = pathname.match(
    /^\/admin\/v1\/tenants\/([^/]+)\/export$/,
  );
  if (tenantExportMatch) {
    const tenantId = decodeURIComponent(tenantExportMatch[1] ?? "tenant");
    const tenant = tenantState.find((item) => item.id === tenantId);
    const emptySection = {
      items: [],
      total: 0,
      returned: 0,
      truncated: false,
      skipped: false,
    };
    const bundle = {
      schemaVersion: "1.0",
      exportedAt: new Date().toISOString(),
      scope: {
        appId: String(tenant?.appId ?? "app-aurora"),
        tenantId,
        generatedBy: "mock-demo",
      },
      limits: { perSection: 200, maxPerSection: 500 },
      tenant: {
        id: tenantId,
        appId: String(tenant?.appId ?? "app-aurora"),
        name: String(tenant?.name ?? "演示租户"),
        tenantType: tenant?.tenantType ?? null,
        contactName: tenant?.contactName ?? null,
        phone: tenant?.phone ?? null,
        email: tenant?.email ?? null,
        industry: tenant?.industry ?? null,
        region: tenant?.region ?? null,
        status: String(tenant?.status ?? "active"),
        lifecycleStatus: String(tenant?.lifecycleStatus ?? tenant?.status ?? "active"),
        currentPlanId: null,
        subscriptionStatus: null,
        expiredAt: null,
        source: tenant?.source ?? null,
        remark: tenant?.remark ?? null,
        createdAt: String(tenant?.createdAt ?? new Date().toISOString()),
        updatedAt: String(tenant?.updatedAt ?? new Date().toISOString()),
        deletedAt: tenant?.deletedAt ?? null,
      },
      app: {
        id: String(tenant?.appId ?? "app-aurora"),
        name: "Aurora",
        appKey: "aurora",
        appType: "saas",
        domain: "aurora.example",
        status: "active",
        createdAt: new Date().toISOString(),
      },
      sections: {
        members: emptySection,
        subscriptions: emptySection,
        orders: emptySection,
        usage: emptySection,
        quotaBuckets: emptySection,
        wallet: emptySection,
        supportTickets: emptySection,
        announcements: emptySection,
        audits: emptySection,
      },
    };
    const safeId =
      tenantId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) || "tenant";
    return {
      blob: new Blob([JSON.stringify(bundle, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
      filename: `tenant-export-${safeId}.json`,
    };
  }

  if (pathname === "/admin/v1/orders/export") {
    const rows = [
      "订单号,租户,套餐,金额,币种,状态,创建时间",
      "OM202612140001,Acme 智造,Enterprise,19990,CNY,paid,2026-12-13T12:00:00.000Z",
      "OM202612130002,ByteFlow 科技,Growth,399,CNY,pending,2026-12-13T09:00:00.000Z",
    ];
    return {
      blob: new Blob([`\uFEFF${rows.join("\r\n")}`], {
        type: "text/csv;charset=utf-8",
      }),
      filename: "orders-demo.csv",
    };
  }

  const backupMatch = pathname.match(
    /^\/admin\/v1\/system\/backups\/([^/]+)\/download$/,
  );
  if (backupMatch) {
    const id = decodeURIComponent(backupMatch[1]);
    return {
      blob: new Blob(
        [
          `OpenMole mock backup archive\nbackupId=${id}\nThis file is deterministic demo content.\n`,
        ],
        { type: "application/gzip" },
      ),
      filename: `openmole-backup-${id}.tar.gz`,
    };
  }

  const mediaMatch = pathname.match(
    /^\/admin\/v1\/knowledge\/media-assets\/([^/]+)\/content$/,
  );
  if (mediaMatch) {
    const id = decodeURIComponent(mediaMatch[1]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><linearGradient id="g" x1="0" x2="1"><stop stop-color="#153c43"/><stop offset="1" stop-color="#1f6f6b"/></linearGradient></defs><rect width="960" height="540" fill="url(#g)"/><circle cx="760" cy="120" r="180" fill="#fff" opacity=".08"/><text x="72" y="250" fill="#fff" font-family="sans-serif" font-size="52" font-weight="700">OpenMole</text><text x="72" y="315" fill="#d7f5ee" font-family="sans-serif" font-size="26">Mock media asset · ${id}</text></svg>`;
    return {
      blob: new Blob([svg], { type: "image/svg+xml" }),
      filename: "openmole-media-preview.svg",
    };
  }

  return {
    blob: new Blob(["OpenMole mock download\n"], {
      type: "application/octet-stream",
    }),
    filename: "openmole-mock-download.bin",
  };
}
