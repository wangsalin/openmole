import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Menu, User } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import {
  BuiltinModuleId,
  findModuleIdForMenuKey,
  isMenuVisibleForEnabledModules,
  resolveModulesState,
} from '../../common/modules/module-registry';
import { ModuleRegistryService } from '../../common/modules/module-registry.service';
import {
  AuthenticatedRequest,
  JwtMembership,
  JwtRole,
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import {
  isPlatformStaff,
  isSuperAdmin,
  isValidRoleMembership,
} from '../../common/tenant-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { SwitchContextDto } from './dto/switch-context.dto';
import { AuthPolicyService } from './auth-policy.service';
import { MfaService } from './mfa.service';

type MenuManifestNode = Menu & {
  children: MenuManifestNode[];
  moduleId: BuiltinModuleId | null;
};

export function createRefreshToken() {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(refreshToken: string) {
  return createHash('sha256').update(refreshToken).digest('hex');
}

type LoginIdentity =
  | { type: 'email'; value: string }
  | { type: 'phone'; normalized: string; candidates: string[] };

const PHONE_FORMATTING_PATTERN = /^\+?[0-9][0-9\s().-]*$/;

export function normalizeLoginPhone(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.includes('@')) return null;
  if (!PHONE_FORMATTING_PATTERN.test(trimmed)) return null;
  let compact = trimmed.replace(/[\s().-]/g, '');
  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }
  const digits = compact.replace(/^\+/, '');
  if (!/^\d{7,15}$/.test(digits)) return null;
  return compact.startsWith('+') ? `+${digits}` : digits;
}

export function phoneLookupCandidates(input: string): string[] {
  const normalized = normalizeLoginPhone(input);
  if (!normalized) return [];
  const candidates = new Set<string>([input.trim(), normalized]);
  const digits = normalized.startsWith('+')
    ? normalized.slice(1)
    : normalized;
  candidates.add(digits);
  if (normalized.startsWith('+')) {
    candidates.add(`00${digits}`);
  }
  if (digits.startsWith('86') && digits.length === 13) {
    const local = digits.slice(2);
    if (/^1\d{10}$/.test(local)) {
      candidates.add(local);
      candidates.add(`00${digits}`);
    }
  } else if (/^1\d{10}$/.test(digits)) {
    candidates.add(`86${digits}`);
    candidates.add(`+86${digits}`);
    candidates.add(`0086${digits}`);
  }
  return [...candidates];
}

