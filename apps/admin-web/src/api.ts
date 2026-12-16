import {
  ActiveContext,
  ApiErrorBody,
  AppMember,
  AppMembersResponse,
  AppMemberRole,
  AuthSession,
  AuthPermissionsResponse,
  ContextOption,
  CurrentUser,
  DashboardSummaryResponse,
  HealthReport,
  LoginResponse,
  MenuItem,
  ModulesListResponse,
  PaginatedListResponse,
  PlatformMember,
  PlatformMemberRole,
  PlatformMembersResponse,
  SupportComment,
  SupportTicket,
  TenantOverviewResponse,
  TenantSummaryCounts,
} from "./types";
import {
  isMockModeEnabled,
  isMockToken,
  MOCK_ROLE_OPTIONS,
} from "./mocks/mockMode";

const LEGACY_TOKEN_KEY = "openmole.admin.token";
const LEGACY_REFRESH_TOKEN_KEY = "openmole.admin.refresh-token";
export const AUTH_SESSION_EVENT = "openmole:auth-session";
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");
export const OPENMOLE_MOCK_MODE = isMockModeEnabled(
  import.meta.env.DEV,
  import.meta.env.PROD,
  import.meta.env.VITE_OPENMOLE_MOCK,
);
export { MOCK_ROLE_OPTIONS };

let accessToken: string | null = null;
let mockRefreshToken: string | null = null;

function clearLegacyStoredTokens() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LEGACY_TOKEN_KEY);
  window.localStorage.removeItem(LEGACY_REFRESH_TOKEN_KEY);
}

clearLegacyStoredTokens();

export class ApiError extends Error {
  status: number;
  body?: ApiErrorBody;

  constructor(status: number, body?: ApiErrorBody) {
    super(body?.message ?? `请求失败，状态码 ${status}`);
    this.status = status;
    this.body = body;
  }
}

export function getToken() {
  if (!accessToken) return null;
  if (OPENMOLE_MOCK_MODE !== isMockToken(accessToken)) {
    accessToken = null;
    mockRefreshToken = null;
    return null;
  }
  return accessToken;
}

export function setToken(token: string) {
  accessToken = token;
}

export function getRefreshToken() {
  return OPENMOLE_MOCK_MODE ? mockRefreshToken : null;
}

export function setSessionTokens(accessToken: string, refreshToken?: string) {
  setToken(accessToken);
  if (OPENMOLE_MOCK_MODE && refreshToken?.startsWith("mock-refresh:")) {
    mockRefreshToken = refreshToken;
  }
}

export function clearToken() {
  accessToken = null;
  mockRefreshToken = null;
  clearLegacyStoredTokens();
}

export type AuthSessionEventDetail =
  | { type: "refreshed"; session: AuthSession }
  | { type: "expired" };

function emitAuthSessionEvent(detail: AuthSessionEventDetail) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<AuthSessionEventDetail>(AUTH_SESSION_EVENT, { detail }),
    );
  }
}

let refreshPromise: Promise<AuthSession> | null = null;

