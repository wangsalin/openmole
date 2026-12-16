import { isAiModuleEnabled } from '../config/deployment-profile';

export type BuiltinModuleId =
  | 'core'
  | 'billing'
  | 'ai-center'
  | 'knowledge'
  | 'developer'
  | 'support';

export type ModuleCategory = 'core' | 'ai' | 'business';
export type ModuleProfileGuard = 'none' | 'ai';
export type ModuleDisabledReason =
  | 'profile_disabled'
  | 'app_disabled'
  | 'tenant_disabled'
  | 'dependency_disabled'
  | null;

export interface ModuleConfigReader {
  get(key: string): string | undefined;
}

export interface BuiltinModuleDefinition {
  id: BuiltinModuleId;
  name: string;
  version: string;
  description: string;
  category: ModuleCategory;
  dependencies: BuiltinModuleId[];
  menuKeys: string[];
  permissions: string[];
  defaultEnabled: boolean;
  canDisable: boolean;
  profileGuard: ModuleProfileGuard;
}

export interface ResolvedModuleState extends BuiltinModuleDefinition {
  profileEnabled: boolean;
  appOverride: boolean | null;
  tenantOverride: boolean | null;
  appEnabled: boolean;
  tenantEnabled: boolean;
  effectiveEnabled: boolean;
  disabledReason: ModuleDisabledReason;
}

