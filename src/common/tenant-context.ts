import { ForbiddenException } from '@nestjs/common';
import {
  JwtMembership,
  JwtRole,
  RequestUser,
  TenantContext,
} from './types/authenticated-request';

function firstHeader(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function isSuperAdmin(user?: RequestUser) {
  return Boolean(
    user?.roles?.some(
      (role) =>
        role.roleKey === 'platform_super_admin' &&
        role.dataScope === 'platform' &&
        role.tenantId == null &&
        role.status !== 'disabled' &&
        role.status !== 'inactive' &&
        role.status !== 'archived' &&
        user.memberships?.some(
          (membership) =>
            membership.roleId === role.id &&
            membership.tenantId == null &&
            isValidRoleMembership(membership, role),
        ),
    ),
  );
}

function isAppScopeMembership(
  membership: JwtMembership,
  rolesById: Map<string, JwtRole>,
) {
  const role = rolesById.get(membership.roleId);
  return Boolean(
    role?.dataScope === 'app' &&
      role.tenantId === null &&
      role.appId === membership.appId &&
      isValidRoleMembership(membership, role),
  );
}

export function isPlatformRole(role?: JwtRole) {
  return Boolean(
    role &&
      (role.dataScope === 'platform' || role.roleKey.startsWith('platform_')) &&
      role.tenantId == null &&
      role.status !== 'disabled' &&
      role.status !== 'inactive' &&
      role.status !== 'archived',
  );
}

export function isPlatformStaff(user?: RequestUser) {
  return Boolean(
    user?.roles?.some(
      (role) =>
        isPlatformRole(role) &&
        user.memberships?.some(
          (membership) =>
            membership.roleId === role.id &&
            membership.tenantId == null &&
            isValidRoleMembership(membership, role),
        ),
    ),
  );
}

export function isValidRoleMembership(
  membership: JwtMembership,
  role?: JwtRole,
) {
  if (
    !role ||
    role.appId !== membership.appId ||
    role.status === 'disabled' ||
    role.status === 'inactive' ||
    role.status === 'archived'
  ) {
    return false;
  }
  if (role.tenantId === membership.tenantId) return true;
  return Boolean(
    membership.tenantId &&
      role.tenantId === null &&
      role.isBuiltin &&
      ['tenant_owner', 'tenant_admin', 'tenant_member', 'readonly'].includes(
        role.roleKey,
      ),
  );
}

export function resolveTenantContext(
  user: RequestUser,
  headers: Record<string, string | string[] | undefined>,
): TenantContext {
  const memberships = user.memberships ?? [];
  const roles = user.roles ?? [];
  const rolesById = new Map(roles.map((role) => [role.id, role]));
  const headerAppId = firstHeader(headers['x-app-id']);
  const headerTenantId = firstHeader(headers['x-tenant-id']);
  const activeContextMembership = memberships.some(
    (membership) =>
      membership.appId === user.activeContext?.appId &&
      membership.tenantId === (user.activeContext?.tenantId ?? null),
  );
  const activeContextAppId =
    activeContextMembership || isPlatformStaff(user)
      ? user.activeContext?.appId
      : undefined;
  const appId = headerAppId ?? activeContextAppId ?? memberships[0]?.appId;
  const membershipForApp = memberships.find(
    (membership) => membership.appId === appId,
  );
  const activeContextMatchesApp =
    activeContextAppId !== undefined && activeContextAppId === appId;
  const tenantId =
    headerTenantId !== undefined
      ? headerTenantId || null
      : activeContextMatchesApp
        ? user.activeContext?.tenantId ?? null
        : membershipForApp?.tenantId ?? null;
  const platform = isPlatformStaff(user);

  if (appId && !platform) {
    const matchingMemberships = memberships.filter(
      (membership) =>
        membership.appId === appId &&
        (membership.tenantId === tenantId ||
          (membership.tenantId === null &&
            isAppScopeMembership(membership, rolesById))) &&
        isValidRoleMembership(
          membership,
          rolesById.get(membership.roleId),
        ) &&
        (tenantId !== null || isAppScopeMembership(membership, rolesById)),
    );
    if (!matchingMemberships.length) {
      throw new ForbiddenException('Invalid tenant context');
    }

    return {
      appId,
      tenantId,
      userId: user.sub,
      isPlatform: false,
      isAppScope:
        tenantId === null &&
        matchingMemberships.some((membership) =>
          isAppScopeMembership(membership, rolesById),
        ),
      roleIds: matchingMemberships.map((membership) => membership.roleId),
    };
  }

  if (platform) {
    const platformMemberships = memberships.filter((membership) => {
      const role = rolesById.get(membership.roleId);
      return (
        membership.tenantId === null &&
        isPlatformRole(role) &&
        isValidRoleMembership(membership, role)
      );
    });
    const requestedAppId = headerAppId ?? activeContextAppId ?? appId;
    return {
      appId: requestedAppId,
      tenantId:
        headerTenantId !== undefined
          ? headerTenantId || null
          : activeContextAppId === requestedAppId
            ? user.activeContext?.tenantId ?? null
            : null,
      userId: user.sub,
      isPlatform: true,
      isSuperAdmin: isSuperAdmin(user),
      isAppScope: false,
      roleIds: platformMemberships.map((membership) => membership.roleId),
    };
  }

  const matchingMemberships = memberships.filter(
    (membership) =>
      membership.appId === appId &&
      membership.tenantId === tenantId &&
      isValidRoleMembership(membership, rolesById.get(membership.roleId)),
  );
  if (!matchingMemberships.length) {
    throw new ForbiddenException('Invalid tenant context');
  }
  return {
    appId,
    tenantId,
    userId: user.sub,
    isPlatform: false,
    isAppScope:
      tenantId === null &&
      matchingMemberships.some((membership) =>
        isAppScopeMembership(membership, rolesById),
      ),
    roleIds: matchingMemberships.map((membership) => membership.roleId),
  };
}
