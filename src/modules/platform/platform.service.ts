import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { isEmail } from 'class-validator';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddPlatformMemberDto,
  ListPlatformMembersDto,
  UpdatePlatformMemberDto,
} from './dto/platform-member.dto';

@Injectable()
export class PlatformService {
  constructor(private readonly prisma: PrismaService) {}

  async members(query: ListPlatformMembersDto, tenantContext?: TenantContext) {
    this.assertSuperAdmin(tenantContext);
    const homeRole = await this.getHomePlatformRole(tenantContext);
    const { skip, take } = buildPagination(query);
    const platformRoles = await this.platformRoles(homeRole.appId);
    const where = omitUndefined({
      appId: homeRole.appId,
      tenantId: null,
      roleId: { in: platformRoles.map((role) => role.id) },
      status: query.status,
    });
    const [items, total] = await Promise.all([
      this.prisma.tenantMembership.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.tenantMembership.count({ where }),
    ]);
    return {
      items: await this.attachMemberRelations(items),
      page: Number(query.page ?? 1),
      pageSize: take,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async memberRoles(tenantContext?: TenantContext) {
    this.assertSuperAdmin(tenantContext);
    const homeRole = await this.getHomePlatformRole(tenantContext);
    return this.platformRoles(homeRole.appId);
  }

  async addMember(body: AddPlatformMemberDto, tenantContext?: TenantContext) {
    this.assertSuperAdmin(tenantContext);
    return this.prisma.$transaction(async (transaction) => {
      const homeRole = await this.getHomePlatformRole(
        tenantContext,
        transaction,
      );
      const role = await this.findAssignableRole(
        homeRole.appId,
        body.roleId,
        transaction,
      );
      const email = body.email.trim().toLowerCase();
      const user = await transaction.user.findFirst({
        where: {
          email: { equals: email, mode: 'insensitive' },
          status: 'active',
          deletedAt: null,
        },
      });
      if (!user || !isEmail(user.email ?? '')) {
        throw new BadRequestException(
          'An active user with a valid sign-in email is required',
        );
      }

      const existing = await transaction.tenantMembership.findFirst({
        where: {
          appId: homeRole.appId,
          tenantId: null,
          userId: user.id,
          roleId: role.id,
        },
      });
      const membership = existing
        ? await transaction.tenantMembership.update({
            where: { id: existing.id },
            data: { status: 'active' },
          })
        : await transaction.tenantMembership.create({
            data: {
              appId: homeRole.appId,
              tenantId: null,
              userId: user.id,
              roleId: role.id,
              status: 'active',
            },
          });
      if (existing?.status !== 'active') {
        await this.revokeUserSessions(user.id, transaction);
      }
      await transaction.auditLog.create({
        data: {
          appId: homeRole.appId,
          userId: tenantContext?.userId,
          action: 'platform.member.bind',
          resource: 'platform_members',
          resourceId: membership.id,
          after: {
            userId: user.id,
            roleId: role.id,
            roleKey: role.roleKey,
          } as never,
        },
      });
      return {
        ...membership,
        user: this.toUserSummary(user),
        role: this.toRoleSummary(role),
      };
    });
  }

  async updateMember(
    membershipId: string,
    body: UpdatePlatformMemberDto,
    tenantContext?: TenantContext,
  ) {
    this.assertSuperAdmin(tenantContext);
    if (!body.roleId && !body.status) {
      throw new BadRequestException('roleId or status is required');
    }
    return this.prisma.$transaction(async (transaction) => {
      const homeRole = await this.getHomePlatformRole(
        tenantContext,
        transaction,
      );
      const membership = await transaction.tenantMembership.findFirst({
        where: {
          id: membershipId,
          appId: homeRole.appId,
          tenantId: null,
        },
      });
      if (!membership) {
        throw new NotFoundException('Platform member not found');
      }
      const existingRole = await transaction.role.findFirst({
        where: {
          id: membership.roleId,
          appId: homeRole.appId,
          tenantId: null,
          dataScope: 'platform',
        },
      });
      if (!existingRole) {
        throw new NotFoundException('Platform member not found');
      }
      const nextRole = body.roleId
        ? await this.findAssignableRole(
            homeRole.appId,
            body.roleId,
            transaction,
          )
        : existingRole;
      const updated = await transaction.tenantMembership.update({
        where: { id: membership.id },
        data: omitUndefined({
          roleId: body.roleId,
          status: body.status,
        }),
      });
      if (
        (body.roleId && body.roleId !== membership.roleId) ||
        (body.status && body.status !== membership.status)
      ) {
        await this.revokeUserSessions(membership.userId, transaction);
      }
      await transaction.auditLog.create({
        data: {
          appId: homeRole.appId,
          userId: tenantContext?.userId,
          action: 'platform.member.update',
          resource: 'platform_members',
          resourceId: membership.id,
          before: {
            userId: membership.userId,
            roleId: membership.roleId,
            status: membership.status,
          } as never,
          after: {
            userId: updated.userId,
            roleId: updated.roleId,
            roleKey: nextRole.roleKey,
            status: updated.status,
          } as never,
        },
      });
      return (await this.attachMemberRelations([updated], transaction))[0];
    });
  }

  private async getHomePlatformRole(
    tenantContext?: TenantContext,
    prisma: Pick<
      Prisma.TransactionClient,
      'role' | 'tenantMembership'
    > = this.prisma,
  ) {
    const roleIds = tenantContext?.roleIds ?? [];
    if (!tenantContext?.userId || !roleIds.length) {
      throw new ForbiddenException('Platform role binding is required');
    }
    const membership = await prisma.tenantMembership.findFirst({
      where: {
        userId: tenantContext.userId,
        roleId: { in: roleIds },
        tenantId: null,
        status: 'active',
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) {
      throw new ForbiddenException('Platform role binding is required');
    }
    const role = await prisma.role.findFirst({
      where: {
        id: membership.roleId,
        appId: membership.appId,
        tenantId: null,
        dataScope: 'platform',
        status: 'active',
      },
    });
    if (!role || !role.appId) {
      throw new ForbiddenException('Platform role binding is invalid');
    }
    return role as Role & { appId: string };
  }

  private platformRoles(appId: string) {
    return this.prisma.role.findMany({
      where: {
        appId,
        tenantId: null,
        dataScope: 'platform',
        status: 'active',
        roleKey: { startsWith: 'platform_' },
      },
      orderBy: [{ isBuiltin: 'desc' }, { name: 'asc' }],
    });
  }

  private async findAssignableRole(
    appId: string,
    roleId: string,
    prisma: Pick<Prisma.TransactionClient, 'role'> = this.prisma,
  ) {
    const role = await prisma.role.findUnique({ where: { id: roleId } });
    if (
      !role ||
      role.appId !== appId ||
      role.tenantId !== null ||
      role.dataScope !== 'platform' ||
      role.status !== 'active' ||
      !role.roleKey.startsWith('platform_')
    ) {
      throw new BadRequestException(
        'Only active platform roles from the platform workspace can be assigned',
      );
    }
    return role as Role & { appId: string };
  }

  private async attachMemberRelations<
    T extends { userId: string; roleId: string },
  >(
    memberships: T[],
    prisma: Pick<Prisma.TransactionClient, 'role' | 'user'> = this.prisma,
  ): Promise<
    Array<
      T & {
        user: {
          id: string;
          email: string | null;
          displayName: string | null;
          status: string;
        } | null;
        role: {
          id: string;
          name: string;
          roleKey: string;
          status: string;
        } | null;
      }
    >
  > {
    if (!memberships.length) return [];
    const [users, roles] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: memberships.map(({ userId }) => userId) } },
        select: {
          id: true,
          email: true,
          displayName: true,
          status: true,
        },
      }),
      prisma.role.findMany({
        where: { id: { in: memberships.map(({ roleId }) => roleId) } },
        select: {
          id: true,
          name: true,
          roleKey: true,
          status: true,
        },
      }),
    ]);
    return memberships.map((membership) => ({
      ...membership,
      user: users.find((user) => user.id === membership.userId) ?? null,
      role: roles.find((role) => role.id === membership.roleId) ?? null,
    }));
  }

  private toUserSummary(user: {
    id: string;
    email: string | null;
    displayName: string | null;
    status: string;
  }) {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      status: user.status,
    };
  }

  private toRoleSummary(role: Role) {
    return {
      id: role.id,
      name: role.name,
      roleKey: role.roleKey,
      status: role.status,
    };
  }

  private async revokeUserSessions(
    userId: string,
    prisma: Pick<Prisma.TransactionClient, 'user'> = this.prisma,
  ) {
    await prisma.user.updateMany({
      where: { id: userId },
      data: { authVersion: { increment: 1 } },
    });
  }

  private assertSuperAdmin(tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        'Only platform super administrators can manage platform members',
      );
    }
  }
}