export const BUILTIN_MODULES: readonly BuiltinModuleDefinition[] = [
  {
    id: 'core',
    name: 'Core Platform',
    version: '1.0.0',
    description: 'Auth, apps, tenancy, RBAC identity, tasks, settings, dictionaries, and audit logs.',
    category: 'core',
    dependencies: [],
    menuKeys: [
      'dashboard',
      'app-center',
      'tenancy',
      'tenancy.members',
      'tenancy.recovery',
      'tenancy.verifications',
      'identity',
      'identity.users',
      'identity.roles',
      'identity.permissions',
      'platform.members',
      'system',
      'system.settings',
      'system.dict',
      'system.auth',
      'system.sessions',
      'system.backups',
      'system.storage',
      'system.audit',
      'system.tasks',
      'notification.center',
      'notification.manage',
    ],
    permissions: [
      'app.read',
      'app.create',
      'app.update',
      'tenant.read',
      'tenant.create',
      'tenant.update',
      'tenant.export',
      'tenant.member.read',
      'tenant.member.create',
      'tenant.member.update',
      'tenant.member.disable',
      'tenant.verification.read',
      'tenant.verification.submit',
      'tenant.verification.review',
      'identity.user.read',
      'identity.user.create',
      'identity.user.update',
      'identity.user.delete',
      'identity.user.restore',
      'permission.role.read',
      'permission.role.create',
      'permission.role.update',
      'permission.permission.read',
      'permission.permission.create',
      'dashboard.read',
      'system.audit.read',
      'task.read',
      'system.setting.read',
      'system.setting.update',
      'system.dict.read',
      'system.dict.create',
      'auth.policy.read',
      'auth.policy.update',
      'auth.session.read',
      'auth.session.revoke',
      'system.backup.read',
      'system.backup.run',
      'system.backup.update',
      'system.storage.read',
      'system.storage.update',
      'system.storage.test',
      'notification.read',
      'notification.manage',
      'notification.publish',
    ],
    defaultEnabled: true,
    canDisable: false,
    profileGuard: 'none',
  },
  {
    id: 'billing',
    name: 'Billing & Usage',
    version: '1.0.0',
    description: 'Features, plans, subscriptions, orders, payments, and metered usage quotas.',
    category: 'business',
    dependencies: ['core'],
    menuKeys: [
      'billing',
      'billing.finance',
      'billing.orders',
      'billing.subscriptions',
      'billing.payments',
      'billing.providerCosts',
      'billing.wallets',
      'billing.pricing',
    ],
    permissions: [
      'billing.feature.read',
      'billing.feature.create',
      'billing.feature.update',
      'billing.plan.read',
      'billing.plan.create',
      'billing.plan.update',
      'billing.subscription.read',
      'billing.subscription.create',
      'billing.subscription.renew',
      'billing.order.read',
      'billing.order.create',
      'billing.order.pay',
      'billing.order.refund',
      'billing.payment.read',
      'billing.payment.update',
      'billing.provider_cost.read',
      'billing.provider_cost.update',
      'billing.provider_cost.review',
      'finance.wallet.read',
      'finance.wallet.adjust',
      'finance.recharge.read',
      'finance.recharge.update',
      'finance.pricing.read',
      'finance.pricing.update',
      'usage.ledger.read',
      'usage.ledger.create',
      'usage.quota.read',
      'usage.entitlement.check',
      'usage.operations.read',
      'usage.operations.cleanup',
    ],
    defaultEnabled: true,
    canDisable: true,
    profileGuard: 'none',
  },
  {
    id: 'ai-center',
    name: 'AI Center',
    version: '1.0.0',
    description: 'AI providers, models, routing policies, prompts, and call logs.',
    category: 'ai',
    dependencies: ['core'],
    menuKeys: [
      'ai-center',
      'ai.prompts',
      'ai.scenarios',
      'ai.workflows',
      'ai.monitor',
    ],
    permissions: [
      'ai.provider.read',
      'ai.provider.create',
      'ai.provider.update',
      'ai.model.read',
      'ai.model.create',
      'ai.model.update',
      'ai.route.read',
      'ai.route.create',
      'ai.route.update',
      'ai.call.read',
      'ai.call.retry',
      'ai.call.refund',
      'ai.call.reconcile',
      'ai.queue.read',
      'ai.prompt.read',
      'ai.prompt.update',
      'ai.prompt.test-run',
      'ai.prompt.create',
      'ai.prompt.version.create',
      'ai.prompt.publish',
      'ai.workflow.read',
      'ai.workflow.create',
      'ai.workflow.update',
      'ai.workflow.publish',
      'ai.workflow.test-run',
      'ai.scenario.read',
      'ai.scenario.create',
      'ai.scenario.update',
      'ai.scenario.publish',
      'ai.scenario.test-run',
    ],
    defaultEnabled: true,
    canDisable: true,
    profileGuard: 'ai',
  },
  {
    id: 'knowledge',
    name: 'Knowledge & RAG',
    version: '1.0.0',
    description: 'Knowledge bases, document ingestion, vector indexing, and RAG retrieval.',
    category: 'ai',
    dependencies: ['core', 'ai-center'],
    menuKeys: [
      'knowledge',
      'knowledge.rag',
      'knowledge.usage',
      'knowledge.files',
      'knowledge.public',
    ],
    permissions: [
      'knowledge.base.read',
      'knowledge.base.create',
      'knowledge.file.upload',
      'knowledge.file.delete',
      'knowledge.file.retry',
      'knowledge.index.rebuild',
      'knowledge.config.read',
      'knowledge.config.update',
      'knowledge.rag.test',
      'knowledge.file.read',
      'knowledge.chunk.read',
      'knowledge.integrity.read',
      'knowledge.analytics.read',
      'knowledge.public.read',
      'knowledge.public.update',
      'knowledge.public.publish',
      'knowledge.public.analytics.read',
    ],
    defaultEnabled: true,
    canDisable: true,
    profileGuard: 'ai',
  },
  {
    id: 'developer',
    name: 'Developer Platform',
    version: '1.0.0',
    description: 'Tenant API keys, webhook endpoints, and delivery retry logs.',
    category: 'business',
    dependencies: ['core'],
    menuKeys: ['developer'],
    permissions: [
      'developer.api_key.read',
      'developer.api_key.create',
      'developer.api_key.rotate',
      'developer.api_key.disable',
      'developer.webhook.read',
      'developer.webhook.create',
      'developer.webhook.update',
      'developer.webhook.delete',
      'developer.webhook.test',
      'developer.webhook.secret.rotate',
      'developer.webhook.delivery.read',
      'developer.webhook.delivery.retry',
    ],
    defaultEnabled: true,
    canDisable: true,
    profileGuard: 'none',
  },
  {
    id: 'support',
    name: 'Support Tickets',
    version: '1.0.0',
    description: 'Tenant-scoped support tickets, lifecycle workflows, assignments, and comments.',
    category: 'business',
    dependencies: ['core'],
    menuKeys: ['support'],
    permissions: [
      'support.ticket.read',
      'support.ticket.create',
      'support.ticket.assign',
      'support.ticket.update',
      'support.ticket.resolve',
      'support.ticket.close',
      'support.ticket.reopen',
      'support.comment.create',
      'support.module.manage',
    ],
    defaultEnabled: true,
    canDisable: true,
    profileGuard: 'none',
  },
];

const MODULES_BY_ID = new Map<string, BuiltinModuleDefinition>(
  BUILTIN_MODULES.map((mod) => [mod.id, mod]),
);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function getBuiltinModule(moduleId: string): BuiltinModuleDefinition | undefined {
  return MODULES_BY_ID.get(moduleId);
}

export function listBuiltinModules(): BuiltinModuleDefinition[] {
  return [...BUILTIN_MODULES];
}

export function isModuleAllowedByProfile(
  mod: BuiltinModuleDefinition,
  config: ModuleConfigReader,
): boolean {
  if (mod.profileGuard === 'ai') {
    return isAiModuleEnabled(config);
  }
  return true;
}

export function extractModuleOverrides(configValue: unknown): Partial<Record<BuiltinModuleId, boolean>> {
  if (!isPlainObject(configValue) || !isPlainObject(configValue.modules)) {
    return {};
  }
  const result: Partial<Record<BuiltinModuleId, boolean>> = {};
  for (const [key, value] of Object.entries(configValue.modules)) {
    if (MODULES_BY_ID.has(key) && typeof value === 'boolean') {
      result[key as BuiltinModuleId] = value;
    }
  }
  return result;
}

