import { apiRequest } from '../../api';
import {
  AdminSession,
  AuthAdminContext,
  AuthPolicy,
  RevokeAllSessionsPayload,
  SessionListFilters,
  SessionListResponse,
  UpdateAuthPolicyPayload,
} from '../../types/auth-admin';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function getAuthPolicy(context?: AuthAdminContext) {
  return apiRequest<AuthPolicy>('/admin/v1/system/auth-policy', { context });
}

export function updateAuthPolicy(payload: UpdateAuthPolicyPayload, context?: AuthAdminContext) {
  return apiRequest<AuthPolicy>('/admin/v1/system/auth-policy', {
    method: 'PATCH',
    body: JSON.stringify(payload),
    context,
  });
}

export function listSessions(context?: AuthAdminContext, filters: SessionListFilters = {}) {
  return apiRequest<SessionListResponse>(
    `/admin/v1/system/sessions${queryString({
      appId: filters.appId,
      tenantId: filters.tenantId,
      userId: filters.userId,
      status: filters.status,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
    { context },
  );
}

export function revokeSession(id: string, context?: AuthAdminContext) {
  return apiRequest<AdminSession>(`/admin/v1/system/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    context,
  });
}

export function revokeAllSessions(
  payload: RevokeAllSessionsPayload,
  context?: AuthAdminContext,
) {
  return apiRequest<{ ok: boolean; revokedCount: number }>(
    '/admin/v1/system/sessions/revoke-all',
    {
      method: 'POST',
      body: JSON.stringify(payload),
      context,
    },
  );
}