export function resolveLoginIdentifier(
  input: Pick<LoginDto, 'email' | 'identifier'>,
): LoginIdentity | null {
  const raw = (input.identifier ?? input.email ?? '').trim();
  if (!raw) return null;
  if (raw.includes('@')) {
    return { type: 'email', value: raw };
  }
  const normalized = normalizeLoginPhone(raw);
  if (!normalized) return null;
  return {
    type: 'phone',
    normalized,
    candidates: phoneLookupCandidates(raw),
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly authPolicy: AuthPolicyService,
    @Optional() private readonly moduleRegistry?: ModuleRegistryService,
    @Optional() private readonly mfa?: MfaService,
  ) {}

  async login(dto: LoginDto, request?: AuthenticatedRequest) {
    const identity = resolveLoginIdentifier(dto);
    if (!identity) {
      throw new BadRequestException('Email or phone number is required');
    }
    const auditIdentity = this.loginAuditIdentity(identity);
    const policy = await this.authPolicy.getStoredPolicy();
    if (!policy.emailPasswordEnabled) {
      await this.writeAuthEvent('auth.login.failed', request, {
        ...auditIdentity,
        reason: 'password_login_disabled',
      });
      throw new UnauthorizedException('Password login is disabled');
    }
    const users = await this.findUsersByIdentifier(identity);
    const user = users.length === 1 ? users[0] : null;

    if (!user || user.status !== 'active' || user.deletedAt) {
      await this.writeAuthEvent('auth.login.failed', request, {
        ...this.loginAuditIdentity(identity, user?.email),
        reason:
          users.length > 1
            ? 'ambiguous_identifier'
            : 'user_not_found_or_inactive',
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.writeAuthEvent('auth.login.failed', request, {
        ...this.loginAuditIdentity(identity, user.email),
        userId: user.id,
        reason: 'account_locked',
      });
      throw new UnauthorizedException(
        'Account is temporarily locked. Try again later',
      );
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      await this.recordFailedLogin(user, policy.loginLockoutThreshold, policy.loginLockoutMinutes);
      await this.writeAuthEvent('auth.login.failed', request, {
        ...this.loginAuditIdentity(identity, user.email),
        userId: user.id,
        reason: 'invalid_password',
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) {
      await this.writeAuthEvent('auth.login.failed', request, {
        ...this.loginAuditIdentity(identity, user.email),
        userId: user.id,
        reason: 'mfa_locked',
      });
      throw new UnauthorizedException(
        'Multi-factor authentication is temporarily locked',
      );
    }

    const result = await this.continueAuthentication(user.id, request, policy);
    if ('accessToken' in result) {
      await this.writeAuthEvent('auth.login.succeeded', request, {
        userId: user.id,
        email: user.email,
        identifierType: identity.type,
        appId: result.activeContext?.appId,
        tenantId: result.activeContext?.tenantId,
      });
    } else {
      await this.writeAuthEvent('auth.login.mfa_required', request, {
        userId: user.id,
        email: user.email,
        identifierType: identity.type,
        reason: result.enrollmentRequired ? 'mfa_enrollment' : 'mfa_verification',
      });
    }
    return result;
  }

  async issueOAuthSession(
    userId: string,
    request?: AuthenticatedRequest,
  ) {
    return this.continueAuthentication(userId, request);
  }

  async refresh(refreshToken: string, request?: AuthenticatedRequest) {
    const tokenHash = hashRefreshToken(refreshToken);
    const now = new Date();
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
    });
    if (!session) {
      const reusedSession = await this.prisma.userSession.findFirst({
        where: { previousRefreshTokenHash: tokenHash },
      });
      if (reusedSession) {
        await this.revokeRefreshTokenFamily(
          reusedSession,
          request,
          'refresh_token_reuse',
        );
      } else {
        await this.writeAuthEvent('auth.refresh.failed', request, {
          reason: 'invalid_refresh_token',
        });
      }
      throw new UnauthorizedException('Refresh token is invalid or expired');
    }

    if (
      session.revokedAt ||
      session.expiresAt <= now ||
      !session.refreshExpiresAt ||
      session.refreshExpiresAt <= now
    ) {
      await this.writeAuthEvent('auth.refresh.failed', request, {
        userId: session.userId,
        appId: session.appId ?? undefined,
        tenantId: session.tenantId,
        reason: 'session_expired_or_revoked',
      });
      throw new UnauthorizedException('Refresh token is invalid or expired');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: session.userId },
    });
    if (
      !user ||
      user.status !== 'active' ||
      user.deletedAt ||
      user.authVersion !== session.authVersion
    ) {
      await this.revokeSession(session.id, 'session_stale');
      await this.writeAuthEvent('auth.refresh.failed', request, {
        userId: session.userId,
        appId: session.appId ?? undefined,
        tenantId: session.tenantId,
        reason: 'session_stale',
      });
      throw new UnauthorizedException('Refresh token is invalid or expired');
    }

    const { memberships, roles } = await this.loadActiveMemberships(user.id);
    const activeContext =
      session.appId === null
        ? undefined
        : {
            appId: session.appId,
            tenantId: session.tenantId,
          };
    const contextIsActive = await this.isActiveContextAvailable(
      activeContext,
      memberships,
      roles,
    );
    if (!contextIsActive) {
      await this.revokeSession(session.id, 'context_unavailable');
      await this.writeAuthEvent('auth.refresh.failed', request, {
        userId: session.userId,
        appId: session.appId ?? undefined,
        tenantId: session.tenantId,
        reason: 'context_unavailable',
      });
      throw new UnauthorizedException('Session context is no longer available');
    }

    const nextRefreshToken = createRefreshToken();
    const nextRefreshTokenHash = hashRefreshToken(nextRefreshToken);
    const accessTokenExpiresAt = this.accessTokenExpiry(session.expiresAt);
    const accessToken = await this.signAccessToken(
      {
        sub: user.id,
        email: user.email,
        displayName: user.displayName,
        memberships,
        roles,
        activeContext,
        authVersion: user.authVersion,
      },
      session.id,
      accessTokenExpiresAt,
    );
    const rotated = await this.prisma.userSession.updateMany({
      where: {
        id: session.id,
        userId: session.userId,
        refreshTokenHash: tokenHash,
        revokedAt: null,
        refreshExpiresAt: { gt: now },
      },
      data: {
        previousRefreshTokenHash: tokenHash,
        refreshTokenHash: nextRefreshTokenHash,
        refreshRotatedAt: now,
        lastSeenAt: now,
      },
    });
    if (rotated.count !== 1) {
      await this.revokeRefreshTokenFamily(
        session,
        request,
        'refresh_token_race',
      );
      throw new UnauthorizedException('Refresh token has already been used');
    }

    await this.writeAuthEvent('auth.refresh.succeeded', request, {
      userId: user.id,
      email: user.email,
      appId: activeContext?.appId,
      tenantId: activeContext?.tenantId,
    });
    return {
      accessToken,
      refreshToken: nextRefreshToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      accessTokenExpiresAt,
      refreshExpiresAt: session.refreshExpiresAt,
      user: {
        id: user.id,
        email: user.email,
        emailVerifiedAt: user.emailVerifiedAt,
        displayName: user.displayName,
      },
      memberships,
      roles,
      activeContext,
    };
  }

  async logoutWithRefreshToken(
    refreshToken: string,
    request?: AuthenticatedRequest,
  ) {
    const tokenHash = hashRefreshToken(refreshToken);
    const session =
      (await this.prisma.userSession.findUnique({
        where: { refreshTokenHash: tokenHash },
      })) ??
      (await this.prisma.userSession.findFirst({
        where: { previousRefreshTokenHash: tokenHash },
      }));
    if (session && !session.revokedAt) {
      await this.prisma.userSession.update({
        where: { id: session.id },
        data: {
          revokedAt: new Date(),
          revokedReason: 'refresh_logout',
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
        },
      });
      await this.writeAuthEvent('auth.refresh_logout.succeeded', request, {
        userId: session.userId,
        appId: session.appId ?? undefined,
        tenantId: session.tenantId,
      });
    }
    return { ok: true };
  }

  async completeMfaLogin(
    challengeToken: string,
    code: string,
    method: 'totp' | 'recovery_code' | undefined,
    request?: AuthenticatedRequest,
  ) {
    if (!this.mfa) {
      throw new UnauthorizedException('Multi-factor authentication is unavailable');
    }
    const result = await this.mfa.verifyLoginChallenge(
      challengeToken,
      code,
      method ?? 'totp',
      request,
    );
    const session = await this.finalizeLogin(result.userId, request);
    await this.writeAuthEvent('auth.login.succeeded', request, {
      userId: result.userId,
      appId: session.activeContext?.appId,
      tenantId: session.activeContext?.tenantId,
      reason: `mfa_${result.method}`,
    });
    return session;
  }

  async completeRequiredMfaEnrollment(
    challengeToken: string,
    code: string,
    request?: AuthenticatedRequest,
  ) {
    if (!this.mfa) {
      throw new UnauthorizedException('Multi-factor authentication is unavailable');
    }
    const result = await this.mfa.confirmRequiredEnrollment(
      challengeToken,
      code,
      request,
    );
    const session = await this.finalizeLogin(result.userId, request);
    await this.writeAuthEvent('auth.login.succeeded', request, {
      userId: result.userId,
      appId: session.activeContext?.appId,
      tenantId: session.activeContext?.tenantId,
      reason: 'mfa_enrolled',
    });
    return {
      ...session,
      recoveryCodes: result.recoveryCodes,
    };
  }

  private async loadActiveMemberships(userId: string) {
    const memberships = await this.prisma.tenantMembership.findMany({
      where: { userId, status: 'active' },
      orderBy: { createdAt: 'asc' },
    });
    const appIds = [...new Set(memberships.map((membership) => membership.appId))];
    const tenantIds = [
      ...new Set(
        memberships
          .map((membership) => membership.tenantId)
          .filter((tenantId): tenantId is string => Boolean(tenantId)),
      ),
    ];
    const roleIds = [...new Set(memberships.map((membership) => membership.roleId))];
    const [apps, tenants, roles] = await Promise.all([
      this.prisma.app.findMany({
        where: { id: { in: appIds }, status: 'active' },
      }),
      this.prisma.tenant.findMany({
        where: {
          id: { in: tenantIds },
          status: 'active',
          deletedAt: null,
        },
      }),
      this.prisma.role.findMany({
        where: { id: { in: roleIds }, status: 'active' },
      }),
    ]);
    const appsById = new Map(apps.map((app) => [app.id, app]));
    const tenantsById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
    const rolesById = new Map(roles.map((role) => [role.id, role]));
    const validMemberships = memberships.filter((membership) => {
      const role = rolesById.get(membership.roleId);
      const tenant = membership.tenantId
        ? tenantsById.get(membership.tenantId)
        : null;
      return (
        appsById.has(membership.appId) &&
        (!membership.tenantId || tenant?.appId === membership.appId) &&
        isValidRoleMembership(membership, role)
      );
    });
    const validRoleIds = new Set(
      validMemberships.map((membership) => membership.roleId),
    );

    return {
      memberships: validMemberships,
      roles: roles.filter((role) => validRoleIds.has(role.id)),
      apps,
      tenants,
    };
  }

  async contexts(user: RequestUser) {
    const { memberships, apps, tenants, roles } =
      await this.loadActiveMemberships(user.sub);
    const contextsByWorkspace = new Map<string, {
      app: (typeof apps)[number] | undefined;
      tenant: (typeof tenants)[number] | null;
      role: (typeof roles)[number] | undefined;
      membership: (typeof memberships)[number];
    }>();
    for (const membership of memberships) {
      const key = JSON.stringify([membership.appId, membership.tenantId]);
      if (contextsByWorkspace.has(key)) continue;
      contextsByWorkspace.set(key, {
        app: apps.find((app) => app.id === membership.appId),
        tenant:
          tenants.find((tenant) => tenant.id === membership.tenantId) ?? null,
        role: roles.find((role) => role.id === membership.roleId),
        membership,
      });
    }
    const contexts = [...contextsByWorkspace.values()];
    const platformRole = isPlatformStaff({ ...user, memberships, roles })
      ? roles.find(
          (role) =>
            role.dataScope === 'platform' &&
            role.tenantId === null &&
            role.status === 'active',
        )
      : undefined;
    if (!platformRole) return contexts;
    const platformMembership = memberships.find(
      (membership) =>
        membership.roleId === platformRole.id &&
        membership.tenantId === null,
    );
    if (!platformMembership) return contexts;

    const activeApps = await this.prisma.app.findMany({
      where: { status: 'active' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const existingContexts = new Set(
      contexts.map(
        (context) =>
          `${context.membership.appId}:${context.membership.tenantId ?? ''}`,
      ),
    );
    const existingPlatformAppIds = new Set(
      contexts
        .filter((context) => context.membership.tenantId === null)
        .map((context) => context.membership.appId),
    );
    for (const app of activeApps) {
      if (
        existingPlatformAppIds.has(app.id) ||
        existingContexts.has(`${app.id}:`)
      ) {
        continue;
      }
      contexts.push({
        app,
        tenant: null,
        role: platformRole,
        membership: {
          ...platformMembership,
          roleId: platformRole.id,
          appId: app.id,
        },
      });
    }
    const active = user.activeContext;
    if (active?.appId && active.tenantId &&
      !contextsByWorkspace.has(JSON.stringify([active.appId, active.tenantId]))) {
      const app = activeApps.find((candidate) => candidate.id === active.appId);
      const tenant = app && await this.prisma.tenant.findFirst({
        where: { id: active.tenantId, appId: app.id, status: 'active', deletedAt: null },
      });
      if (app && tenant) {
        contexts.push({
          app,
          tenant,
          role: platformRole,
          membership: { ...platformMembership, appId: app.id, tenantId: tenant.id },
        });
      }
    }
    return contexts;
  }

  async menus(user: RequestUser, tenantContext: TenantContext) {
    const canViewAllMenus = tenantContext.isPlatform && isSuperAdmin(user);
    const roleIds = tenantContext.roleIds;
    if (!canViewAllMenus && !roleIds.length) return [];
    const activeMenus = await this.prisma.menu.findMany({
      where: { status: 'active' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const resolvedModules = await this.resolveModulesForContext(tenantContext);
    const menus = activeMenus.filter(({ menuKey }) =>
      isMenuVisibleForEnabledModules(menuKey, resolvedModules),
    );
    if (canViewAllMenus) return this.buildMenuTree(menus);

    const [roleMenus, rolePermissions] = await Promise.all([
      this.prisma.roleMenu.findMany({
        where: { roleId: { in: roleIds } },
        select: { roleId: true, menuId: true },
      }),
      this.prisma.rolePermission.findMany({
        where: { roleId: { in: roleIds } },
        select: { roleId: true, permissionId: true },
      }),
    ]);
    const permissions = await this.prisma.permission.findMany({
      where: {
        id: { in: rolePermissions.map(({ permissionId }) => permissionId) },
        status: 'active',
      },
      select: { id: true, permissionKey: true },
    });
    const rolesWithMenuBindings = new Set(roleMenus.map(({ roleId }) => roleId));
    const fallbackPermissionIds = new Set(
      rolePermissions
        .filter(({ roleId }) => !rolesWithMenuBindings.has(roleId))
        .map(({ permissionId }) => permissionId),
    );
    const grantedKeys = new Set(permissions.map(({ permissionKey }) => permissionKey));
    const fallbackKeys = new Set(
      permissions
        .filter(({ id }) => fallbackPermissionIds.has(id))
        .map(({ permissionKey }) => permissionKey),
    );
    const boundMenuIds = new Set(roleMenus.map(({ menuId }) => menuId));
    const menusById = new Map(menus.map((menu) => [menu.id, menu]));
    const visibleIds = new Set<string>();

    for (const menu of menus) {
      const { permissionKey } = menu;
      if (permissionKey && !grantedKeys.has(permissionKey)) continue;
      if (!boundMenuIds.has(menu.id) && !(permissionKey && fallbackKeys.has(permissionKey))) continue;

      let current: Menu | undefined = menu;
      while (current && !visibleIds.has(current.id)) {
        if (current.permissionKey && !grantedKeys.has(current.permissionKey)) break;
        visibleIds.add(current.id);
        current = current.parentId ? menusById.get(current.parentId) : undefined;
      }
    }

    return this.buildMenuTree(menus.filter(({ id }) => visibleIds.has(id)));
  }

  async permissions(user: RequestUser, tenantContext: TenantContext) {
    const canViewAllPermissions =
      tenantContext.isPlatform && isSuperAdmin(user);
    if (canViewAllPermissions) {
      return { isSuperAdmin: true, permissions: [] };
    }
    if (!tenantContext.roleIds.length) {
      return { isSuperAdmin: false, permissions: [] };
    }

    const grants = await this.prisma.rolePermission.findMany({
      where: { roleId: { in: tenantContext.roleIds } },
      select: { permissionId: true },
    });
    const permissionIds = [...new Set(grants.map(({ permissionId }) => permissionId))];
    if (!permissionIds.length) {
      return { isSuperAdmin: false, permissions: [] };
    }

    const permissions = await this.prisma.permission.findMany({
      where: {
        id: { in: permissionIds },
        status: 'active',
      },
      select: { permissionKey: true },
    });
    return {
      isSuperAdmin: false,
      permissions: [
        ...new Set(permissions.map(({ permissionKey }) => permissionKey)),
      ].sort(),
    };
  }

  async logout(user: RequestUser, request?: AuthenticatedRequest) {
    await this.writeAuthEvent('auth.logout.succeeded', request, {
      userId: user.sub,
      email: user.email,
      appId: user.activeContext?.appId,
      tenantId: user.activeContext?.tenantId,
    });
    if (user.sessionId) {
      await this.prisma.userSession.updateMany({
        where: {
          id: user.sessionId,
          userId: user.sub,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
          revokedReason: 'logout',
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
        },
      });
    } else {
      await this.prisma.user.updateMany({
        where: { id: user.sub },
        data: { authVersion: { increment: 1 } },
      });
    }
    return { ok: true };
  }

  async changePassword(
    user: RequestUser,
    dto: ChangePasswordDto,
    request?: AuthenticatedRequest,
  ) {
    await this.authPolicy.assertPassword(dto.newPassword, 'New password');
    if (dto.currentPassword === dto.newPassword) {
      await this.writeAuthEvent('auth.change_password.failed', request, {
        userId: user.sub,
        email: user.email,
        appId: user.activeContext?.appId,
        tenantId: user.activeContext?.tenantId,
        reason: 'same_password',
      });
      throw new BadRequestException('New password must be different');
    }

    const record = await this.prisma.user.findUnique({
      where: { id: user.sub },
    });
    if (!record || record.status !== 'active') {
      await this.writeAuthEvent('auth.change_password.failed', request, {
        userId: user.sub,
        email: user.email,
        appId: user.activeContext?.appId,
        tenantId: user.activeContext?.tenantId,
        reason: 'user_not_found_or_inactive',
      });
      throw new UnauthorizedException('Invalid user');
    }

    const valid = await bcrypt.compare(dto.currentPassword, record.passwordHash);
    if (!valid) {
      await this.writeAuthEvent('auth.change_password.failed', request, {
        userId: user.sub,
        email: user.email,
        appId: user.activeContext?.appId,
        tenantId: user.activeContext?.tenantId,
        reason: 'invalid_current_password',
      });
      throw new UnauthorizedException('Invalid current password');
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: user.sub },
        data: {
          passwordHash: await bcrypt.hash(dto.newPassword, 10),
          authVersion: { increment: 1 },
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
      await transaction.userSession.updateMany({
        where: { userId: user.sub, revokedAt: null },
        data: {
          revokedAt: new Date(),
          revokedReason: 'password_changed',
        },
      });
    });
    await this.writeAuthEvent('auth.change_password.succeeded', request, {
      userId: user.sub,
      email: user.email,
      appId: user.activeContext?.appId,
      tenantId: user.activeContext?.tenantId,
    });
    return { ok: true };
  }

  async switchContext(
    user: RequestUser,
    dto: SwitchContextDto,
    request?: AuthenticatedRequest,
  ) {
    const { memberships: validMemberships, roles } =
      await this.loadActiveMemberships(user.sub);
    const tenantId = dto.tenantId ?? null;
    const app = await this.prisma.app.findUnique({ where: { id: dto.appId } });
    if (!app || app.status !== 'active') {
      await this.writeAuthEvent('auth.switch_context.failed', request, {
        userId: user.sub,
        appId: dto.appId,
        tenantId,
        reason: app ? 'app_inactive' : 'app_not_found',
      });
      throw new BadRequestException(app ? 'App is inactive' : 'App not found');
    }
    if (tenantId) {
      const tenant = await this.prisma.tenant.findFirst({
        where: {
          id: tenantId,
          appId: dto.appId,
          status: 'active',
          deletedAt: null,
        },
      });
      if (!tenant) {
        await this.writeAuthEvent('auth.switch_context.failed', request, {
          userId: user.sub,
          appId: dto.appId,
          tenantId,
          reason: 'tenant_not_found',
        });
        throw new BadRequestException('Tenant not found');
      }
    }
    const isSuperAdministrator = isSuperAdmin({
      ...user,
      memberships: validMemberships,
      roles,
    });
    const isPlatformStaffMember = isPlatformStaff({
      ...user,
      memberships: validMemberships,
      roles,
    });
    const appWideMembership = validMemberships.some((membership) => {
      if (membership.appId !== dto.appId || membership.tenantId !== null) {
        return false;
      }
      const role = roles.find((candidate) => candidate.id === membership.roleId);
      return Boolean(
        (role?.dataScope === 'app' &&
          role.tenantId === null &&
          role.appId === membership.appId) ||
          (isSuperAdministrator && role?.dataScope === 'platform'),
      );
    });
    const allowed = isSuperAdministrator || isPlatformStaffMember
      ? true
      : tenantId === null
        ? appWideMembership
        : validMemberships.some(
            (membership) =>
              membership.appId === dto.appId &&
              membership.tenantId === tenantId,
          );

    if (!allowed) {
      await this.writeAuthEvent('auth.switch_context.failed', request, {
        userId: user.sub,
        appId: dto.appId,
        tenantId,
        reason: 'outside_memberships',
      });
      throw new ForbiddenException('Context is outside current memberships');
    }

    const session = await this.issueSession(
      user.sub,
      {
        appId: dto.appId,
        tenantId,
      },
      request,
    );
    if (user.sessionId) {
      await this.prisma.userSession.updateMany({
        where: {
          id: user.sessionId,
          userId: user.sub,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
          revokedReason: 'context_switched',
        },
      });
    }
    await this.writeAuthEvent('auth.switch_context.succeeded', request, {
      userId: user.sub,
      appId: dto.appId,
      tenantId,
    });
    return session;
  }

  private async continueAuthentication(
    userId: string,
    request?: AuthenticatedRequest,
    loadedPolicy?: Awaited<ReturnType<AuthPolicyService['getStoredPolicy']>>,
  ) {
    const policy = loadedPolicy ?? (await this.authPolicy.getStoredPolicy());
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        mfaEnabled: true,
        mfaLockedUntil: true,
        status: true,
        deletedAt: true,
      },
    });
    if (!user || user.status !== 'active' || user.deletedAt) {
      throw new UnauthorizedException('Invalid user');
    }
    if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) {
      throw new UnauthorizedException(
        'Multi-factor authentication is temporarily locked',
      );
    }
    const requiresMfa =
      policy.mfaPolicy !== 'disabled' &&
      (user.mfaEnabled || policy.mfaPolicy === 'required');
    if (requiresMfa) {
      if (!this.mfa) {
        throw new ServiceUnavailableException(
          'Multi-factor authentication is unavailable',
        );
      }
      const purpose = user.mfaEnabled ? 'login' : 'enrollment';
      const challenge = await this.mfa.createChallenge(userId, purpose, request);
      return {
        mfaRequired: true,
        enrollmentRequired: purpose === 'enrollment',
        challengeToken: challenge.challengeToken,
        expiresAt: challenge.expiresAt,
        methods: purpose === 'login'
          ? ['totp', 'recovery_code']
          : ['totp'],
      };
    }
    return this.finalizeLogin(userId, request);
  }

  private async finalizeLogin(
    userId: string,
    request?: AuthenticatedRequest,
  ) {
    const { memberships } = await this.loadActiveMemberships(userId);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
      },
    });
    return this.issueSession(
      userId,
      {
        appId: memberships[0]?.appId,
        tenantId: memberships[0]?.tenantId,
      },
      request,
    );
  }

  private async issueSession(
    userId: string,
    activeContext?: { appId?: string; tenantId?: string | null },
    request?: AuthenticatedRequest,
    requestedSessionHours?: number,
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (user.status !== 'active' || user.deletedAt) {
      throw new UnauthorizedException('Invalid user');
    }
    const { memberships, roles } = await this.loadActiveMemberships(user.id);
    const isPlatformStaffMember = isPlatformStaff({
      sub: user.id,
      memberships,
      roles,
    });
    let activeContextIsAvailable = false;
    const requestedAppId = activeContext?.appId;
    if (requestedAppId) {
      const requestedTenantId = activeContext?.tenantId ?? null;
      activeContextIsAvailable = memberships.some(
        (membership) =>
          membership.appId === requestedAppId &&
          membership.tenantId === requestedTenantId,
      );
      if (!activeContextIsAvailable && isPlatformStaffMember) {
        const activeApp = await this.prisma.app.findFirst({
          where: { id: requestedAppId, status: 'active' },
          select: { id: true },
        });
        if (activeApp && requestedTenantId === null) {
          activeContextIsAvailable = true;
        } else if (activeApp && requestedTenantId) {
          const activeTenant = await this.prisma.tenant.findFirst({
            where: {
              id: requestedTenantId,
              appId: requestedAppId,
              status: 'active',
              deletedAt: null,
            },
            select: { id: true },
          });
          activeContextIsAvailable = Boolean(activeTenant);
        }
      }
    }
    if (requestedAppId && !activeContextIsAvailable) {
      activeContext = memberships[0]
        ? {
            appId: memberships[0].appId,
            tenantId: memberships[0].tenantId,
          }
        : undefined;
    }
    const payload = {
      sub: user.id,
      email: user.email,
      displayName: user.displayName,
      memberships,
      roles,
      activeContext,
      authVersion: user.authVersion,
    };
    const policy = requestedSessionHours
      ? null
      : await this.authPolicy.getStoredPolicy();
    const sessionHours = requestedSessionHours ?? policy!.sessionHours;
    const expiresAt = new Date(Date.now() + sessionHours * 60 * 60 * 1000);
    const accessTokenExpiresAt = this.accessTokenExpiry(expiresAt);
    const refreshToken = createRefreshToken();
    const userSession = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        appId: activeContext?.appId,
        tenantId: activeContext?.tenantId ?? null,
        authVersion: user.authVersion,
        ip: request?.ip,
        userAgent: request?.get?.('user-agent'),
        expiresAt,
        refreshTokenHash: hashRefreshToken(refreshToken),
        refreshExpiresAt: expiresAt,
      },
    });
    const accessToken = await this.signAccessToken(
      payload,
      userSession.id,
      accessTokenExpiresAt,
    );

    return {
      accessToken,
      refreshToken,
      sessionId: userSession.id,
      expiresAt,
      accessTokenExpiresAt,
      refreshExpiresAt: expiresAt,
      user: {
        id: user.id,
        email: user.email,
        emailVerifiedAt: user.emailVerifiedAt,
        displayName: user.displayName,
      },
      memberships,
      roles,
      activeContext,
    };
  }

  private accessTokenExpiry(sessionExpiresAt: Date) {
    const configuredSeconds = Number(
      this.config.get<string>('AUTH_ACCESS_TOKEN_TTL_SECONDS') ?? 900,
    );
    const boundedSeconds = Number.isFinite(configuredSeconds)
      ? Math.min(3600, Math.max(60, Math.floor(configuredSeconds)))
      : 900;
    const remainingSeconds = Math.max(
      1,
      Math.floor((sessionExpiresAt.getTime() - Date.now()) / 1000),
    );
    return new Date(
      Date.now() + Math.min(boundedSeconds, remainingSeconds) * 1000,
    );
  }

  private signAccessToken(
    payload: Record<string, unknown>,
    sessionId: string,
    expiresAt: Date,
  ) {
    const expiresIn = Math.max(
      1,
      Math.floor((expiresAt.getTime() - Date.now()) / 1000),
    );
    return this.jwt.signAsync(
      { ...payload, sessionId },
      { expiresIn },
    );
  }

  private async isActiveContextAvailable(
    activeContext: { appId?: string; tenantId?: string | null } | undefined,
    memberships: JwtMembership[],
    roles: JwtRole[],
  ) {
    if (!activeContext?.appId) return activeContext === undefined;
    const requestedTenantId = activeContext.tenantId ?? null;
    if (
      memberships.some(
        (membership) =>
          membership.appId === activeContext.appId &&
          membership.tenantId === requestedTenantId,
      )
    ) {
      return true;
    }
    const platformStaff = isPlatformStaff({
      sub: 'refresh-session',
      memberships,
      roles,
    });
    if (!platformStaff) return false;
    const app = await this.prisma.app.findFirst({
      where: { id: activeContext.appId, status: 'active' },
      select: { id: true },
    });
    if (!app) return false;
    if (requestedTenantId === null) return true;
    const tenant = await this.prisma.tenant.findFirst({
      where: {
        id: requestedTenantId,
        appId: activeContext.appId,
        status: 'active',
        deletedAt: null,
      },
      select: { id: true },
    });
    return Boolean(tenant);
  }

  private async revokeSession(sessionId: string, reason: string) {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: reason,
        refreshTokenHash: null,
        previousRefreshTokenHash: null,
      },
    });
  }

  private async revokeRefreshTokenFamily(
    session: {
      userId: string;
      appId: string | null;
      tenantId: string | null;
    },
    request: AuthenticatedRequest | undefined,
    reason: string,
  ) {
    const now = new Date();
    const revoked = await this.prisma.$transaction(async (transaction) => {
      const sessions = await transaction.userSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: {
          revokedAt: now,
          revokedReason: reason,
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
        },
      });
      await transaction.user.updateMany({
        where: { id: session.userId },
        data: { authVersion: { increment: 1 } },
      });
      return sessions;
    });
    await this.writeAuthEvent('auth.refresh.reuse_detected', request, {
      userId: session.userId,
      appId: session.appId ?? undefined,
      tenantId: session.tenantId,
      reason,
    });
    return revoked.count;
  }

  private async recordFailedLogin(
    user: { id: string; failedLoginAttempts: number },
    threshold: number,
    lockoutMinutes: number,
  ) {
    const transactional = this.prisma as unknown as {
      $transaction?: <T>(
        callback: (transaction: {
          $queryRaw: <R>(query: TemplateStringsArray, ...values: unknown[]) => Promise<R>;
          user: {
            update: (args: {
              where: { id: string };
              data: Record<string, unknown>;
            }) => Promise<unknown>;
          };
        }) => Promise<T>,
      ) => Promise<T>;
    };
    if (transactional.$transaction) {
      await transactional.$transaction(async (transaction) => {
        const [locked] = await transaction.$queryRaw<
          Array<{ failed_login_attempts: number }>
        >`
          SELECT "failed_login_attempts"
          FROM "users"
          WHERE "id" = ${user.id}
          FOR UPDATE
        `;
        if (!locked) return;
        const failedLoginAttempts = Number(locked.failed_login_attempts ?? 0) + 1;
        await transaction.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts,
            lockedUntil:
              failedLoginAttempts >= threshold
                ? new Date(Date.now() + lockoutMinutes * 60 * 1000)
                : null,
          },
        });
      });
      return;
    }
    const failedLoginAttempts = user.failedLoginAttempts + 1;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: { increment: 1 },
        lockedUntil:
          failedLoginAttempts >= threshold
            ? new Date(Date.now() + lockoutMinutes * 60 * 1000)
            : undefined,
      },
    });
  }

  private async resolveModulesForContext(tenantContext: TenantContext) {
    if (this.moduleRegistry) {
      return this.moduleRegistry.getResolvedModules({
        appId: tenantContext.appId,
        tenantId: tenantContext.tenantId,
      });
    }
    const prismaLike = this.prisma as unknown as {
      app?: { findUnique?: (args: unknown) => Promise<{ config?: unknown } | null> };
      tenant?: { findFirst?: (args: unknown) => Promise<{ config?: unknown } | null> };
    };
    const app =
      tenantContext.appId && prismaLike.app?.findUnique
        ? await prismaLike.app.findUnique({
            where: { id: tenantContext.appId },
            select: { config: true },
          })
        : null;
    const tenant =
      tenantContext.appId && tenantContext.tenantId && prismaLike.tenant?.findFirst
        ? await prismaLike.tenant.findFirst({
            where: {
              id: tenantContext.tenantId,
              appId: tenantContext.appId,
              deletedAt: null,
            },
            select: { config: true },
          })
        : null;
    return resolveModulesState({
      config: this.config,
      appConfig: app?.config,
      tenantConfig: tenant?.config,
      hasTenantScope: Boolean(tenant),
    });
  }

  private buildMenuTree(menus: Menu[]): MenuManifestNode[] {
    const byId = new Map<string, MenuManifestNode>();
    for (const menu of menus) {
      byId.set(menu.id, {
        ...menu,
        children: [],
        moduleId: findModuleIdForMenuKey(menu.menuKey),
      });
    }

    const roots: MenuManifestNode[] = [];
    for (const menu of byId.values()) {
      if (menu.parentId && byId.has(menu.parentId)) {
        byId.get(menu.parentId)?.children.push(menu);
      } else {
        roots.push(menu);
      }
    }

    return roots;
  }

  private async findUsersByIdentifier(identity: LoginIdentity): Promise<User[]> {
    if (identity.type === 'email') {
      const exact = await this.prisma.user.findUnique({
        where: { email: identity.value },
      });
      if (exact) return [exact];
      if (typeof this.prisma.user.findMany !== 'function') return [];
      return this.prisma.user.findMany({
        where: {
          email: { equals: identity.value, mode: 'insensitive' },
        },
        orderBy: { id: 'asc' },
        take: 2,
      });
    }
    if (typeof this.prisma.user.findMany === 'function') {
      return this.prisma.user.findMany({
        where: { phone: { in: identity.candidates } },
        orderBy: { id: 'asc' },
        take: 2,
      });
    }
    if (typeof this.prisma.user.findFirst === 'function') {
      const user = await this.prisma.user.findFirst({
        where: { phone: { in: identity.candidates } },
        orderBy: { id: 'asc' },
      });
      return user ? [user] : [];
    }
    return [];
  }

  private loginAuditIdentity(
    identity: LoginIdentity,
    userEmail?: string | null,
  ): { email?: string | null; identifierType: 'email' | 'phone' } {
    return {
      email:
        identity.type === 'email'
          ? identity.value
          : userEmail ?? null,
      identifierType: identity.type,
    };
  }

  private async writeAuthEvent(
    action: string,
    request: AuthenticatedRequest | undefined,
    detail: {
      userId?: string;
      email?: string | null;
      identifierType?: 'email' | 'phone';
      appId?: string;
      tenantId?: string | null;
      reason?: string;
    },
  ) {
    await this.audit.writeSecurityEvent({
      action,
      resource: 'auth',
      userId: detail.userId,
      appId: detail.appId,
      tenantId: detail.tenantId,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      requestId: request?.requestId,
      after: {
        email: detail.email,
        identifierType: detail.identifierType,
        reason: detail.reason,
      },
    });
  }
}
