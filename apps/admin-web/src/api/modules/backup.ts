import { apiDownload, apiRequest } from '../../api';
import {
  BackupContext,
  BackupDrillListQuery,
  BackupDrillListResponse,
  BackupPolicy,
  BackupRun,
  BackupRunListQuery,
  BackupRunListResponse,
  RecordBackupDrillInput,
  TriggerBackupInput,
  UpdateBackupPolicyInput,
} from '../../types/backup';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function getBackupPolicy(context?: BackupContext, signal?: AbortSignal) {
  return apiRequest<BackupPolicy>('/admin/v1/system/backups/policy', {
    context,
    signal,
  });
}

export function updateBackupPolicy(
  input: UpdateBackupPolicyInput,
  context?: BackupContext,
) {
  return apiRequest<BackupPolicy>('/admin/v1/system/backups/policy', {
    method: 'PATCH',
    body: JSON.stringify(input),
    context,
  });
}

export function listBackupRuns(
  query: BackupRunListQuery,
  context?: BackupContext,
  signal?: AbortSignal,
) {
  return apiRequest<BackupRunListResponse>(
    `/admin/v1/system/backups${queryString({
      status: query.status,
      trigger: query.trigger,
      search: query.search,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { context, signal },
  );
}

export function triggerBackup(
  input: TriggerBackupInput,
  context?: BackupContext,
) {
  return apiRequest<BackupRun>('/admin/v1/system/backups', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function getBackupRun(
  id: string,
  context?: BackupContext,
  signal?: AbortSignal,
) {
  return apiRequest<BackupRun>(
    `/admin/v1/system/backups/${encodeURIComponent(id)}`,
    { context, signal },
  );
}

export function verifyBackupRun(id: string, context?: BackupContext) {
  return apiRequest<BackupRun>(
    `/admin/v1/system/backups/${encodeURIComponent(id)}/verify`,
    { method: 'POST', context },
  );
}

export async function downloadBackupRun(
  id: string,
  context?: BackupContext,
) {
  const result = await apiDownload(
    `/admin/v1/system/backups/${encodeURIComponent(id)}/download`,
    { context },
  );
  return {
    ...result,
    filename:
      parseContentDispositionFilename(result.filename) ??
      `openmole-backup-${id}.tar.gz`,
  };
}

export function listBackupDrills(
  query: BackupDrillListQuery,
  context?: BackupContext,
  signal?: AbortSignal,
) {
  return apiRequest<BackupDrillListResponse>(
    `/admin/v1/system/backups/drills${queryString({
      backupRunId: query.backupRunId,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { context, signal },
  );
}

export function listRunDrills(
  runId: string,
  query: BackupDrillListQuery,
  context?: BackupContext,
  signal?: AbortSignal,
) {
  return apiRequest<BackupDrillListResponse>(
    `/admin/v1/system/backups/${encodeURIComponent(runId)}/drills${queryString({
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
    { context, signal },
  );
}

export function recordBackupDrill(
  runId: string,
  input: RecordBackupDrillInput,
  context?: BackupContext,
) {
  return apiRequest(
    `/admin/v1/system/backups/${encodeURIComponent(runId)}/drills`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}

function parseContentDispositionFilename(header?: string) {
  if (!header) return undefined;
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.replace(/^"|"$/g, ''));
    } catch {
      return encoded.replace(/^"|"$/g, '');
    }
  }
  return header.match(/filename="?([^";]+)"?/i)?.[1];
}