export function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  const refreshToken = getRefreshToken();
  if (OPENMOLE_MOCK_MODE && !refreshToken) {
    clearToken();
    emitAuthSessionEvent({ type: "expired" });
    return Promise.reject(
      new ApiError(401, {
        code: "REFRESH_TOKEN_MISSING",
        message: "登录状态已过期，请重新登录",
      }),
    );
  }

  refreshPromise = apiRequest<AuthSession>("/auth/refresh", {
    method: "POST",
    body: JSON.stringify(refreshToken ? { refreshToken } : {}),
    token: "",
    skipAuthRefresh: true,
    credentials: "include",
  })
    .then((session) => {
      if (!session.accessToken || !session.refreshToken) {
        throw new ApiError(0, {
          code: "INVALID_REFRESH_RESPONSE",
          message: "续期响应缺少登录凭据",
        });
      }
      setSessionTokens(session.accessToken, session.refreshToken);
      emitAuthSessionEvent({ type: "refreshed", session });
      return session;
    })
    .catch((error) => {
      const invalidSession =
        error instanceof ApiError &&
        (error.status === 401 ||
          error.body?.code === "INVALID_REFRESH_RESPONSE");
      if (invalidSession) {
        clearToken();
        emitAuthSessionEvent({ type: "expired" });
      }
      throw error;
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & {
    token?: string;
    context?: ActiveContext;
    acceptBody?: (status: number, body: unknown) => boolean;
    skipAuthRefresh?: boolean;
  } = {},
) {
  const {
    token = getToken(),
    context,
    acceptBody,
    skipAuthRefresh,
    ...requestOptions
  } = options;
  const mockResponse = OPENMOLE_MOCK_MODE
    ? (await import("./mocks/mockApi")).resolveMockRequest(path, {
        method: requestOptions.method,
        body: requestOptions.body,
        token,
        context,
      })
    : undefined;
  if (mockResponse) {
    const requestId = mockResponse.headers?.["x-request-id"];
    const body = mockResponse.body as ApiErrorBody | T | undefined;
    const responseOk = mockResponse.status >= 200 && mockResponse.status < 300;
    if (!responseOk && !acceptBody?.(mockResponse.status, body)) {
      throw new ApiError(mockResponse.status, {
        requestId,
        ...(body as ApiErrorBody),
      });
    }
    if (body === undefined) {
      throw new ApiError(mockResponse.status, {
        requestId,
        code: "INVALID_RESPONSE",
        message: "Mock API 未返回 JSON",
      });
    }
    return body as T;
  }
  const headers = new Headers(requestOptions.headers);
  const isFormData =
    typeof FormData !== "undefined" && requestOptions.body instanceof FormData;
  if (!isFormData && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const clientRequestId = globalThis.crypto?.randomUUID?.();
  if (clientRequestId) headers.set("x-request-id", clientRequestId);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (context?.appId) headers.set("x-app-id", context.appId);
  if (context?.tenantId) headers.set("x-tenant-id", context.tenantId);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...requestOptions,
      credentials: requestOptions.credentials ?? "include",
      headers,
    });
  } catch (error) {
    if (requestOptions.signal?.aborted) throw error;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: error instanceof Error ? error.message : "Network error",
    });
  }
  const requestId = response.headers.get("x-request-id") ?? undefined;
  const body: ApiErrorBody | T | undefined = await response
    .json()
    .catch(() => undefined);

  if (
    response.status === 401 &&
    !skipAuthRefresh &&
    token &&
    token === getToken() &&
    (!OPENMOLE_MOCK_MODE || getRefreshToken())
  ) {
    await refreshAccessToken();
    return apiRequest<T>(path, {
      ...options,
      token: getToken() ?? undefined,
      skipAuthRefresh: true,
    });
  }
  if (!response.ok && !acceptBody?.(response.status, body)) {
    throw new ApiError(response.status, {
      requestId,
      ...(body as ApiErrorBody),
    });
  }
  if (body === undefined) {
    throw new ApiError(response.status, {
      requestId,
      code: "INVALID_RESPONSE",
      message: "API 未返回 JSON，请检查 API 地址或代理配置",
    });
  }
  return body as T;
}

export async function apiDownload(
  path: string,
  options: RequestInit & {
    token?: string;
    context?: ActiveContext;
    skipAuthRefresh?: boolean;
  } = {},
) {
  const {
    token = getToken(),
    context,
    skipAuthRefresh,
    ...requestOptions
  } = options;
  const mockDownload = OPENMOLE_MOCK_MODE
    ? (await import("./mocks/mockApi")).resolveMockDownload(path)
    : undefined;
  if (mockDownload) {
    return {
      blob: mockDownload.blob,
      filename: `attachment; filename="${mockDownload.filename}"`,
    };
  }
  const headers = new Headers(requestOptions.headers);
  headers.set("accept", "text/csv, application/octet-stream");
  const clientRequestId = globalThis.crypto?.randomUUID?.();
  if (clientRequestId) headers.set("x-request-id", clientRequestId);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (context?.appId) headers.set("x-app-id", context.appId);
  if (context?.tenantId) headers.set("x-tenant-id", context.tenantId);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...requestOptions,
      credentials: requestOptions.credentials ?? "include",
      headers,
    });
  } catch (error) {
    if (requestOptions.signal?.aborted) throw error;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: error instanceof Error ? error.message : "Network error",
    });
  }

  if (
    response.status === 401 &&
    !skipAuthRefresh &&
    token &&
    token === getToken() &&
    (!OPENMOLE_MOCK_MODE || getRefreshToken())
  ) {
    await refreshAccessToken();
    return apiDownload(path, {
      ...options,
      token: getToken() ?? undefined,
      skipAuthRefresh: true,
    });
  }
  if (!response.ok) {
    const requestId = response.headers.get("x-request-id") ?? undefined;
    const body = await response.json().catch(() => undefined);
    throw new ApiError(response.status, {
      requestId,
      ...(body as ApiErrorBody),
    });
  }

  const blob = await response.blob();
  if (!blob.size) {
    throw new ApiError(response.status, {
      code: "EMPTY_EXPORT",
      message: "导出文件为空，请稍后重试",
    });
  }

  return {
    blob,
    filename: response.headers.get("content-disposition") ?? undefined,
  };
}

