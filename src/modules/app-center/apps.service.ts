import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { isEmail } from "class-validator";
import { resolveWhitelistedListSort } from "../../common/list-sort";
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from "../../common/prisma-list";
import { TenantContext } from "../../common/types/authenticated-request";
import { PrismaService } from "../prisma/prisma.service";
import {
  AddAppMemberDto,
  CreateAppDto,
  ListAppMembersDto,
  ListAppsDto,
  UpdateAppDto,
  UpdateAppMemberDto,
} from "./dto/app.dto";

@Injectable()
export class AppsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListAppsDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const where: Prisma.AppWhereInput = omitUndefined({
      id: tenantContext?.isSuperAdmin ? undefined : tenantContext?.appId,
      status: query.status as never,
      appType: query.appType,
      OR: query.q
        ? [
            { name: { contains: query.q, mode: "insensitive" } },
            { appKey: { contains: query.q, mode: "insensitive" } },
            { domain: { contains: query.q, mode: "insensitive" } },
          ]
        : undefined,
    });
    const orderBy = resolveWhitelistedListSort(
      query,
      [
        "id",
        "createdAt",
        "updatedAt",
        "name",
        "status",
        "appKey",
        "appType",
        "domain",
      ] as const,
      { field: "createdAt", direction: "desc" },
    ).map(
      (item) =>
        ({
          [item.field]: item.direction,
        }) as Prisma.AppOrderByWithRelationInput,
    );
    const [items, total] = await Promise.all([
      this.prisma.app.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.app.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  create(body: CreateAppDto, tenantContext?: TenantContext) {
    if (tenantContext && !tenantContext.isSuperAdmin) {
      throw new ForbiddenException(
        "Only platform super administrators can create apps",
      );
    }
    this.assertNoDirectModuleOverrides(body.config);
    return this.prisma.app.create({ data: body as never });
  }

  async get(id: string, tenantContext?: TenantContext) {
    this.assertAppAccess(id, tenantContext);
    const app = await this.prisma.app.findUnique({ where: { id } });
    if (!app) throw new NotFoundException("App not found");
    return app;
  }

  update(
    id: string,
    body: UpdateAppDto | { status: "disabled" },
    tenantContext?: TenantContext,
  ) {
    this.assertAppAccess(id, tenantContext);
    if ("config" in body) {
      this.assertNoDirectModuleOverrides(body.config);
    }
    return this.prisma.$transaction(async (transaction) => {
      const previousApp = await transaction.app.findUniqueOrThrow({
        where: { id },
        select: { status: true },
      });
      const app = await transaction.app.update({
        where: { id },
        data: body as never,
      });
      if (previousApp.status === "active" && app.status !== "active") {
        const memberships = await transaction.tenantMembership.findMany({
          where: { appId: id },
          select: { userId: true },
        });
        await transaction.user.updateMany({
          where: { id: { in: memberships.map(({ userId }) => userId) } },
          data: { authVersion: { increment: 1 } },
        });
      }
      return app;
    });
  }

  private assertNoDirectModuleOverrides(config?: Record<string, unknown>) {
    if (config && Object.prototype.hasOwnProperty.call(config, "modules")) {
      throw new BadRequestException(
        "App module settings must be changed through the module management API",
      );
    }
  }

  async members(
    id: string,
    query: ListAppMembersDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformSuperAdmin(tenantContext);
    await this.findActiveAppOrThrow(id);
    const { skip, take } = buildPagination(query);
    const memberships = await this.prisma.tenantMembership.findMany({
      where: omitUndefined({
        appId: id,
        tenantId: null,
        status: query.status,
      }),
      skip,
      take,
      orderBy: { createdAt: "desc" },
    });
    return this.attachMemberRelations(memberships);
  }

  async memberRoles(id: string, tenantContext?: TenantContext) {
    this.assertPlatformSuperAdmin(tenantContext);
    await this.findActiveAppOrThrow(id);
    return this.prisma.role.findMany({
      where: {
        appId: id,
        tenantId: null,
        dataScope: "app",
        status: "active",
        NOT: { roleKey: { startsWith: "platform_" } },
      },
      orderBy: [{ isBuiltin: "desc" }, { name: "asc" }],
    });
  }

  async addMember(
    id: string,
    body: AddAppMemberDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformSuperAdmin(tenantContext);
    return this.prisma.$transaction(async (transaction) => {
      await this.findActiveAppOrThrow(id, transaction);
      const role = await this.findAssignableRoleOrThrow(
        id,
        body.roleId,
        transaction,
      );
      const email = body.email.trim().toLowerCase();
      const user = await transaction.user.findFirst({
        where: {
          email: { equals: email, mode: "insensitive" },
          status: "active",
          deletedAt: null,
        },
      });
      if (!user || !isEmail(user.email ?? "")) {
        throw new BadRequestException(
          "An active user with a valid sign-in email is required",
        );
      }

      const existing = await transaction.tenantMembership.findFirst({
        where: {
          appId: id,
          tenantId: null,
          userId: user.id,
          roleId: role.id,
        },
      });
      const membership = existing
        ? await transaction.tenantMembership.update({
            where: { id: existing.id },
            data: { status: "active" },
          })
        : await transaction.tenantMembership.create({
            data: {
              appId: id,
              tenantId: null,
              userId: user.id,
              roleId: role.id,
              status: "active",
            },
          });
      if (existing?.status !== "active") {
        await this.revokeUserSessions(user.id, id, transaction);
      }
      return {
        ...membership,
        user: this.toUserSummary(user),
        role: this.toRoleSummary(role),
      };
    });
  }

  async updateMember(
    id: string,
    membershipId: string,
    body: UpdateAppMemberDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformSuperAdmin(tenantContext);
    if (!body.roleId && !body.status) {
      throw new BadRequestException("roleId or status is required");
    }
    return this.prisma.$transaction(async (transaction) => {
      await this.findActiveAppOrThrow(id, transaction);
      const membership = await transaction.tenantMembership.findFirst({
        where: { id: membershipId, appId: id, tenantId: null },
      });
      if (!membership) {
        throw new NotFoundException("App member not found");
      }

      if (body.roleId) {
        await this.findAssignableRoleOrThrow(id, body.roleId, transaction);
      }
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
        await this.revokeUserSessions(membership.userId, id, transaction);
      }
      return (await this.attachMemberRelations([updated], transaction))[0];
    });
  }

  private async findActiveAppOrThrow(
    id: string,
    prisma: Pick<Prisma.TransactionClient, "app"> = this.prisma,
  ) {
    const app = await prisma.app.findUnique({ where: { id } });
    if (!app) throw new NotFoundException("App not found");
    if (app.status !== "active") {
      throw new BadRequestException("Only active apps can manage members");
    }
    return app;
  }

  private async findAssignableRoleOrThrow(
    appId: string,
    roleId: string,
    prisma: Pick<Prisma.TransactionClient, "role"> = this.prisma,
  ) {
    const role = await prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException("Role not found");
    if (
      role.appId !== appId ||
      role.tenantId !== null ||
      role.dataScope !== "app" ||
      role.status !== "active" ||
      role.roleKey.startsWith("platform_")
    ) {
      throw new BadRequestException(
        "Only active app-scoped roles from this app can be assigned",
      );
    }
    return role;
  }

  private async attachMemberRelations<
    T extends { userId: string; roleId: string },
  >(
    memberships: T[],
    prisma: Pick<Prisma.TransactionClient, "user" | "role"> = this.prisma,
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
    appId: string,
    prisma: Pick<Prisma.TransactionClient, "userSession"> = this.prisma,
  ) {
    await prisma.userSession.updateMany({
      where: { userId, appId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: "app_membership_changed",
      },
    });
  }

  private assertPlatformSuperAdmin(tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        "Only platform super administrators can manage app members",
      );
    }
  }

  private assertAppAccess(id: string, tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin && tenantContext?.appId !== id) {
      throw new ForbiddenException("App is outside current context");
    }
  }
}
