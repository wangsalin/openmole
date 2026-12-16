import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { omitUndefined } from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import {
  AuthenticatedRequest,
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListSessionsDto, RevokeAllSessionsDto } from './dto/auth-admin.dto';

type SessionStatus = 'active' | 'stale' | 'revoked' | 'expired';
type SessionUserIdWhere =
  | string
  | { in: string[] }
  | { notIn: string[] };

interface SessionCountRow {
  active: bigint | number;
  stale: bigint | number;
  revoked: bigint | number;
  expired: bigint | number;
  total: bigint | number;
}

interface SessionIdRow {
  id: string;
}

export function classifySessionStatus(
  session: {
    revokedAt: Date | null;
    expiresAt: Date;
    authVersion: number;
  },
  userAuthVersion: number | undefined,
  now: Date,
): SessionStatus {
  if (session.revokedAt) return 'revoked';
  if (session.expiresAt <= now) return 'expired';
  if (userAuthVersion !== session.authVersion) return 'stale';
  return 'active';
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListSessionsDto,
    tenantContext: TenantContext | undefined,
    currentUser: RequestUser,
  ) {
    const requestedPage = Number(query.page ?? 1);
    const requestedPageSize = Number(query.pageSize ?? 20);
    const page =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? Math.floor(requestedPage)
        : 1;
    const pageSize =
      Number.isFinite(requestedPageSize) && requestedPageSize > 0
        ? Math.min(100, Math.floor(requestedPageSize))
        : 20;
    const skip = (page - 1) * pageSize;
    const take = pageSize;
    const scope = tenantScopedQuery(query, tenantContext);
    const now = new Date();
    const platformUserIds = tenantContext?.isPlatform
      ? []
      : await this.platformUserIds();
    const userIdWhere: SessionUserIdWhere | undefined = query.userId
      ? platformUserIds.includes(query.userId)
        ? { in: [] }
        : query.userId
      : platformUserIds.length
        ? { notIn: platformUserIds }
        : undefined;
    const whereSql = this.sessionWhereSql(scope, userIdWhere);
    const classifiedSessions = Prisma.sql`
      SELECT
        s."id",
        s."created_at" AS "createdAt",
        CASE
          WHEN s."revoked_at" IS NOT NULL THEN 'revoked'
          WHEN s."expires_at" <= ${now} THEN 'expired'
          WHEN u."auth_version" IS DISTINCT FROM s."auth_version" THEN 'stale'
          ELSE 'active'
        END AS "sessionStatus"
      FROM "user_sessions" AS s
      LEFT JOIN "users" AS u ON u."id" = s."user_id"
      ${whereSql}
    `;
    const selectedStatus = query.status ?? 'active';
    const statusFilter =
      selectedStatus === 'all'
        ? Prisma.sql`TRUE`
        : Prisma.sql`"sessionStatus" = ${selectedStatus}`;
    const [countRows, sessionIdRows] = await Promise.all([
      this.prisma.$queryRaw<SessionCountRow[]>(Prisma.sql`
        WITH classified AS (${classifiedSessions})
        SELECT
          CAST(COUNT(*) FILTER (WHERE "sessionStatus" = 'active') AS integer) AS "active",
          CAST(COUNT(*) FILTER (WHERE "sessionStatus" = 'stale') AS integer) AS "stale",
          CAST(COUNT(*) FILTER (WHERE "sessionStatus" = 'revoked') AS integer) AS "revoked",
          CAST(COUNT(*) FILTER (WHERE "sessionStatus" = 'expired') AS integer) AS "expired",
          CAST(COUNT(*) FILTER (WHERE ${statusFilter}) AS integer) AS "total"
        FROM classified
      `),
      this.prisma.$queryRaw<SessionIdRow[]>(Prisma.sql`
        WITH classified AS (${classifiedSessions})
        SELECT "id"
        FROM classified
        WHERE ${statusFilter}
        ORDER BY "createdAt" DESC, "id" DESC
        LIMIT ${take}
        OFFSET ${skip}
      `),
    ]);
    const countRow = countRows[0];
    const counts = {
      active: this.databaseCount(countRow?.active),
      stale: this.databaseCount(countRow?.stale),
      revoked: this.databaseCount(countRow?.revoked),
      expired: this.databaseCount(countRow?.expired),
    };
    const total = this.databaseCount(countRow?.total);
    const sessionIds = sessionIdRows.map(({ id }) => id);
    const sessions = sessionIds.length
      ? await this.prisma.userSession.findMany({
          where: { id: { in: sessionIds } },
          select: {
            id: true,
            userId: true,
            appId: true,
            tenantId: true,
            authVersion: true,
            ip: true,
            userAgent: true,
            expiresAt: true,
            refreshExpiresAt: true,
            refreshRotatedAt: true,
            lastSeenAt: true,
            revokedAt: true,
            revokedReason: true,
            createdAt: true,
          },
        })
      : [];
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    const orderedSessions = sessionIds
      .map((id) => sessionsById.get(id))
      .filter((session): session is (typeof sessions)[number] =>
        Boolean(session),
      );
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          in: [...new Set(orderedSessions.map(({ userId }) => userId))],
        },
      },
      select: {
        id: true,
        email: true,
        displayName: true,
        authVersion: true,
        status: true,
      },
    });
    const usersById = new Map(users.map((user) => [user.id, user]));
    return {
      items: orderedSessions.map((session) => {
        const user = usersById.get(session.userId);
        return {
          id: session.id,
          userId: session.userId,
          appId: session.appId,
          tenantId: session.tenantId,
          authVersion: session.authVersion,
          ip: session.ip,
          userAgent: session.userAgent,
          expiresAt: session.expiresAt,
          refreshExpiresAt: session.refreshExpiresAt,
          refreshRotatedAt: session.refreshRotatedAt,
          lastSeenAt: session.lastSeenAt,
          revokedAt: session.revokedAt,
          revokedReason: session.revokedReason,
          createdAt: session.createdAt,
          user: user
            ? {
                id: user.id,
                email: user.email,
                displayName: user.displayName,
                status: user.status,
              }
            : null,
          status: classifySessionStatus(session, user?.authVersion, now),
          isCurrent: session.id === currentUser.sessionId,
        };
      }),
      total,
      page,
      pageSize,
      hasMore: skip + orderedSessions.length < total,
      counts,
      currentSessionId: currentUser.sessionId ?? null,
    };
  }

  async revoke(
    id: string,
    tenantContext: TenantContext | undefined,
    user: RequestUser,
    request?: AuthenticatedRequest,
  ) {
    const session = await this.prisma.userSession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Session not found');
    assertTenantScopedAccess(
      session,
      tenantContext,
      'Session is outside tenant context',
    );
    if (!tenantContext?.isPlatform) {
      await this.assertTargetIsNotPlatformUser(session.userId);
    }
    const revoked = session.revokedAt
      ? session
      : await this.prisma.userSession.update({
          where: { id },
          data: {
            revokedAt: new Date(),
            revokedReason: 'admin_revoked',
            refreshTokenHash: null,
            previousRefreshTokenHash: null,
          },
        });
    await this.audit.write({
      userId: user.sub,
      appId: session.appId,
      tenantId: session.tenantId,
      action: 'auth.session.revoke',
      resource: 'user-session',
      resourceId: session.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      after: { targetUserId: session.userId, reason: 'admin_revoked' },
    });
    return revoked;
  }

  async revokeAll(
    body: RevokeAllSessionsDto,
    tenantContext: TenantContext | undefined,
    user: RequestUser,
    request?: AuthenticatedRequest,
  ) {
    const targetUser = await this.prisma.user.findUnique({
      where: { id: body.userId },
      select: { id: true },
    });
    if (!targetUser) throw new NotFoundException('User not found');
    if (!tenantContext?.isPlatform) {
      await this.assertTargetIsNotPlatformUser(body.userId);
    }
    const scope = tenantScopedQuery(
      {
        appId: body.appId ?? tenantContext?.appId,
        tenantId: body.tenantId ?? tenantContext?.tenantId,
      },
      tenantContext,
    );
    const revokeGlobally =
      Boolean(tenantContext?.isSuperAdmin) && !body.appId && !body.tenantId;
    const result = await this.prisma.$transaction(async (transaction) => {
      const sessions = await transaction.userSession.updateMany({
        where: {
          userId: body.userId,
          revokedAt: null,
          ...(revokeGlobally
            ? {}
            : omitUndefined({
                appId: scope.appId,
                tenantId: scope.tenantId,
              })),
        },
        data: {
          revokedAt: new Date(),
          revokedReason: 'admin_revoked_all',
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
        },
      });
      if (revokeGlobally) {
        await transaction.user.update({
          where: { id: body.userId },
          data: { authVersion: { increment: 1 } },
        });
      }
      return sessions;
    });
    await this.audit.write({
      userId: user.sub,
      appId: revokeGlobally ? undefined : scope.appId,
      tenantId: revokeGlobally ? undefined : scope.tenantId,
      action: 'auth.session.revoke_all',
      resource: 'user-session',
      resourceId: body.userId,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      after: {
        targetUserId: body.userId,
        revokedCount: result.count,
        scope: revokeGlobally ? 'global' : 'workspace',
      },
    });
    return { ok: true, revokedCount: result.count };
  }

  private sessionWhereSql(
    scope: { appId?: string | null; tenantId?: string | null },
    userIdWhere: SessionUserIdWhere | undefined,
  ) {
    const conditions: Prisma.Sql[] = [];
    if (scope.appId === null) {
      conditions.push(Prisma.sql`s."app_id" IS NULL`);
    } else if (scope.appId !== undefined) {
      conditions.push(Prisma.sql`s."app_id" = ${scope.appId}`);
    }
    if (scope.tenantId === null) {
      conditions.push(Prisma.sql`s."tenant_id" IS NULL`);
    } else if (scope.tenantId !== undefined) {
      conditions.push(Prisma.sql`s."tenant_id" = ${scope.tenantId}`);
    }
    if (typeof userIdWhere === 'string') {
      conditions.push(Prisma.sql`s."user_id" = ${userIdWhere}`);
    } else if (userIdWhere && 'in' in userIdWhere) {
      conditions.push(
        userIdWhere.in.length
          ? Prisma.sql`s."user_id" IN (${Prisma.join(userIdWhere.in)})`
          : Prisma.sql`FALSE`,
      );
    } else if (userIdWhere?.notIn.length) {
      conditions.push(
        Prisma.sql`s."user_id" NOT IN (${Prisma.join(userIdWhere.notIn)})`,
      );
    }
    return conditions.length
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;
  }

  private async platformUserIds() {
    if (!this.prisma.role?.findMany || !this.prisma.tenantMembership?.findMany) {
      return [];
    }
    const platformRoles = await this.prisma.role.findMany({
      where: {
        status: 'active',
        OR: [
          { dataScope: 'platform' },
          { roleKey: { startsWith: 'platform_' } },
        ],
      },
      select: { id: true },
    });
    if (!platformRoles.length) return [];
    const memberships = await this.prisma.tenantMembership.findMany({
      where: {
        roleId: { in: platformRoles.map((role) => role.id) },
        status: 'active',
      },
      select: { userId: true },
    });
    return [...new Set(memberships.map((membership) => membership.userId))];
  }

  private async assertTargetIsNotPlatformUser(userId: string) {
    const platformRoleIds = await this.platformUserIds();
    if (platformRoleIds.includes(userId)) {
      throw new NotFoundException('Session not found');
    }
  }

  private databaseCount(value: bigint | number | undefined) {
    return Number(value ?? 0);
  }
}