export function login(identifier: string, password: string) {
  const normalized = identifier.trim();
  return apiRequest<LoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      identifier: normalized,
      ...(normalized.includes("@") ? { email: normalized } : {}),
      password,
    }),
  });
}

export function getOAuthStartUrl(provider: string) {
  return `${API_BASE_URL}/auth/oauth/${encodeURIComponent(provider)}/start`;
}

export function exchangeOAuthCode(code: string) {
  return apiRequest<LoginResponse>("/auth/oauth/exchange", {
    method: "POST",
    body: JSON.stringify({ code }),
    credentials: "include",
    token: "",
  });
}

export function loadContexts() {
  return apiRequest<ContextOption[]>("/auth/contexts");
}

export function loadCurrentUser() {
  return apiRequest<CurrentUser>("/auth/me");
}

export function switchContext(context: ActiveContext) {
  if (!context.appId) {
    throw new ApiError(400, {
      code: "INVALID_CONTEXT",
      message: "缺少应用上下文",
    });
  }

  return apiRequest<AuthSession>("/auth/switch-context", {
    method: "POST",
    body: JSON.stringify(
      context.tenantId
        ? { appId: context.appId, tenantId: context.tenantId }
        : { appId: context.appId },
    ),
  });
}

export function loadMenus(context?: ActiveContext) {
  return apiRequest<MenuItem[]>("/auth/menus", { context });
}

export function loadPermissions(context?: ActiveContext) {
  return apiRequest<AuthPermissionsResponse>("/auth/permissions", { context });
}

export function logout() {
  return apiRequest<{ ok: boolean }>("/auth/logout", { method: "POST" });
}

export async function listResource<T>(
  path: string,
  context?: { appId?: string; tenantId?: string | null },
  filters?: Record<string, string>,
  signal?: AbortSignal,
) {
  const response = await listResourcePage<T>(path, context, filters, signal);
  return response.items;
}

export async function listResourcePage<T>(
  path: string,
  context?: { appId?: string; tenantId?: string | null },
  filters?: Record<string, string>,
  signal?: AbortSignal,
): Promise<PaginatedListResponse<T>> {
  const query = new URLSearchParams(
    Object.entries(filters ?? {}).filter(([, value]) => value !== ""),
  ).toString();
  const response = await apiRequest<T[] | PaginatedListResponse<T>>(
    query ? `${path}?${query}` : path,
    { context, signal },
  );
  if (Array.isArray(response)) {
    const page = Number(filters?.page ?? 1);
    const pageSize = Number(filters?.pageSize ?? response.length);
    return {
      items: response,
      page,
      pageSize,
      total: (page - 1) * pageSize + response.length,
      hasMore: response.length === pageSize,
    };
  }
  return {
    ...response,
    items: Array.isArray(response.items) ? response.items : [],
  };
}

export function createResource<T>(
  path: string,
  payload: Record<string, unknown>,
  context?: { appId?: string; tenantId?: string | null },
) {
  return apiRequest<T>(path, {
    method: "POST",
    body: JSON.stringify(payload),
    context,
  });
}

export function updateResource<T>(
  path: string,
  payload: Record<string, unknown>,
  context?: { appId?: string; tenantId?: string | null },
) {
  return apiRequest<T>(path, {
    method: "PATCH",
    body: JSON.stringify(payload),
    context,
  });
}

export function replaceResource<T>(
  path: string,
  payload: Record<string, unknown>,
  context?: { appId?: string; tenantId?: string | null },
) {
  return apiRequest<T>(path, {
    method: "PUT",
    body: JSON.stringify(payload),
    context,
  });
}

export function runResourceAction<T>(
  path: string,
  context?: { appId?: string; tenantId?: string | null },
) {
  return apiRequest<T>(path, {
    method: "POST",
    context,
  });
}

export function getDashboard(context?: ActiveContext) {
  const query = new URLSearchParams();
  if (context?.appId) query.set("appId", context.appId);
  if (context?.tenantId) query.set("tenantId", context.tenantId);
  const path = "/admin/v1/dashboard/summary";
  return apiRequest<DashboardSummaryResponse>(
    query.size ? `${path}?${query}` : path,
    { context },
  );
}

export function getDashboardInsights(context?: ActiveContext) {
  const query = new URLSearchParams();
  if (context?.appId) query.set("appId", context.appId);
  if (context?.tenantId) query.set("tenantId", context.tenantId);
  const path = "/admin/v1/dashboard/insights";
  return apiRequest<Partial<DashboardSummaryResponse>>(
    query.size ? `${path}?${query}` : path,
    {
      context,
    },
  );
}

