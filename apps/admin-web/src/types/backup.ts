import { ActiveContext } from '../types';

export type BackupRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type BackupTrigger = 'manual' | 'schedule';
export type BackupTargetMode = 'local' | 'object-storage';
export type BackupRemoteUploadStatus =
  | 'pending'
  | 'skipped'
  | 'succeeded'
  | 'failed';
export type BackupVerificationStatus = 'pending' | 'passed' | 'failed';
export type BackupDrillStatus = 'passed' | 'failed';
export type BackupDrillStageStatus = 'passed' | 'failed' | 'skipped';
export type BackupDrillStageKey =
  | 'temporary_write'
  | 'read_back'
  | 'checksum'
  | 'target_database'
  | 'restore_data';

export interface BackupPolicy {
  id?: string;
  singletonKey?: string;
  enabled: boolean;
  targetMode: BackupTargetMode | string;
  intervalHours: number;
  retentionCount: number;
  includeDatabase: boolean;
  includeObjects: boolean;
  objectPrefix?: string | null;
  lastScheduledAt?: string | null;
  nextRunAt?: string | null;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateBackupPolicyInput {
  enabled?: boolean;
  targetMode?: BackupTargetMode;
  intervalHours?: number;
  retentionCount?: number;
  includeDatabase?: boolean;
  includeObjects?: boolean;
  objectPrefix?: string;
}

export interface BackupRun {
  id: string;
  trigger: BackupTrigger | string;
  status: BackupRunStatus | string;
  target: string;
  remoteUploadStatus: BackupRemoteUploadStatus | string;
  remoteObjectKey?: string | null;
  remoteUploadedAt?: string | null;
  remoteUploadError?: string | null;
  remoteDeletedAt?: string | null;
  remoteStorageSnapshot?: Record<string, unknown> | null;
  includeDatabase: boolean;
  includeObjects: boolean;
  objectPrefix?: string | null;
  requestedBy?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  archiveFileName?: string | null;
  archivePath?: string | null;
  sizeBytes?: number | null;
  sha256?: string | null;
  objectCount?: number | null;
  errorMessage?: string | null;
  verificationStatus: BackupVerificationStatus | string;
  verificationMessage?: string | null;
  verificationDetails?: unknown;
  verifiedAt?: string | null;
  retentionExpiresAt?: string | null;
  archiveDeletedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  downloadAvailable: boolean;
}

export interface BackupRunListQuery {
  status?: string;
  trigger?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface BackupRunListResponse {
  items: BackupRun[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface TriggerBackupInput {
  includeDatabase?: boolean;
  includeObjects?: boolean;
}

export interface BackupDrillStage {
  key: BackupDrillStageKey | string;
  status: BackupDrillStageStatus | string;
  message?: string;
  durationMs?: number;
}

export interface BackupDrill {
  id: string;
  backupRunId: string;
  status: BackupDrillStatus | string;
  target: string;
  reportSha256: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  stages: BackupDrillStage[];
  notes?: string | null;
  performedBy?: string | null;
  createdAt: string;
}

export interface BackupDrillListQuery {
  backupRunId?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface BackupDrillListResponse {
  items: BackupDrill[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface RecordBackupDrillInput {
  status: BackupDrillStatus;
  target: string;
  reportSha256: string;
  startedAt: string;
  finishedAt: string;
  stages: BackupDrillStage[];
  notes?: string;
}

export type BackupContext = ActiveContext;
