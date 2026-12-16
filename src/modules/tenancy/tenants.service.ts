import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Prisma, Role, Tenant, TenantMembership } from '@prisma/client';
import { isEmail, minLength } from 'class-validator';
import { sanitizeAuditRecord } from '../../common/audit-sanitizer';
import { resolveWhitelistedListSort } from '../../common/list-sort';
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from '../../common/prisma-list';
import { TENANT_ROLE_TEMPLATES } from '../../common/tenant-role-templates';
import { TenantContext } from '../../common/types/authenticated-request';
import { isValidRoleMembership } from '../../common/tenant-context';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';
import { AuthPolicyService } from '../auth/auth-policy.service';
import { WalletPointsService } from '../usage/wallet-points.service';
import {
  AddTenantMemberDto,
  CreateTenantDto,
  ListTenantMembersDto,
  ListTenantsDto,
  TenantLifecycleActionDto,
  TenantSummaryQueryDto,
  UpdateTenantDto,
  UpdateTenantMemberDto,
} from './dto/tenant.dto';
import {
  TenantLifecycleAction,
  TenantLifecycleActionResponse,
  TenantOverviewResponse,
  TenantSummaryCounts,
} from './tenancy.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PAGE_SIZE = 100;
const TENANT_LIST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'name',
  'status',
  'expiredAt',
] as const;