export async function listTenantsPage(
  context?: ActiveContext,
  filters?: Record<string, string>,
  signal?: AbortSignal,
): Promise<PaginatedListResponse<Record<string, unknown>>> {
  const query = new URLSearchParams(
    Object.entries(filters ?? {}).filter(([, value]) => value !== ""),
  ).toString();
  const data = await apiRequest<
    Record<string, unknown>[] | PaginatedListResponse<Record<string, unknown>>
  >(query ? `/admin/v1/tenants?${query}` : "/admin/v1/tenants", {
    context,
    signal,
  });
  if (Array.isArray(data)) {
    return { items: data };
  }
  return {
    items: Array.isArray(data.items) ? data.items : [],
    page: data.page,
    pageSize: data.pageSize,
    total: data.total,
    hasMore: data.hasMore,
    counts: data.counts,
  };
}

export function getTenantsSummary(context?: ActiveContext) {
  const query = new URLSearchParams();
  if (context?.appId) query.set("appId", context.appId);
  const path = "/admin/v1/tenants/summary";
  return apiRequest<TenantSummaryCounts>(
    query.size ? `${path}?${query}` : path,
    { context },
  );
}

export function getTenantOverview(tenantId: string, context?: ActiveContext) {
  return apiRequest<TenantOverviewResponse>(
    `/admin/v1/tenants/${tenantId}/overview`,
    {
      context,
    },
  );
}

export function downloadTenantExport(
  tenantId: string,
  context?: ActiveContext,
  limit?: number,
) {
  const query =
    limit && Number.isInteger(limit) && limit > 0
      ? `?limit=${encodeURIComponent(String(limit))}`
      : "";
  return apiDownload(
    `/admin/v1/tenants/${encodeURIComponent(tenantId)}/export${query}`,
    { context },
  );
}

export function transitionTenantLifecycle(
  tenantId: string,
  action: "suspend" | "restore" | "archive",
  reason: string,
  context?: ActiveContext,
) {
  return apiRequest<Record<string, unknown>>(
    `/admin/v1/tenants/${tenantId}/${action}`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
      context,
    },
  );
}

export async function listSupportTickets(
  context?: ActiveContext,
  filters?: Record<string, string>,
  signal?: AbortSignal,
): Promise<PaginatedListResponse<SupportTicket>> {
  const query = new URLSearchParams(
    Object.entries(filters ?? {}).filter(([, value]) => value !== ""),
  ).toString();
  const data = await apiRequest<
    SupportTicket[] | PaginatedListResponse<SupportTicket>
  >(
    query ? `/admin/v1/support/tickets?${query}` : "/admin/v1/support/tickets",
    { context, signal },
  );
  if (Array.isArray(data)) return { items: data };
  return {
    items: Array.isArray(data.items) ? data.items : [],
    page: data.page,
    pageSize: data.pageSize,
    total: data.total,
    hasMore: data.hasMore,
    counts: data.counts,
  };
}

export function getSupportTicket(ticketId: string, context?: ActiveContext) {
  return apiRequest<SupportTicket>(`/admin/v1/support/tickets/${ticketId}`, {
    context,
  });
}

export function createSupportTicket(
  payload: {
    title: string;
    description: string;
    category?: string;
    priority: string;
    tenantId?: string;
  },
  context?: ActiveContext,
) {
  return apiRequest<SupportTicket>("/admin/v1/support/tickets", {
    method: "POST",
    body: JSON.stringify(payload),
    context,
  });
}

