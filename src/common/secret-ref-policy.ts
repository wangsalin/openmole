import { BadRequestException } from '@nestjs/common';

export type SecretRefScope = 'webhook' | 'payment';

export const MAX_SECRET_REF_LENGTH = 128;
export const WEBHOOK_SECRET_REF_PATTERN = /^WEBHOOK_[A-Z0-9_]+$/;
export const PAYMENT_SECRET_REF_PATTERN =
  /^(?:PAYMENT|STRIPE|WECHAT|ALIPAY)_[A-Z0-9_]+$/;

const RESERVED_SECRET_REFS = new Set([
  'JWT_SECRET',
  'DATABASE_URL',
  'AUTH_CONFIG_ENCRYPTION_KEY',
  'ENCRYPTION_KEY',
  'SESSION_SECRET',
  'COOKIE_SECRET',
  'REDIS_URL',
]);

const SECRET_REF_RULES: Record<
  SecretRefScope,
  { pattern: RegExp; message: string }
> = {
  webhook: {
    pattern: WEBHOOK_SECRET_REF_PATTERN,
    message: 'Webhook secretRef must use the WEBHOOK_ prefix',
  },
  payment: {
    pattern: PAYMENT_SECRET_REF_PATTERN,
    message:
      'Payment secretRef must use the PAYMENT_ prefix or an allowed provider prefix',
  },
};

export function isAllowedSecretRef(
  secretRef: string | null | undefined,
  scope: SecretRefScope,
) {
  const normalized = secretRef?.trim();
  if (
    !normalized ||
    normalized.length > MAX_SECRET_REF_LENGTH ||
    RESERVED_SECRET_REFS.has(normalized)
  ) {
    return false;
  }
  return SECRET_REF_RULES[scope].pattern.test(normalized);
}

export function assertAllowedSecretRef(
  secretRef: string | null | undefined,
  scope: SecretRefScope,
) {
  const normalized = secretRef?.trim();
  if (!normalized) return undefined;
  if (RESERVED_SECRET_REFS.has(normalized)) {
    throw new BadRequestException(
      `Secret reference ${normalized} is reserved`,
    );
  }
  if (
    normalized.length > MAX_SECRET_REF_LENGTH ||
    !SECRET_REF_RULES[scope].pattern.test(normalized)
  ) {
    throw new BadRequestException(SECRET_REF_RULES[scope].message);
  }
  return normalized;
}
