import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { resolveWhitelistedListSort } from '../../common/list-sort';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { AccountLifecycleService } from '../auth/account-lifecycle.service';
import { AuthPolicyService } from '../auth/auth-policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateUserDto,
  DeleteUserDto,
  ListUsersDto,
  UpdateUserDto,
} from './dto/user.dto';

const USER_LIST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'email',
  'displayName',
  'status',
  'lastLoginAt',
] as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authPolicy?: AuthPolicyService,
    @Optional() private readonly audit?: AuditService,
    @Optional()
    private readonly accountLifecycle?: AccountLifecycleService,
  ) {}

  async list(query: ListUsersDto, tenantContext?: TenantContext) {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const { skip, take } = buildPagination({ page, pageSize });
    const scopedUserIds = await this.scopedUserIds(tenantContext);
    const baseWhere = omitUndefined({
      id: scopedUserIds ? { in: scopedUserIds } : undefined,
      status: query.status,
      email: query.email,
      emailVerified:
        query.emailVerified === 'true'
          ? { not: null }
          : query.emailVerified === 'false'
            ? null
            : undefined,
      OR: query.q
        ? [
            { email: { contains: query.q, mode: 'insensitive' as const } },
            {
              displayName: {
                contains: query.q,
                mode: 'insensitive' as const,
              },
            },
            { phone: { contains: query.q, mode: 'insensitive' as const } },
          ]
        : undefined,
    }) as Prisma.UserWhereInput;
    const where: Prisma.UserWhereInput = {
      ...baseWhere,
      ...(query.deleted === 'deleted'
        ? { deletedAt: { not: null } }
        : query.deleted === 'all'
          ? {}
          : { deletedAt: null }),
    };
    const orderBy = resolveWhitelistedListSort(
      query,
      USER_LIST_SORT_FIELDS,
      { field: 'createdAt', direction: 'desc' },
    ).map(({ field, direction }) => ({ [field]: direction })) as Prisma.UserOrderByWithRelationInput[];
    const [items, total, active, deleted] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy,
        select: {
          id: true,
          phone: true,
          email: true,
          emailVerifiedAt: true,
          displayName: true,
          avatarUrl: true,
          status: true,
          lastLoginAt: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.user.count({ where }),
      this.prisma.user.count({
        where: { ...baseWhere, deletedAt: null },
      }),
      this.prisma.user.count({
        where: { ...baseWhere, deletedAt: { not: null } },
      }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
      counts: { active, deleted },
    };
  }

  async create(body: CreateUserDto, tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin && !tenantContext?.isPlatform) {
      throw new ForbiddenException('Tenant users must add users through tenant members');
    }
    if (!body.email?.trim() && !body.phone?.trim()) {
      throw new BadRequestException('An email address or phone number is required');
    }
    if (!body.password) {
      throw new BadRequestException('A password is required');
    }
    const password = String(body.password);
    await this.authPolicy?.assertPassword(password);
    const passwordHash = await bcrypt.hash(password, 12);
    const { password: _password, ...data } = body;
    return this.prisma.user.create({
      data: { ...data, passwordHash } as never,
      select: {
        id: true,
        phone: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        status: true,
        createdAt: true,
      },
    });
  }

  async get(id: string, tenantContext?: TenantContext) {
    await this.assertUserAccess(id, tenantContext);
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        phone: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        avatarUrl: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async update(id: string, body: UpdateUserDto, tenantContext?: TenantContext) {
    await this.assertUserAccess(id, tenantContext);
    await this.assertUserMutableInScope(id, tenantContext);
    const currentUser = await this.prisma.user.findUnique({
      where: { id },
      select: { status: true, email: true },
    });
    const data: Record<string, unknown> = { ...body };
    const emailChanged = Boolean(
      body.email &&
        body.email.trim().toLowerCase() !==
          (currentUser?.email ?? '').trim().toLowerCase(),
    );
    if (body.email) {
      data.email = body.email.trim();
    }
    if (emailChanged) {
      data.emailVerifiedAt = null;
    }
    if (body.password) {
      await this.authPolicy?.assertPassword(String(body.password));
      data.passwordHash = await bcrypt.hash(String(body.password), 12);
      delete data.password;
    }
    if (body.password || (body.status && body.status !== currentUser?.status)) {
      data.authVersion = { increment: 1 };
    }
    const invalidateTokens =
      emailChanged ||
      Boolean(
        body.status &&
          body.status !== currentUser?.status &&
          body.status !== 'active',
      );
    const select = {
      id: true,
      phone: true,
      email: true,
      emailVerifiedAt: true,
      displayName: true,
      status: true,
      updatedAt: true,
    } as const;
    if (invalidateTokens && this.prisma.$transaction) {
      return this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.user.update({
          where: { id },
          data: data as never,
          select,
        });
        await this.invalidateAccountTokens(id, transaction);
        return updated;
      });
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: data as never,
      select,
    });
    if (invalidateTokens) {
      await this.invalidateAccountTokens(id);
    }
    return updated;
  }

  async remove(
    id: string,
    body: DeleteUserDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    if (id === tenantContext?.userId) {
      throw new ForbiddenException('You cannot delete your own account');
    }
    await this.assertUserAccess(id, tenantContext);
    await this.assertUserMutableInScope(id, tenantContext);
    const current = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        status: true,
        deletedAt: true,
        authVersion: true,
      },
    });
    if (!current) throw new NotFoundException('User not found');
    if (current.deletedAt) {
      return {
        idempotent: true,
        user: current,
        revokedSessions: 0,
      };
    }

    const result = await this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          authVersion: { increment: 1 },
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
        select: {
          id: true,
          email: true,
          emailVerifiedAt: true,
          displayName: true,
          status: true,
          deletedAt: true,
          updatedAt: true,
        },
      });
      const sessions = await transaction.userSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: {
          revokedAt: new Date(),
          revokedReason: 'user_deleted',
        },
      });
      await this.invalidateAccountTokens(id, transaction);
      return { user, revokedSessions: sessions.count };
    });
    await this.writeLifecycleAudit(
      'identity.user.delete',
      id,
      tenantContext,
      request,
      { deletedAt: null },
      {
        deletedAt: result.user.deletedAt,
        reason: body.reason.trim(),
        revokedSessions: result.revokedSessions,
      },
    );
    return {
      idempotent: false,
      ...result,
    };
  }

  async restore(
    id: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    await this.assertUserAccess(id, tenantContext);
    await this.assertUserMutableInScope(id, tenantContext);
    const current = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        status: true,
        deletedAt: true,
        authVersion: true,
      },
    });
    if (!current) throw new NotFoundException('User not found');
    if (!current.deletedAt) {
      return { idempotent: true, user: current };
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: {
        deletedAt: null,
        authVersion: { increment: 1 },
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        status: true,
        deletedAt: true,
        updatedAt: true,
      },
    });
    await this.writeLifecycleAudit(
      'identity.user.restore',
      id,
      tenantContext,
      request,
      { deletedAt: current.deletedAt },
      {
        deletedAt: null,
        membershipsRestored: 0,
      },
    );
    return { idempotent: false, user };
  }

  async resendEmailVerification(
    id: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    await this.assertUserAccess(id, tenantContext);
    await this.assertUserMutableInScope(id, tenantContext);
    if (!this.accountLifecycle) {
      throw new ServiceUnavailableException(
        'Account lifecycle service is unavailable',
      );
    }
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: { email: true, status: true, deletedAt: true },
    });
    if (!target || target.deletedAt) {
      throw new NotFoundException('User not found');
    }
    if (!target.email) {
      throw new BadRequestException('User has no email address');
    }
    if (target.status !== 'active') {
      throw new BadRequestException('User is not active');
    }
    return this.accountLifecycle.resendEmailVerification(id, request, {
      userId: tenantContext?.userId,
      appId: tenantContext?.appId,
      tenantId: tenantContext?.tenantId,
    });
  }

  private async invalidateAccountTokens(
    userId: string,
    client: unknown = this.prisma,
  ) {
    const tokenClient = client as {
      passwordResetToken?: {
        updateMany?: (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => Promise<unknown>;
      };
      emailVerificationToken?: {
        updateMany?: (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => Promise<unknown>;
      };
    };
    const now = new Date();
    await Promise.all([
      tokenClient.passwordResetToken?.updateMany?.({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      }),
      tokenClient.emailVerificationToken?.updateMany?.({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      }),
    ]);
  }

  private async writeLifecycleAudit(
    action: string,
    targetUserId: string,
    tenantContext: TenantContext | undefined,
    request: AuthenticatedRequest | undefined,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) {
    await this.audit?.write({
      userId: tenantContext?.userId,
      appId: tenantContext?.appId,
      tenantId: tenantContext?.tenantId,
      action,
      resource: 'user',
      resourceId: targetUserId,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      before,
      after,
    });
  }

  private async scopedUserIds(tenantContext?: TenantContext) {
    if (tenantContext?.isSuperAdmin) return undefined;
    if (
      !tenantContext?.appId ||
      (!tenantContext.isAppScope &&
        !tenantContext.isPlatform &&
        !tenantContext.tenantId)
    ) {
      throw new ForbiddenException('Tenant context is required');
    }
    const memberships = await this.prisma.tenantMembership.findMany({
      where: omitUndefined({
        appId: tenantContext.appId,
        tenantId: tenantContext.isAppScope
          ? undefined
          : tenantContext.tenantId ?? undefined,
        status: 'active',
      }),
      select: { userId: true },
    });
    return memberships.map((membership) => membership.userId);
  }

  private async assertUserAccess(id: string, tenantContext?: TenantContext) {
    if (tenantContext?.isSuperAdmin) return;
    if (
      !tenantContext?.appId ||
      (!tenantContext.isAppScope &&
        !tenantContext.isPlatform &&
        !tenantContext.tenantId)
    ) {
      throw new ForbiddenException('Tenant context is required');
    }
    const membership = await this.prisma.tenantMembership.findFirst({
      where: omitUndefined({
        userId: id,
        appId: tenantContext.appId,
        tenantId: tenantContext.isAppScope
          ? undefined
          : tenantContext.tenantId ?? undefined,
        status: 'active',
      }),
    });
    if (!membership) {
      throw new ForbiddenException('User is outside current context');
    }
  }

  private async assertUserMutableInScope(
    id: string,
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) return;
    if (
      !tenantContext?.appId ||
      (!tenantContext.isAppScope &&
        !tenantContext.isPlatform &&
        !tenantContext.tenantId)
    ) {
      throw new ForbiddenException('Tenant context is required');
    }
    const memberships = await this.prisma.tenantMembership.findMany({
      where: { userId: id, status: 'active' },
      select: { appId: true, tenantId: true, roleId: true },
    });
    const roles = memberships.length
      ? await this.prisma.role.findMany({
          where: { id: { in: memberships.map((m) => m.roleId) } },
          select: { id: true, dataScope: true, roleKey: true },
        })
      : [];
    const hasPlatformRole = roles.some(
      (role) =>
        role.dataScope === 'platform' || role.roleKey.startsWith('platform_'),
    );
    const hasOutsideMembership = memberships.some(
      (membership) =>
        membership.appId !== tenantContext.appId ||
        (!(
          tenantContext.isAppScope ||
          (tenantContext.isPlatform && !tenantContext.tenantId)
        ) &&
          membership.tenantId !== tenantContext.tenantId),
    );
    if (hasPlatformRole || hasOutsideMembership) {
      throw new ForbiddenException(
        'Cannot modify a user with memberships outside current context',
      );
    }
  }
}
