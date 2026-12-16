import { ForbiddenException } from '@nestjs/common';
import { TenantContext } from './types/authenticated-request';

export interface TenantScopedInput {
  appId?: string | null;
  tenantId?: string | null;
}

export function tenantScopedQuery(
  query: TenantScopedInput,
  tenantContext?: TenantContext,
) {
  if (tenantContext?.isSuperAdmin) {
    const appOverride = query.appId !== undefined;
    const appId = appOverride
      ? query.appId ?? undefined
      : tenantContext.appId;
    const tenantId =
      query.tenantId !== undefined
        ? query.tenantId ?? undefined
        : appOverride && query.appId !== tenantContext.appId
          ? undefined
          : tenantContext.tenantId ?? undefined;
    return {
      appId,
      tenantId,
    };
  }
  if (!tenantContext?.appId) {
    throw new ForbiddenException('Tenant context is required');
  }
  if (
    !tenantContext.tenantId &&
    !tenantContext.isAppScope &&
    !tenantContext.isPlatform
  ) {
    throw new ForbiddenException('Tenant context is required');
  }
  if (tenantContext.isPlatform) {
    return {
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId ?? undefined,
    };
  }
  return {
    appId: tenantContext.appId,
    tenantId: tenantContext.isAppScope
      ? undefined
      : tenantContext.tenantId,
  };
}

export function assertTenantScopedAccess(
  entity: TenantScopedInput,
  tenantContext?: TenantContext,
  message = 'Resource is outside tenant context',
) {
  if (tenantContext?.isSuperAdmin) {
    return;
  }
  if (!tenantContext?.appId) {
    throw new ForbiddenException('Tenant context is required');
  }
  if (
    !tenantContext.tenantId &&
    !tenantContext.isAppScope &&
    !tenantContext.isPlatform
  ) {
    throw new ForbiddenException('Tenant context is required');
  }
  if (tenantContext.isPlatform) {
    if (entity.appId !== undefined && entity.appId !== tenantContext.appId) {
      throw new ForbiddenException(message);
    }
    if (
      tenantContext.tenantId &&
      entity.tenantId !== undefined &&
      (tenantContext.tenantId ?? null) !== entity.tenantId
    ) {
      throw new ForbiddenException(message);
    }
    return;
  }
  if (entity.appId !== tenantContext.appId) {
    throw new ForbiddenException(message);
  }
  if (tenantContext.isAppScope) return;
  if (
    entity.tenantId !== undefined &&
    (tenantContext.tenantId ?? null) !== entity.tenantId
  ) {
    throw new ForbiddenException(message);
  }
}

export function requireTenantWriteScope(tenantContext?: TenantContext) {
  if (!tenantContext?.appId || !tenantContext.tenantId) {
    throw new ForbiddenException('Tenant context is required');
  }
  return {
    appId: tenantContext.appId,
    tenantId: tenantContext.tenantId,
  };
}
