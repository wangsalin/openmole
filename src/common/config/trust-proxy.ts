export type TrustProxySetting = boolean | number | string | string[];

export function resolveTrustProxySetting(
  value?: string,
): TrustProxySetting {
  const normalized = value?.trim();
  if (!normalized) return false;

  const lowered = normalized.toLowerCase();
  if (['false', '0', 'off', 'none'].includes(lowered)) return false;
  if (['true', '1', 'on'].includes(lowered)) return true;
  if (/^\d+$/.test(normalized)) return Number(normalized);

  const entries = normalized
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.length === 1 ? entries[0] : entries;
}
