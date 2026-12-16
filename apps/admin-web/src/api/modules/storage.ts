import { apiRequest } from '../../api';
import {
  ObjectStorageCheckResponse,
  ObjectStorageConfiguration,
  ObjectStorageHistoryResponse,
  ObjectStorageListResponse,
  StorageContext,
  StoragePurpose,
  UpsertObjectStorageInput,
} from '../../types/storage';

export function listObjectStorage(context?: StorageContext, signal?: AbortSignal) {
  return apiRequest<ObjectStorageListResponse>('/admin/v1/system/storage', {
    context,
    signal,
  });
}

export function upsertObjectStorage(
  purpose: StoragePurpose,
  input: UpsertObjectStorageInput,
  context?: StorageContext,
) {
  return apiRequest<ObjectStorageConfiguration>(
    `/admin/v1/system/storage/${encodeURIComponent(purpose)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function testObjectStorage(
  purpose: StoragePurpose,
  context?: StorageContext,
) {
  return apiRequest<ObjectStorageCheckResponse>(
    `/admin/v1/system/storage/${encodeURIComponent(purpose)}/test`,
    {
      method: 'POST',
      context,
    },
  );
}

export function listObjectStorageHistory(
  purpose?: StoragePurpose,
  page = 1,
  pageSize = 20,
  context?: StorageContext,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (purpose) params.set('purpose', purpose);
  return apiRequest<ObjectStorageHistoryResponse>(
    `/admin/v1/system/storage/history?${params.toString()}`,
    { context, signal },
  );
}