export function mergeModuleOverrideConfig(
  existingConfig: unknown,
  moduleId: BuiltinModuleId,
  enabled: boolean,
): Record<string, unknown> {
  const baseConfig = isPlainObject(existingConfig) ? { ...existingConfig } : {};
  const existingModules = isPlainObject(baseConfig.modules)
    ? { ...baseConfig.modules }
    : {};
  return {
    ...baseConfig,
    modules: {
      ...existingModules,
      [moduleId]: enabled,
    },
  };
}

export function resolveModulesState(options: {
  config: ModuleConfigReader;
  appConfig?: unknown;
  tenantConfig?: unknown;
  hasTenantScope?: boolean;
}): ResolvedModuleState[] {
  const appOverrides = extractModuleOverrides(options.appConfig);
  const tenantOverrides = extractModuleOverrides(options.tenantConfig);
  const resolvedById = new Map<BuiltinModuleId, ResolvedModuleState>();

  for (const mod of BUILTIN_MODULES) {
    const profileEnabled = isModuleAllowedByProfile(mod, options.config);
    const appOverride = mod.canDisable ? (appOverrides[mod.id] ?? null) : null;
    const tenantOverride =
      mod.canDisable && options.hasTenantScope ? (tenantOverrides[mod.id] ?? null) : null;

    let appEnabled = true;
    let tenantEnabled = true;
    let disabledReason: ModuleDisabledReason = null;

    if (!profileEnabled) {
      appEnabled = false;
      tenantEnabled = false;
      disabledReason = 'profile_disabled';
    } else if (mod.canDisable) {
      const appDesired = appOverride ?? mod.defaultEnabled;
      if (!appDesired) {
        appEnabled = false;
        tenantEnabled = false;
        disabledReason = 'app_disabled';
      } else if (options.hasTenantScope && tenantOverride === false) {
        appEnabled = true;
        tenantEnabled = false;
        disabledReason = 'tenant_disabled';
      }
    }

    resolvedById.set(mod.id, {
      ...mod,
      profileEnabled,
      appOverride,
      tenantOverride,
      appEnabled,
      tenantEnabled,
      effectiveEnabled: options.hasTenantScope ? tenantEnabled : appEnabled,
      disabledReason,
    });
  }

  // Enforce dependency chain cleanly in topological passes
  let changed = true;
  while (changed) {
    changed = false;
    for (const mod of BUILTIN_MODULES) {
      const state = resolvedById.get(mod.id)!;
      if (!state.canDisable) continue;

      const missingAppDep = mod.dependencies.some(
        (depId) => !resolvedById.get(depId)?.appEnabled,
      );
      if (missingAppDep && state.appEnabled) {
        state.appEnabled = false;
        state.tenantEnabled = false;
        state.effectiveEnabled = false;
        state.disabledReason = state.disabledReason ?? 'dependency_disabled';
        changed = true;
      }

      const missingTenantDep = mod.dependencies.some(
        (depId) => !resolvedById.get(depId)?.tenantEnabled,
      );
      if (missingTenantDep && state.tenantEnabled) {
        state.tenantEnabled = false;
        state.effectiveEnabled = false;
        state.disabledReason = state.disabledReason ?? 'dependency_disabled';
        changed = true;
      }
    }
  }

  return BUILTIN_MODULES.map((mod) => resolvedById.get(mod.id)!);
}

export function findDependentModules(
  moduleId: BuiltinModuleId,
  resolvedModules: ResolvedModuleState[],
  level: 'app' | 'tenant',
): ResolvedModuleState[] {
  return resolvedModules.filter(
    (mod) =>
      mod.id !== moduleId &&
      mod.dependencies.includes(moduleId) &&
      (level === 'app' ? mod.appEnabled : mod.tenantEnabled),
  );
}

export function findModuleIdForMenuKey(
  menuKey: string,
): BuiltinModuleId | null {
  const exact = BUILTIN_MODULES.find((mod) => mod.menuKeys.includes(menuKey));
  if (exact) {
    return exact.id;
  }

  const prefixMatches = BUILTIN_MODULES.filter((mod) =>
    mod.menuKeys.some((key) => menuKey.startsWith(`${key}.`)),
  );
  if (!prefixMatches.length) {
    return null;
  }

  return prefixMatches.reduce((selected, candidate) => {
    const selectedLength = Math.max(
      ...selected.menuKeys
        .filter((key) => menuKey.startsWith(`${key}.`))
        .map((key) => key.length),
    );
    const candidateLength = Math.max(
      ...candidate.menuKeys
        .filter((key) => menuKey.startsWith(`${key}.`))
        .map((key) => key.length),
    );
    return candidateLength > selectedLength ? candidate : selected;
  }).id;
}

export function isMenuVisibleForEnabledModules(
  menuKey: string,
  resolvedModules: ResolvedModuleState[],
): boolean {
  const moduleId = findModuleIdForMenuKey(menuKey);
  if (!moduleId) {
    return true;
  }
  const matchedModule = resolvedModules.find((mod) => mod.id === moduleId);
  if (!matchedModule) {
    return false;
  }
  return matchedModule.effectiveEnabled;
}