const MENU_PERMISSION_OVERRIDES: Record<string, string> = {
  dashboard: 'dashboard.read',
  'system.audit': 'system.audit.read',
};

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authPolicy?: AuthPolicyService,
    @Optional() private readonly walletPoints?: WalletPointsService,
  ) {}

  list(query: ListTenantsDto, tenantContext?: TenantContext) {
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.pageSize ?? 20)));
    const { skip, take } = buildPagination({ page, pageSize });
    const scope = tenantScopedQuery(query, tenantContext);
    const search = query.search?.trim();

    let statusFilter: string | undefined;
    let deletedAtFilter: null | { not: null } | undefined = null;
    if (query.status === 'archived') {
      deletedAtFilter = { not: null };
    } else if (query.status === 'suspended') {
      statusFilter = 'disabled';
    } else if (query.status === 'all') {
      deletedAtFilter = undefined;
    } else if (query.status) {
      statusFilter = query.status;
    }

    const now = new Date();
    const expiredAtFilter = query.expiring7d
      ? { gte: now, lte: new Date(now.getTime() + 7 * DAY_MS) }
      : undefined;
    const orderBy = resolveWhitelistedListSort(
      query,
      TENANT_LIST_SORT_FIELDS,
      { field: 'createdAt', direction: 'desc' },
    ).map(({ field, direction }) => ({ [field]: direction })) as Prisma.TenantOrderByWithRelationInput[];

    return this.prisma.tenant.findMany({
      where: omitUndefined({
        appId: scope.appId,
        id: scope.tenantId,
        status: statusFilter,
        deletedAt: deletedAtFilter,
        expiredAt: expiredAtFilter,
        OR: search
          ? [
              { name: { contains: search, mode: 'insensitive' } },
              { contactName: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ]
          : undefined,
      }),
      skip,
      take,
      orderBy,
    });
  }

  async summary(
    query: TenantSummaryQueryDto,
    tenantContext?: TenantContext,
  ): Promise<TenantSummaryCounts> {
    const scope = tenantScopedQuery(query, tenantContext);
    const baseScope = omitUndefined({
      appId: scope.appId,
      id: scope.tenantId,
    });
    const now = new Date();
    const in7d = new Date(now.getTime() + 7 * DAY_MS);

    const [all, active, suspended, archived, expiring7d] = await Promise.all([
      this.prisma.tenant.count({ where: baseScope }),
      this.prisma.tenant.count({
        where: { ...baseScope, status: 'active', deletedAt: null },
      }),
      this.prisma.tenant.count({
        where: { ...baseScope, status: 'disabled', deletedAt: null },
      }),
      this.prisma.tenant.count({
        where: { ...baseScope, deletedAt: { not: null } },
      }),
      this.prisma.tenant.count({
        where: {
          ...baseScope,
          deletedAt: null,
          status: { not: 'disabled' },
          expiredAt: { gte: now, lte: in7d },
        },
      }),
    ]);

    return { all, active, suspended, archived, expiring7d };
  }

  async overview(
    id: string,
    tenantContext?: TenantContext,
  ): Promise<TenantOverviewResponse> {
    if (!tenantContext) {
      throw new ForbiddenException('Tenant context is required');
    }
    const tenant = await this.prisma.tenant.findFirst({ where: { id } });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }
    assertTenantScopedAccess(
      { appId: tenant.appId, tenantId: tenant.id },
      tenantContext,
      'Tenant is outside current context',
    );

    const now = new Date();
    const since30d = new Date(now.getTime() - 30 * DAY_MS);
    const scope = { appId: tenant.appId, tenantId: tenant.id };

    const [
      memberCount,
      totalMemberCount,
      subscription,
      buckets,
      recentOrdersCount,
      recentAudits,
    ] = await Promise.all([
      this.prisma.tenantMembership.count({
        where: { ...scope, status: 'active' },
      }),
      this.prisma.tenantMembership.count({
        where: scope,
      }),
      this.prisma.subscription.findFirst({
        where: {
          ...scope,
          status: { in: ['active', 'trialing'] },
        },
        orderBy: { endAt: 'desc' },
      }),
      this.prisma.quotaBucket.findMany({
        where: {
          ...scope,
          periodEnd: { gte: now },
        },
        orderBy: { periodEnd: 'asc' },
        take: 20,
      }),
      this.prisma.order.count({
        where: {
          ...scope,
          createdAt: { gte: since30d },
        },
      }),
      this.prisma.auditLog.findMany({
        where: scope,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          userId: true,
          before: true,
          after: true,
          createdAt: true,
        },
      }),
    ]);

    const plan = subscription?.planId
      ? await this.prisma.plan.findUnique({
          where: { id: subscription.planId },
          select: { name: true },
        })
      : null;

    const totalLimit = buckets.reduce((sum, bucket) => sum + bucket.limit, 0);
    const totalUsed = buckets.reduce((sum, bucket) => sum + bucket.used, 0);
    const utilizationPercent =
      totalLimit > 0
        ? Math.round((totalUsed / totalLimit) * 1000) / 10
        : 0;

    return {
      tenant: {
        ...tenant,
        lifecycleStatus: this.resolveLifecycleStatus(tenant),
      },
      memberCount,
      totalMemberCount,
      activeSubscription: subscription
        ? {
            id: subscription.id,
            planId: subscription.planId,
            planName: plan?.name ?? null,
            status: subscription.status,
            startAt: subscription.startAt.toISOString(),
            endAt: subscription.endAt.toISOString(),
            autoRenew: subscription.autoRenew,
          }
        : null,
      quotaSummary: {
        totalBuckets: buckets.length,
        totalLimit,
        totalUsed,
        utilizationPercent,
        buckets: buckets.map((bucket) => ({
          id: bucket.id,
          featureKey: bucket.featureKey,
          metric: bucket.metric,
          limit: bucket.limit,
          used: bucket.used,
          periodStart: bucket.periodStart.toISOString(),
          periodEnd: bucket.periodEnd.toISOString(),
        })),
      },
      recentOrdersCount,
      recentAudits: recentAudits.map((entry) =>
        sanitizeAuditRecord({
          ...entry,
          createdAt: entry.createdAt.toISOString(),
        }),
      ),
    };
  }

  async suspend(
    id: string,
    body: TenantLifecycleActionDto,
    tenantContext?: TenantContext,
  ): Promise<TenantLifecycleActionResponse> {
    return this.runLifecycleTransition(id, 'suspend', body, tenantContext);
  }

  async restore(
    id: string,
    body: TenantLifecycleActionDto,
    tenantContext?: TenantContext,
  ): Promise<TenantLifecycleActionResponse> {
    return this.runLifecycleTransition(id, 'restore', body, tenantContext);
  }

  async archive(
    id: string,
    body: TenantLifecycleActionDto,
    tenantContext?: TenantContext,
  ): Promise<TenantLifecycleActionResponse> {
    return this.runLifecycleTransition(id, 'archive', body, tenantContext);
  }

  private async runLifecycleTransition(
    id: string,
    action: TenantLifecycleAction,
    body: TenantLifecycleActionDto,
    tenantContext?: TenantContext,
  ): Promise<TenantLifecycleActionResponse> {
    if (!tenantContext) {
      throw new ForbiddenException('Tenant context is required');
    }
    const reason = body?.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Reason is required');
    }

    return this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findFirst({ where: { id } });
      if (!tenant) {
        throw new NotFoundException('Tenant not found');
      }
      assertTenantScopedAccess(
        { appId: tenant.appId, tenantId: tenant.id },
        tenantContext,
        'Tenant is outside current context',
      );

      const nextData = this.resolveLifecycleTransitionData(tenant, action);
      const updated = await tx.tenant.update({
        where: { id },
        data: nextData as never,
      });

      const revocation =
        action === 'suspend' || action === 'archive'
          ? await this.revokeTenantSessions(id, tx)
          : { revokedUsers: 0, revokedSessions: 0 };

      const audit = await tx.auditLog.create({
        data: {
          appId: tenant.appId,
          tenantId: tenant.id,
          userId: tenantContext.userId,
          action: `tenant.${action}`,
          resource: 'tenants',
          resourceId: tenant.id,
          before: {
            status: tenant.status,
            deletedAt: tenant.deletedAt ? tenant.deletedAt.toISOString() : null,
          } as never,
          after: {
            status: updated.status,
            deletedAt: updated.deletedAt ? updated.deletedAt.toISOString() : null,
            reason,
            revokedUsers: revocation.revokedUsers,
            revokedSessions: revocation.revokedSessions,
          } as never,
        },
      });

      return {
        tenant: updated,
        action,
        reason,
        revokedUsers: revocation.revokedUsers,
        revokedSessions: revocation.revokedSessions,
        auditLogId: audit?.id ?? null,
      };
    });
  }

  private resolveLifecycleTransitionData(
    tenant: Tenant,
    action: TenantLifecycleAction,
  ) {
    if (action === 'suspend') {
      if (tenant.deletedAt !== null) {
        throw new BadRequestException(
          'Archived tenant cannot be suspended; restore it first',
        );
      }
      if (tenant.status === 'disabled') {
        throw new BadRequestException('Tenant is already suspended');
      }
      return { status: 'disabled', deletedAt: null };
    }

    if (action === 'restore') {
      if (tenant.deletedAt === null && tenant.status === 'active') {
        throw new BadRequestException('Tenant is already active');
      }
      if (tenant.deletedAt === null && tenant.status !== 'disabled') {
        throw new BadRequestException(
          'Only suspended or archived tenants can be restored',
        );
      }
      return { status: 'active', deletedAt: null };
    }

    if (tenant.deletedAt !== null) {
      throw new BadRequestException('Tenant is already archived');
    }
    return { status: 'disabled', deletedAt: new Date() };
  }

  private resolveLifecycleStatus(tenant: Tenant) {
    if (tenant.deletedAt) return 'archived';
    if (tenant.status === 'disabled') return 'suspended';
    return tenant.status;
  }

  async create(body: CreateTenantDto, tenantContext?: TenantContext) {
    const { initializeRoles, owner, ...tenantInput } = body;
    if (
      !tenantContext?.isSuperAdmin &&
      !tenantContext?.isAppScope &&
      !tenantContext?.isPlatform
    ) {
      throw new ForbiddenException(
        'Only platform or app administrators can create tenants',
      );
    }
    if (owner && initializeRoles === false) {
      throw new BadRequestException(
        'Tenant roles must be initialized before an owner can be assigned',
      );
    }
    if (owner && !tenantContext.isSuperAdmin) {
      throw new ForbiddenException(
        'Only platform super administrators can assign tenant owners',
      );
    }
    const appId = tenantContext.isSuperAdmin ? body.appId : tenantContext.appId;
    if (!appId) {
      throw new BadRequestException('An active app is required for a tenant');
    }
    return this.prisma.$transaction(async (tx) => {
      const app = await tx.app.findFirst({
        where: { id: appId, status: 'active' },
      });
      if (!app) {
        throw new BadRequestException('An active app is required for a tenant');
      }
      const tenant = await tx.tenant.create({ data: { ...tenantInput, appId } as never });
      const roles = initializeRoles === false
        ? []
        : await this.initializeRolesWithClient(tenant.id, tenantContext, tx);

      let ownerMembership: TenantMembership | null = null;
      if (owner) {
        const ownerRole = roles.find((role) => role.roleKey === 'tenant_owner');
        if (!ownerRole) {
          throw new BadRequestException('Tenant owner role was not initialized');
        }
        ownerMembership = await this.bindTenantMember(
          tenant,
          { ...owner, roleId: ownerRole.id },
          tenantContext,
          tx,
        );
      }

      return { tenant, roles, ownerMembership };
    });
  }

  async createSelfServiceTenant(input: {
    appId: string;
    email: string;
    displayName?: string;
    passwordHash: string;
    workspaceName: string;
    giftCredits: number;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const app = await tx.app.findFirst({
        where: { id: input.appId, status: 'active', deletedAt: null },
        select: { id: true, name: true },
      });
      if (!app) {
        throw new BadRequestException('Registration target app is unavailable');
      }

      const existingUser = await tx.user.findFirst({
        where: {
          email: { equals: input.email, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (existingUser) {
        return {
          created: false as const,
          user: existingUser,
          tenant: null,
        };
      }

      const user = await tx.user.create({
        data: {
          email: input.email,
          displayName: input.displayName,
          passwordHash: input.passwordHash,
          status: 'active',
        },
        select: { id: true, email: true },
      });
      const tenant = await tx.tenant.create({
        data: {
          appId: app.id,
          name: input.workspaceName,
          tenantType: 'self_service',
          contactName: input.displayName,
          email: input.email,
          status: 'active',
          source: 'self_registration',
        },
      });
      const registrationContext: TenantContext = {
        appId: app.id,
        tenantId: null,
        userId: user.id,
        isPlatform: true,
        isSuperAdmin: true,
        isAppScope: false,
        roleIds: [],
      };
      const roles = await this.initializeRolesWithClient(
        tenant.id,
        registrationContext,
        tx,
      );
      const ownerRole = roles.find(
        (role) => role.roleKey === 'tenant_owner',
      );
      if (!ownerRole) {
        throw new BadRequestException('Tenant owner role was not initialized');
      }
      await tx.tenantMembership.create({
        data: {
          appId: app.id,
          tenantId: tenant.id,
          userId: user.id,
          roleId: ownerRole.id,
          status: 'active',
        },
      });
      if (input.giftCredits > 0) {
        if (!this.walletPoints) {
          throw new BadRequestException(
            'Registration gift credits are not available',
          );
        }
        await this.walletPoints.creditPointsInTransaction(tx, {
          appId: app.id,
          tenantId: tenant.id,
          points: input.giftCredits,
          type: 'gift',
          idempotencyKey: `registration:${user.id}`,
          referenceType: 'self_registration',
          referenceId: user.id,
          note: 'Self-registration welcome credits',
          createdBy: user.id,
        });
      }

      return {
        created: true as const,
        user,
        tenant,
        roles,
        ownerMembershipRoleId: ownerRole.id,
      };
    });
  }

  async get(id: string, tenantContext?: TenantContext) {
    return this.assertTenantAccess(id, tenantContext);
  }

  async update(
    id: string,
    body: UpdateTenantDto | { status: 'active' | 'disabled' },
    tenantContext?: TenantContext,
  ) {
    const tenant = await this.assertTenantAccess(id, tenantContext);
    const updated = await this.prisma.tenant.update({
      where: { id },
      data: body as UpdateTenantDto as never,
    });
    if (body.status && body.status !== tenant.status) {
      await this.revokeTenantSessions(id);
    }
    return updated;
  }

  async roles(tenantId: string, tenantContext?: TenantContext) {
    const tenant = await this.assertTenantAccess(tenantId, tenantContext);
    return this.prisma.role.findMany({
      where: {
        appId: tenant.appId,
        OR: [
          { tenantId },
          {
            tenantId: null,
            isBuiltin: true,
            roleKey: {
              in: ['tenant_owner', 'tenant_admin', 'tenant_member', 'readonly'],
            },
          },
        ],
        status: 'active',
      },
      orderBy: [{ isBuiltin: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async initializeRoles(tenantId: string, tenantContext?: TenantContext) {
    return this.prisma.$transaction((tx) =>
      this.initializeRolesWithClient(tenantId, tenantContext, tx),
    );
  }

  private async initializeRolesWithClient(
    tenantId: string,
    tenantContext: TenantContext | undefined,
    tx: Prisma.TransactionClient,
  ) {
    const tenant = await this.assertTenantAccess(tenantId, tenantContext, tx);
    const createdRoles: Role[] = [];

    for (const template of TENANT_ROLE_TEMPLATES) {
      const existing = await tx.role.findFirst({
        where: {
          appId: tenant.appId,
          tenantId,
          roleKey: template.roleKey,
        },
      });
      const role =
        existing ??
        (await tx.role.create({
          data: {
            appId: tenant.appId,
            tenantId,
            roleKey: template.roleKey,
            name: template.name,
            dataScope: template.dataScope,
            isBuiltin: true,
            status: 'active',
          },
        }));

      const permissions = await tx.permission.findMany({
        where: {
          permissionKey: { in: template.permissions },
          status: 'active',
        },
      });
      await tx.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId: role.id,
          permissionId: permission.id,
        })),
        skipDuplicates: true,
      });
      await this.grantTemplateMenus(
        role.id,
        permissions.map((permission) => permission.permissionKey),
        tx,
      );

      createdRoles.push(role);
    }

    return createdRoles;
  }

  private async grantTemplateMenus(
    roleId: string,
    permissionKeys: string[],
    tx: Prisma.TransactionClient,
  ) {
    const menus = await tx.menu.findMany({
      where: { status: 'active' },
      select: { id: true, menuKey: true, parentId: true, permissionKey: true },
    });
    const menusById = new Map(menus.map((menu) => [menu.id, menu]));
    const permissionKeySet = new Set(permissionKeys);
    const menuIds = new Set<string>();
    const requiredPermissionFor = (menu: (typeof menus)[number]) =>
      MENU_PERMISSION_OVERRIDES[menu.menuKey] ?? menu.permissionKey;

    for (const menu of menus) {
      const requiredPermission = requiredPermissionFor(menu);
      if (!requiredPermission || !permissionKeySet.has(requiredPermission)) {
        continue;
      }
      menuIds.add(menu.id);
      let parentId = menu.parentId;
      while (parentId) {
        const parent = menusById.get(parentId);
        if (
          !parent ||
          (requiredPermissionFor(parent) &&
            !permissionKeySet.has(requiredPermissionFor(parent)!))
        ) {
          break;
        }
        menuIds.add(parent.id);
        parentId = parent.parentId;
      }
    }

    await tx.roleMenu.createMany({
      data: [...menuIds].map((menuId) => ({ roleId, menuId })),
      skipDuplicates: true,
    });
  }

  async members(
    tenantId: string,
    query: ListTenantMembersDto,
    tenantContext?: TenantContext,
  ) {
    const tenant = await this.assertTenantAccess(tenantId, tenantContext);
    const { skip, take } = buildPagination(query);
    const where = omitUndefined({
      appId: tenant.appId,
      tenantId,
      status: query.status,
    });
    const memberships = await this.prisma.tenantMembership.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
    });
    const [total, users, roles] = await Promise.all([
      this.prisma.tenantMembership.count({ where }),
      this.prisma.user.findMany({
        where: {
          id: { in: memberships.map((membership) => membership.userId) },
        },
        select: {
          id: true,
          email: true,
          phone: true,
          displayName: true,
          avatarUrl: true,
          status: true,
        },
      }),
      this.prisma.role.findMany({
        where: {
          id: { in: memberships.map((membership) => membership.roleId) },
        },
      }),
    ]);

    const items = memberships.map((membership) => ({
      ...membership,
      user: users.find((user) => user.id === membership.userId),
      role: roles.find((role) => role.id === membership.roleId),
    }));
    return buildPaginatedResponse(items, query, total);
  }

  async addMember(
    tenantId: string,
    body: AddTenantMemberDto,
    tenantContext?: TenantContext,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const tenant = await this.assertTenantAccess(tenantId, tenantContext, tx);
      return this.bindTenantMember(tenant, body, tenantContext, tx);
    });
  }

  private async bindTenantMember(
    tenant: Tenant,
    body: AddTenantMemberDto,
    tenantContext: TenantContext | undefined,
    tx: Prisma.TransactionClient,
  ) {
    const tenantId = tenant.id;
    const role = await tx.role.findUnique({ where: { id: body.roleId } });
    if (!role) throw new BadRequestException('Role not found');
    if (role.appId !== tenant.appId) {
      throw new BadRequestException('Role belongs to another app');
    }
    const roleIsTenantTemplate =
      role.tenantId === null &&
      role.isBuiltin &&
      role.appId === tenant.appId &&
      ['tenant_owner', 'tenant_admin', 'tenant_member', 'readonly'].includes(
        role.roleKey,
      );
    if (role.tenantId !== tenantId && !roleIsTenantTemplate) {
      throw new BadRequestException('Role belongs to another tenant');
    }
    if (
      role.status !== 'active' ||
      role.dataScope === 'platform' ||
      role.roleKey.startsWith('platform_')
    ) {
      throw new BadRequestException('Platform roles cannot be assigned to tenant members');
    }

    await this.assertDelegationAllowed(role, tenantContext, tx);
    const userId = await this.resolveMemberUser(body, tx);
    return tx.tenantMembership.upsert({
      where: {
        appId_tenantId_userId_roleId: {
          appId: tenant.appId,
          tenantId,
          userId,
          roleId: body.roleId,
        },
      },
      update: { status: 'active' },
      create: {
        appId: tenant.appId,
        tenantId,
        userId,
        roleId: body.roleId,
        status: 'active',
      },
    });
  }

  async updateMember(
    tenantId: string,
    membershipId: string,
    body: UpdateTenantMemberDto,
    tenantContext?: TenantContext,
  ) {
    const tenant = await this.assertTenantAccess(tenantId, tenantContext);
    const membership = await this.prisma.tenantMembership.findUnique({
      where: { id: membershipId },
    });
    if (
      !membership ||
      membership.tenantId !== tenantId ||
      membership.appId !== tenant.appId
    ) {
      throw new NotFoundException('Tenant member not found');
    }

    if (!tenantContext?.isSuperAdmin) {
      const existingRole = await this.prisma.role.findUnique({
        where: { id: membership.roleId },
      });
      if (!existingRole) {
        throw new ForbiddenException('Role delegation is not allowed');
      }
      await this.assertDelegationAllowed(existingRole, tenantContext);
    }

    if (body.roleId) {
      const role = await this.prisma.role.findUnique({ where: { id: body.roleId } });
      if (!role) throw new BadRequestException('Role not found');
      if (role.appId !== tenant.appId) {
        throw new BadRequestException('Role belongs to another app');
      }
      const roleIsTenantTemplate =
        role.tenantId === null &&
        role.isBuiltin &&
        role.appId === tenant.appId &&
        ['tenant_owner', 'tenant_admin', 'tenant_member', 'readonly'].includes(
          role.roleKey,
        );
      if (role.tenantId !== tenantId && !roleIsTenantTemplate) {
        throw new BadRequestException('Role belongs to another tenant');
      }
      if (
        role.status !== 'active' ||
        role.dataScope === 'platform' ||
        role.roleKey.startsWith('platform_')
      ) {
        throw new BadRequestException('Platform roles cannot be assigned to tenant members');
      }
      await this.assertDelegationAllowed(role, tenantContext);
    }

    const updated = await this.prisma.tenantMembership.update({
      where: { id: membershipId },
      data: body as never,
    });
    if (
      (body.status && body.status !== membership.status) ||
      (body.roleId && body.roleId !== membership.roleId)
    ) {
      await this.revokeUserSessions(
        membership.userId,
        membership.appId,
        membership.tenantId,
      );
    }
    return updated;
  }

  private async assertTenantAccess(
    id: string,
    tenantContext?: TenantContext,
    prisma: Pick<Prisma.TransactionClient, 'tenant'> = this.prisma,
  ) {
    if (!tenantContext) {
      throw new ForbiddenException('Tenant context is required');
    }
    if (tenantContext.isPlatform) {
      const tenant = await this.findTenantOrThrow(id, prisma);
      if (
        (!tenantContext.isSuperAdmin &&
          tenantContext.appId &&
          tenant.appId !== tenantContext.appId) ||
        (tenantContext.tenantId && id !== tenantContext.tenantId)
      ) {
        throw new ForbiddenException('Tenant is outside current app context');
      }
      return tenant;
    }
    if (tenantContext.isAppScope && tenantContext.appId) {
      const tenant = await this.findTenantOrThrow(id, prisma);
      if (tenant.appId !== tenantContext.appId) {
        throw new ForbiddenException('Tenant is outside current app context');
      }
      return tenant;
    }
    if (
      !tenantContext.appId ||
      !tenantContext.tenantId ||
      tenantContext.tenantId !== id
    ) {
      throw new ForbiddenException('Tenant is outside current context');
    }
    const tenant = await this.findTenantOrThrow(id, prisma);
    if (tenant.appId !== tenantContext.appId) {
      throw new ForbiddenException('Tenant is outside current app context');
    }
    return tenant;
  }

  private async findTenantOrThrow(
    id: string,
    prisma: Pick<Prisma.TransactionClient, 'tenant'>,
  ) {
    const tenant = await prisma.tenant.findFirst({
      where: { id, deletedAt: null },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  private async resolveMemberUser(
    body: AddTenantMemberDto,
    prisma: Pick<Prisma.TransactionClient, 'user'>,
  ) {
    if (!body.userId && !body.email && !body.phone) {
      throw new BadRequestException('userId, email, or phone is required');
    }

    const existing = await prisma.user.findUnique({
      where: body.userId ? { id: body.userId }
        : body.email ? { email: body.email }
        : { phone: body.phone },
    });
    if (existing) {
      if (existing.status !== 'active' || existing.deletedAt || !isEmail(existing.email ?? '')) {
        throw new BadRequestException('Existing user must be active and have a valid sign-in email');
      }
      return existing.id;
    }
    if (body.userId) throw new BadRequestException('User not found');
    if (!body.email || !isEmail(body.email)) {
      throw new BadRequestException('A valid sign-in email is required to create a member');
    }
    if (!body.password || !minLength(body.password, 8)) {
      throw new BadRequestException('A password of at least 8 characters is required to create a member');
    }
    if (Buffer.byteLength(body.password, 'utf8') > 72) {
      throw new BadRequestException('Member password must be at most 72 UTF-8 bytes');
    }
    await this.authPolicy?.assertPassword(body.password, 'Member password');

    const passwordHash = await bcrypt.hash(body.password, 12);
    const user = await prisma.user.create({
      data: {
        email: body.email,
        phone: body.phone,
        displayName: body.displayName,
        passwordHash,
        status: 'active',
      },
    });
    return user.id;
  }

  private async assertDelegationAllowed(
    targetRole: Role,
    tenantContext?: TenantContext,
    prisma: Pick<
      Prisma.TransactionClient,
      'role' | 'rolePermission' | 'tenantMembership' | 'permission'
    > = this.prisma,
  ) {
    const callerRoleIds = tenantContext?.roleIds ?? [];
    if (!tenantContext?.userId || !callerRoleIds.length) {
      throw new ForbiddenException('Role delegation is not allowed');
    }
    const roles = await prisma.role.findMany({
      where: { id: { in: callerRoleIds }, status: 'active' },
    });
    const callerRoles = roles.filter((role) => callerRoleIds.includes(role.id));
    const callerMemberships = await prisma.tenantMembership.findMany({
      where: {
        userId: tenantContext.userId,
        status: 'active',
        roleId: { in: callerRoleIds },
      },
    });
    const validCallerRoleIds = new Set(
      callerMemberships
        .filter((membership) =>
          (tenantContext?.isPlatform
            ? membership.tenantId === null
            : tenantContext?.isAppScope
              ? membership.appId === tenantContext.appId &&
                membership.tenantId === null
              : membership.appId === tenantContext?.appId &&
                membership.tenantId === tenantContext?.tenantId) &&
            isValidRoleMembership(
              membership,
              roles.find((role) => role.id === membership.roleId),
            ),
        )
        .filter((membership) => {
          if (tenantContext?.isSuperAdmin) return false;
          if (tenantContext?.isPlatform) {
            return roles.some(
              (role) =>
                role.id === membership.roleId &&
                role.dataScope === 'platform' &&
                role.tenantId === null,
            );
          }
          if (!tenantContext?.isAppScope) return true;
          return roles.some(
            (role) =>
              role.id === membership.roleId &&
              role.dataScope === 'app' &&
              role.tenantId === null,
          );
        })
        .map((membership) => membership.roleId),
    );
    const validSuperAdminRoleIds = new Set(
      callerMemberships
        .filter((membership) => membership.tenantId === null)
        .filter((membership) =>
          isValidRoleMembership(
            membership,
            roles.find((role) => role.id === membership.roleId),
          ),
        )
        .map((membership) => membership.roleId),
    );
    const isPlatformSuperAdmin = Boolean(
      tenantContext?.isPlatform &&
        callerRoles.some(
          (role) =>
            role.roleKey === 'platform_super_admin' &&
            role.dataScope === 'platform' &&
            role.tenantId === null &&
            validSuperAdminRoleIds.has(role.id),
        ),
    );
    if (isPlatformSuperAdmin) {
      return;
    }
    if (!validCallerRoleIds.size) {
      throw new ForbiddenException('Role delegation is not allowed');
    }
    if (
      targetRole.dataScope === 'platform' ||
      targetRole.roleKey.startsWith('platform_') ||
      (targetRole.dataScope === 'app' && !tenantContext?.isAppScope)
    ) {
      throw new ForbiddenException('Role delegation is not allowed');
    }
    const [callerGrants, targetGrants] = await Promise.all([
      prisma.rolePermission.findMany({
        where: { roleId: { in: [...validCallerRoleIds] } },
        select: { permissionId: true },
      }),
      prisma.rolePermission.findMany({
        where: { roleId: targetRole.id },
        select: { permissionId: true },
      }),
    ]);
    const callerPermissions = new Set(
      callerGrants.map((grant) => grant.permissionId),
    );
    const activePermissions = await prisma.permission.findMany({
      where: {
        id: { in: [...callerPermissions] },
        status: 'active',
      },
      select: { id: true },
    });
    const activePermissionIds = new Set(
      activePermissions.map((permission) => permission.id),
    );
    if (!targetGrants.every((grant) => callerPermissions.has(grant.permissionId))) {
      throw new ForbiddenException(
        'Cannot assign a role with permissions outside your current scope',
      );
    }
    if (
      !targetGrants.every((grant) => activePermissionIds.has(grant.permissionId))
    ) {
      throw new ForbiddenException('Cannot assign a role with inactive permissions');
    }
    if (targetRole.roleKey === 'tenant_owner') {
      throw new ForbiddenException('Only platform super administrators can assign tenant owners');
    }
  }

  private async revokeUserSessions(
    userId: string,
    appId: string,
    tenantId: string | null,
  ) {
    await this.prisma.userSession.updateMany({
      where: {
        userId,
        appId,
        ...(tenantId ? { tenantId } : {}),
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
        revokedReason: 'membership_changed',
      },
    });
  }

  private async revokeTenantSessions(
    tenantId: string,
    prisma: Pick<Prisma.TransactionClient, 'userSession'> = this.prisma,
  ): Promise<{ revokedUsers: number; revokedSessions: number }> {
    const activeUsers = await prisma.userSession.findMany({
      where: { tenantId, revokedAt: null },
      select: { userId: true },
      distinct: ['userId'],
    });
    const sessions = await prisma.userSession.updateMany({
      where: { tenantId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: 'tenant_lifecycle_changed',
      },
    });
    return {
      revokedUsers: activeUsers.length,
      revokedSessions: sessions.count,
    };
  }
}
