import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../../common/types/authenticated-request';
import {
  isPlatformStaff,
  isValidRoleMembership,
} from '../../common/tenant-context';
import { resolveJwtSecret } from '../../common/config/deployment-profile';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(config),
    });
  }

  async validate(payload: unknown): Promise<RequestUser> {
    if (!payload || typeof payload !== 'object') {
      throw new UnauthorizedException('Invalid session');
    }
    const claims = payload as RequestUser;
    if (
      !claims.sub ||
      !claims.sessionId ||
      typeof claims.authVersion !== 'number'
    ) {
      throw new UnauthorizedException('Session has expired');
    }

    const [user, userSession] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: claims.sub },
        select: {
          id: true,
          email: true,
          emailVerifiedAt: true,
          displayName: true,
          authVersion: true,
          status: true,
          deletedAt: true,
        },
      }),
      this.prisma.userSession.findUnique({
        where: { id: claims.sessionId },
      }),
    ]);
    if (
      !user ||
      user.status !== 'active' ||
      user.deletedAt ||
      user.authVersion !== claims.authVersion ||
      !userSession ||
      userSession.userId !== user.id ||
      userSession.authVersion !== claims.authVersion ||
      userSession.appId !== (claims.activeContext?.appId ?? null) ||
      userSession.tenantId !== (claims.activeContext?.tenantId ?? null) ||
      userSession.revokedAt ||
      userSession.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session has expired');
    }
    if (
      userSession.lastSeenAt &&
      Date.now() - userSession.lastSeenAt.getTime() > 5 * 60 * 1000
    ) {
      await this.prisma.userSession
        .update({
          where: { id: userSession.id },
          data: { lastSeenAt: new Date() },
        })
        .catch(() => undefined);
    }

    const activeMemberships = await this.prisma.tenantMembership.findMany({
      where: { userId: user.id, status: 'active' },
      orderBy: { createdAt: 'asc' },
    });
    const roles = await this.prisma.role.findMany({
      where: {
        id: { in: activeMemberships.map((membership) => membership.roleId) },
        status: 'active',
      },
    });
    const activeRoleIds = new Set(roles.map((role) => role.id));
    const rolesById = new Map(roles.map((role) => [role.id, role]));
    const memberships = activeMemberships.filter((membership) => {
      const role = rolesById.get(membership.roleId);
      return (
        activeRoleIds.has(membership.roleId) &&
        isValidRoleMembership(membership, role)
      );
    });
    const appIds = [...new Set(memberships.map((membership) => membership.appId))];
    const tenantIds = [
      ...new Set(
        memberships
          .map((membership) => membership.tenantId)
          .filter((tenantId): tenantId is string => Boolean(tenantId)),
      ),
    ];
    const [apps, tenants] = await Promise.all([
      this.prisma.app.findMany({
        where: { id: { in: appIds }, status: 'active' },
        select: { id: true },
      }),
      this.prisma.tenant.findMany({
        where: { id: { in: tenantIds }, status: 'active', deletedAt: null },
        select: { id: true, appId: true },
      }),
    ]);
    const activeAppIds = new Set(apps.map((app) => app.id));
    const activeTenantsById = new Map(
      tenants.map((tenant) => [tenant.id, tenant]),
    );
    const validMemberships = memberships.filter(
      (membership) => {
        const tenant = membership.tenantId
          ? activeTenantsById.get(membership.tenantId)
          : undefined;
        return (
          activeAppIds.has(membership.appId) &&
          (!membership.tenantId || tenant?.appId === membership.appId)
        );
      },
    );
    const validRoleIds = new Set(validMemberships.map((membership) => membership.roleId));
    const isPlatformStaffMember = isPlatformStaff({
      ...claims,
      memberships: validMemberships,
      roles,
    });
    let platformContextIsActive = false;
    if (isPlatformStaffMember && claims.activeContext?.appId) {
      const activeApp = await this.prisma.app.findFirst({
        where: { id: claims.activeContext.appId, status: 'active' },
        select: { id: true },
      });
      if (activeApp) {
        if (claims.activeContext.tenantId == null) {
          platformContextIsActive = true;
        } else {
          const activeTenant = await this.prisma.tenant.findFirst({
            where: {
              id: claims.activeContext.tenantId,
              appId: claims.activeContext.appId,
              status: 'active',
              deletedAt: null,
            },
            select: { id: true },
          });
          platformContextIsActive = Boolean(activeTenant);
        }
      }
    }
    const selectedContextIsActive =
      validMemberships.some(
        (membership) =>
          membership.appId === claims.activeContext?.appId &&
          membership.tenantId === (claims.activeContext?.tenantId ?? null),
      ) ||
      (isPlatformStaffMember && platformContextIsActive);
    const activeContext = selectedContextIsActive
      ? claims.activeContext
      : undefined;

    return {
      sub: user.id,
      sessionId: userSession.id,
      email: user.email ?? undefined,
      emailVerifiedAt: user.emailVerifiedAt,
      displayName: user.displayName ?? undefined,
      authVersion: user.authVersion,
      iat: claims.iat,
      memberships: validMemberships,
      roles: roles.filter((role) => validRoleIds.has(role.id)),
      activeContext,
    };
  }
}
