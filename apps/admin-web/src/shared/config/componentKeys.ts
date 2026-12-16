export const registeredComponentKeys = [
  'overview',
  'apps',
  'notifications',
  'notifications-manage',
  'tenants',
  'tenant-recovery',
  'verifications',
  'users',
  'users-recovery',
  'roles',
  'permissions',
  'platform-members',
  'finance-overview',
  'plans',
  'pricing-studio',
  'wallets',
  'orders',
  'subscriptions',
  'payment-channels',
  'provider-costs',
  'ai-center',
  'prompts',
  'scenarios',
  'workflow-studio',
  'ai-monitor',
  'knowledge-bases',
  'rag-config',
  'knowledge-usage',
  'knowledge-files',
  'public-knowledge',
  'developer',
  'support',
  'site-settings',
  'dictionary',
  'auth-policy',
  'sessions',
  'backups',
  'storage',
  'tasks',
  'audit',
  'security',
] as const;

export type RegisteredComponentKey =
  (typeof registeredComponentKeys)[number];

const registeredComponentKeySet = new Set<string>(
  registeredComponentKeys,
);

export function isRegisteredComponentKey(
  componentKey?: string | null,
): componentKey is RegisteredComponentKey {
  return Boolean(
    componentKey && registeredComponentKeySet.has(componentKey),
  );
}