export function transitionSupportTicket(
  ticketId: string,
  action: "assign" | "resolve" | "close" | "reopen",
  payload: Record<string, unknown>,
  context?: ActiveContext,
) {
  return apiRequest<SupportTicket>(
    `/admin/v1/support/tickets/${ticketId}/${action}`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function addSupportComment(
  ticketId: string,
  payload: { body: string; isInternal?: boolean },
  context?: ActiveContext,
) {
  return apiRequest<SupportComment>(
    `/admin/v1/support/tickets/${ticketId}/comments`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function listAppModules(appId: string, context?: ActiveContext) {
  return apiRequest<ModulesListResponse>(`/admin/v1/apps/${appId}/modules`, {
    context,
  });
}

export function toggleAppModule(
  appId: string,
  moduleId: string,
  enabled: boolean,
  context?: ActiveContext,
) {
  return apiRequest<{
    appId: string;
    tenantId: null;
    items: ModulesListResponse["items"];
  }>(`/admin/v1/apps/${appId}/modules/${moduleId}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
    context,
  });
}

export function listTenantModules(
  appId: string,
  tenantId: string,
  context?: ActiveContext,
) {
  return apiRequest<ModulesListResponse>(
    `/admin/v1/apps/${appId}/tenants/${tenantId}/modules`,
    { context },
  );
}

export function toggleTenantModule(
  appId: string,
  tenantId: string,
  moduleId: string,
  enabled: boolean,
  context?: ActiveContext,
) {
  return apiRequest<{
    appId: string;
    tenantId: string;
    items: ModulesListResponse["items"];
  }>(`/admin/v1/apps/${appId}/tenants/${tenantId}/modules/${moduleId}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
    context,
  });
}

export async function listAppMembers(
  appId: string,
  page: number,
  pageSize: number,
  context?: ActiveContext,
  signal?: AbortSignal,
): Promise<AppMembersResponse> {
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  const data = await apiRequest<AppMember[] | AppMembersResponse>(
    `/admin/v1/apps/${appId}/members?${query.toString()}`,
    { context, signal },
  );
  if (Array.isArray(data)) {
    return { items: data, page, pageSize };
  }
  return {
    items: Array.isArray(data.items) ? data.items : [],
    page: data.page,
    pageSize: data.pageSize,
    total: data.total,
    hasMore: data.hasMore,
  };
}

export async function listAppMemberRoles(
  appId: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const data = await apiRequest<AppMemberRole[] | { items?: AppMemberRole[] }>(
    `/admin/v1/apps/${appId}/member-roles`,
    { context, signal },
  );
  return Array.isArray(data) ? data : (data.items ?? []);
}

export function addAppMember(
  appId: string,
  payload: { email: string; roleId: string },
  context?: ActiveContext,
) {
  return apiRequest<AppMember>(`/admin/v1/apps/${appId}/members`, {
    method: "POST",
    body: JSON.stringify(payload),
    context,
  });
}

export function updateAppMember(
  appId: string,
  membershipId: string,
  payload: { status?: string; roleId?: string },
  context?: ActiveContext,
) {
  return apiRequest<AppMember>(
    `/admin/v1/apps/${appId}/members/${membershipId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
      context,
    },
  );
}

export async function listPlatformMembers(
  page: number,
  pageSize: number,
  status?: string,
  signal?: AbortSignal,
): Promise<PlatformMembersResponse> {
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (status) query.set("status", status);
  const data = await apiRequest<PlatformMember[] | PlatformMembersResponse>(
    `/admin/v1/platform/members?${query.toString()}`,
    { signal },
  );
  if (Array.isArray(data)) {
    return { items: data, page, pageSize };
  }
  return {
    items: Array.isArray(data.items) ? data.items : [],
    page: data.page,
    pageSize: data.pageSize,
    total: data.total,
    hasMore: data.hasMore,
    counts: data.counts,
  };
}

export async function listPlatformMemberRoles(signal?: AbortSignal) {
  const data = await apiRequest<
    PlatformMemberRole[] | { items?: PlatformMemberRole[] }
  >("/admin/v1/platform/member-roles", { signal });
  return Array.isArray(data) ? data : (data.items ?? []);
}

export function addPlatformMember(payload: { email: string; roleId: string }) {
  return apiRequest<PlatformMember>("/admin/v1/platform/members", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePlatformMember(
  membershipId: string,
  payload: { status?: string; roleId?: string },
) {
  return apiRequest<PlatformMember>(
    `/admin/v1/platform/members/${membershipId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

function isHealthReport(body: unknown): body is HealthReport {
  if (!body || typeof body !== "object") return false;
  const report = body as Partial<HealthReport>;
  if (
    (report.status !== "ok" && report.status !== "degraded") ||
    typeof report.timestamp !== "string" ||
    typeof report.latencyMs !== "number" ||
    !report.checks
  )
    return false;
  const checks = report.checks;
  return (["postgres", "redis", "minio"] as const).every((key) => {
    const check = checks[key];
    return (
      check &&
      (check.status === "ok" || check.status === "error") &&
      typeof check.latencyMs === "number"
    );
  });
}

export async function getHealth(signal?: AbortSignal) {
  const report = await apiRequest<unknown>("/health", {
    signal,
    acceptBody: (status, body) =>
      status === 503 && isHealthReport(body) && body.status === "degraded",
  });
  if (!isHealthReport(report)) {
    throw new ApiError(0, {
      code: "INVALID_RESPONSE",
      message: "无法读取服务健康状态",
    });
  }
  return report;
}
