const SENSITIVE_AUDIT_KEY_FRAGMENTS = [
  'password',
  'secret',
  'token',
  'authorization',
  'rawpayload',
  'messages',
  'renderedprompt',
  'response',
  'rawoutput',
  'requestbody',
  'promptcontent',
  'output',
];

function normalizeAuditKey(key: string) {
  return key.replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function isSensitiveAuditKey(key: string) {
  const normalized = normalizeAuditKey(key);
  return SENSITIVE_AUDIT_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment),
  );
}

export function sanitizeAuditValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item));
  }
  if (!value || typeof value !== 'object') return value;

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isSensitiveAuditKey(key))
      .map(([key, item]) => [key, sanitizeAuditValue(item)]),
  );
}

export function sanitizeAuditRecord<
  T extends { before?: unknown; after?: unknown },
>(record: T): T {
  return {
    ...record,
    before: sanitizeAuditValue(record.before),
    after: sanitizeAuditValue(record.after),
  };
}
