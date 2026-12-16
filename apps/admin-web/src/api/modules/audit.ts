import { ActiveContext } from '../../types';
import { apiDownload } from '../../api';

export interface AuditExportQuery {
  action?: string;
  resource?: string;
  userId?: string;
  from?: string;
  to?: string;
  appId?: string;
  tenantId?: string;
  sortBy?: string;
  sortOrder?: string;
  limit?: number;
}

export interface AuditExportResult {
  blob: Blob;
  filename: string;
}

function filenameFromDisposition(disposition?: string) {
  if (!disposition) return undefined;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim());
    } catch {
      return encoded.trim();
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1]?.trim();
}

export async function exportAuditLogs(
  query: AuditExportQuery,
  context?: ActiveContext,
): Promise<AuditExportResult> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const suffix = params.size ? `?${params.toString()}` : '';
  const result = await apiDownload(`/admin/v1/audit-logs/export${suffix}`, {
    context,
  });
  return {
    blob: result.blob,
    filename:
      filenameFromDisposition(result.filename) ??
      `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
  };
}
