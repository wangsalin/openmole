import { ActiveContext } from '../types';

export type StoragePurpose = 'media' | 'backup';
export type StorageProvider = 's3' | 'minio';
export type StorageCheckStatus = 'passed' | 'failed';

export interface ObjectStorageConfiguration {
  id: string;
  purpose: StoragePurpose;
  provider: StorageProvider | string;
  displayName: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  useSsl: boolean;
  pathStyle: boolean;
  accessKeyRef: string;
  secretKeyRef: string;
  accessKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  allowPrivateNetwork: boolean;
  enabled: boolean;
  lastCheckedAt?: string | null;
  lastCheckStatus?: StorageCheckStatus | string | null;
  lastCheckMessage?: string | null;
  lastCheckLatencyMs?: number | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectStorageListResponse {
  items: ObjectStorageConfiguration[];
  allowedPrivateHosts: string[];
}

export interface UpsertObjectStorageInput {
  provider: StorageProvider;
  displayName: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  useSsl: boolean;
  pathStyle: boolean;
  accessKeyRef: string;
  secretKeyRef: string;
  allowPrivateNetwork: boolean;
  enabled: boolean;
}

export interface ObjectStorageCheckResponse {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  message: string;
  checkedAt: string;
  configuration: ObjectStorageConfiguration;
}

export interface ObjectStorageHistoryEntry {
  id: string;
  action: string;
  userId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  createdAt: string;
}

export interface ObjectStorageHistoryResponse {
  items: ObjectStorageHistoryEntry[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export type StorageContext = ActiveContext;
