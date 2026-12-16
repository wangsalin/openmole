import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  AdminUser,
  UserDeleteResult,
  UserEmailVerificationResult,
  UserListResponse,
  UserRestoreResult,
} from '../../types/users';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listUsers(
  context: ActiveContext | undefined,
  filters: {
    page?: number;
    pageSize?: number;
    q?: string;
    status?: string;
    emailVerified?: 'true' | 'false';
    deleted?: 'active' | 'deleted' | 'all';
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  },
) {
  return apiRequest<UserListResponse>(
    `/admin/v1/users${queryString(filters)}`,
    { context },
  );
}

export function createUser(
  payload: Record<string, unknown>,
  context?: ActiveContext,
) {
  return apiRequest<AdminUser>('/admin/v1/users', {
    method: 'POST',
    body: JSON.stringify(payload),
    context,
  });
}

export function updateUser(
  id: string,
  payload: Record<string, unknown>,
  context?: ActiveContext,
) {
  return apiRequest<AdminUser>(`/admin/v1/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    context,
  });
}

export function deleteUser(
  id: string,
  reason: string,
  context?: ActiveContext,
) {
  return apiRequest<UserDeleteResult>(
    `/admin/v1/users/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      body: JSON.stringify({ reason }),
      context,
    },
  );
}

export function restoreUser(id: string, context?: ActiveContext) {
  return apiRequest<UserRestoreResult>(
    `/admin/v1/users/${encodeURIComponent(id)}/restore`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function resendUserEmailVerification(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<UserEmailVerificationResult>(
    `/admin/v1/users/${encodeURIComponent(id)}/email-verification`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}
