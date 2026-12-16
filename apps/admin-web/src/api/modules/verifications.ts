import { apiDownload, apiRequest } from '../../api';
import {
  ReviewTenantVerificationInput,
  SubmitTenantVerificationInput,
  TenantVerification,
  TenantVerificationListQuery,
  TenantVerificationListResponse,
  VerificationMaterial,
  VerificationContext,
} from '../../types/verification';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listTenantVerifications(
  query: TenantVerificationListQuery,
  context?: VerificationContext,
  signal?: AbortSignal,
) {
  return apiRequest<TenantVerificationListResponse>(
    `/admin/v1/verifications${queryString({
      page: query.page,
      pageSize: query.pageSize,
      status: query.status,
      verificationType: query.verificationType,
      search: query.search,
    })}`,
    { context, signal },
  );
}

export function getTenantVerification(
  id: string,
  context?: VerificationContext,
  signal?: AbortSignal,
) {
  return apiRequest<TenantVerification>(
    `/admin/v1/verifications/${encodeURIComponent(id)}`,
    { context, signal },
  );
}

export function uploadVerificationMaterial(
  file: File,
  options: {
    tenantId?: string;
    name?: string;
    context?: VerificationContext;
  } = {},
) {
  const body = new FormData();
  body.set('file', file);
  if (options.tenantId?.trim()) body.set('tenantId', options.tenantId.trim());
  if (options.name?.trim()) body.set('name', options.name.trim());
  return apiRequest<VerificationMaterial>('/admin/v1/verifications/materials', {
    method: 'POST',
    body,
    context: options.context,
  });
}

export function getVerificationMaterialContent(
  verificationId: string,
  materialIndex: number,
  options: {
    download?: boolean;
    context?: VerificationContext;
    signal?: AbortSignal;
  } = {},
) {
  const query = options.download ? '?download=1' : '';
  return apiDownload(
    `/admin/v1/verifications/${encodeURIComponent(verificationId)}/materials/${encodeURIComponent(String(materialIndex))}/content${query}`,
    {
      context: options.context,
      signal: options.signal,
    },
  );
}

export function submitTenantVerification(
  input: SubmitTenantVerificationInput,
  context?: VerificationContext,
) {
  return apiRequest<TenantVerification>('/admin/v1/verifications', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateTenantVerification(
  id: string,
  input: Omit<SubmitTenantVerificationInput, 'tenantId'>,
  context?: VerificationContext,
) {
  return apiRequest<TenantVerification>(
    `/admin/v1/verifications/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function approveTenantVerification(
  id: string,
  input: ReviewTenantVerificationInput,
  context?: VerificationContext,
) {
  return apiRequest<TenantVerification>(
    `/admin/v1/verifications/${encodeURIComponent(id)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function rejectTenantVerification(
  id: string,
  input: Required<ReviewTenantVerificationInput>,
  context?: VerificationContext,
) {
  return apiRequest<TenantVerification>(
    `/admin/v1/verifications/${encodeURIComponent(id)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function withdrawTenantVerification(
  id: string,
  context?: VerificationContext,
) {
  return apiRequest<TenantVerification>(
    `/admin/v1/verifications/${encodeURIComponent(id)}/withdraw`,
    {
      method: 'POST',
      context,
    },
  );
}
