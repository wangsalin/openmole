function safeFilenamePart(value: string): string {
  const withoutControlCharacters = [...value]
    .filter((character) => character.charCodeAt(0) >= 32)
    .join('');
  return (
    withoutControlCharacters
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[.\s-]+|[.\s-]+$/g, '')
      .slice(0, 120) || 'tenant'
  );
}

export function resolveTenantExportFilename(
  disposition: string | undefined,
  tenantId: string,
  now = new Date(),
): string {
  const header = disposition?.trim() ?? '';
  const encodedMatch = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  let candidate = encodedMatch?.[1] ?? plainMatch?.[1] ?? '';
  if (encodedMatch?.[1]) {
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      candidate = '';
    }
  }
  const basename = candidate.split(/[\\/]/).pop()?.trim() ?? '';
  if (basename) {
    const normalized = safeFilenamePart(basename);
    if (normalized.toLowerCase().endsWith('.json')) return normalized;
    return `${normalized}.json`;
  }
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '');
  return `tenant-export-${safeFilenamePart(tenantId)}-${stamp}.json`;
}

export function triggerTenantExportDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
