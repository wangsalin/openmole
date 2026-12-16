import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { resolveWhitelistedListSort } from "../../common/list-sort";
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from "../../common/prisma-list";
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from "../../common/tenant-scope";
import { TenantContext } from "../../common/types/authenticated-request";
import { isValidRoleMembership } from "../../common/tenant-context";
import { PrismaService } from "../prisma/prisma.service";
import {
  CreatePermissionDto,
  CreateRoleDto,
  ListPermissionsDto,
  ListRolesDto,
} from "./dto/permission.dto";

@Injectable()
export class PermissionService {
  constructor(private readonly prisma: PrismaService) {}

  async roles(query: ListRolesDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.RoleWhereInput = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status as never,
    });
    const orderBy = resolveWhitelistedListSort(
      query,
      ["id", "createdAt", "updatedAt", "name", "status", "roleKey"] as const,
      { field: "createdAt", direction: "desc" },
    ).map(
      (item) =>
        ({
          [item.field]: item.direction,
        }) as Prisma.RoleOrderByWithRelationInput,
    );
    const [items, total] = await Promise.all([
      this.prisma.role.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.role.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async rolePermissions(roleId: string, tenantContext?: TenantContext) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException("Role not found");
    assertTenantScopedAccess(
      role,
      tenantContext,
      "Role is outside tenant context",
    );
    const grants = await this.prisma.rolePermission.findMany({
      where: { roleId },
      select: { permissionId: true },
    });
    return grants.map(({ permissionId }) => permissionId);
  }

  async createRole(body: CreateRoleDto, tenantContext?: TenantContext) {
    const superAdmin = await this.isSuperAdmin(tenantContext);
    if (!tenantContext?.appId) {
      throw new ForbiddenException("Tenant context is required");
    }
    if (
      !superAdmin &&
      (body.dataScope === "platform" ||
        (body.dataScope === "app" && !tenantContext.isAppScope) ||
        body.roleKey.startsWith("platform_"))
    ) {
      throw new ForbiddenException("This role scope cannot be created here");
    }
    const data = superAdmin
      ? body
      : {
          ...body,
          appId: tenantContext.appId,
          tenantId: tenantContext.isAppScope ? null : tenantContext.tenantId,
          isBuiltin: false,
          dataScope:
            body.dataScope === "own"
              ? "own"
              : body.dataScope === "app" && tenantContext.isAppScope
                ? "app"
                : "tenant",
        };
    assertTenantScopedAccess(
      data,
      tenantContext,
      "Role is outside tenant context",
    );
    return this.prisma.role.create({ data: data as never });
  }

  async permissions(query: ListPermissionsDto) {
    const { skip, take } = buildPagination(query);
    const where: Prisma.PermissionWhereInput = omitUndefined({
      module: query.module,
      status: query.status as never,
    });
    const orderBy = resolveWhitelistedListSort(
      query,
      ["id", "createdAt", "name", "status", "permissionKey", "module"] as const,
      { field: "module", direction: "asc" },
    ).map(
      (item) =>
        ({
          [item.field]: item.direction,
        }) as Prisma.PermissionOrderByWithRelationInput,
    );
    const [items, total] = await Promise.all([
      this.prisma.permission.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.permission.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async createPermission(
    body: CreatePermissionDto,
    tenantContext?: TenantContext,
  ) {
    if (!(await this.isSuperAdmin(tenantContext))) {
      throw new ForbiddenException(
        "Only platform super administrators can create permissions",
      );
    }
    return this.prisma.permission.create({ data: body as never });
  }

  async grantPermissions(
    roleId: string,
    permissionIds: string[],
    tenantContext?: TenantContext,
    replace = false,
  ) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new NotFoundException("Role not found");
    assertTenantScopedAccess(
      role,
      tenantContext,
      "Role is outside tenant context",
    );
    const superAdmin = await this.isSuperAdmin(tenantContext);
    if (replace && (!superAdmin || role.isBuiltin)) {
      throw new ForbiddenException(
        "Only platform super administrators can replace the permissions of a custom role",
      );
    }
    const appContext = tenantContext?.isAppScope ?? false;
    if (!superAdmin && appContext && role.appId !== tenantContext?.appId) {
      throw new ForbiddenException("Role is outside the current app");
    }
    if (
      !superAdmin &&
      (role.dataScope === "platform" || role.roleKey.startsWith("platform_"))
    ) {
      throw new ForbiddenException(
        "Platform role permissions cannot be changed here",
      );
    }
    if (!superAdmin && role.isBuiltin) {
      throw new ForbiddenException(
        "Built-in role permissions cannot be changed here",
      );
    }
    const currentGrants = await this.prisma.rolePermission.findMany({
      where: { roleId },
      select: { permissionId: true },
    });
    const existingIds = currentGrants.map((grant) => grant.permissionId);
    const requestedPermissions = await this.prisma.permission.findMany({
      where: {
        id: { in: permissionIds },
        ...(replace
          ? { OR: [{ status: "active" }, { id: { in: existingIds } }] }
          : { status: "active" }),
      },
      select: { id: true },
    });
    if (requestedPermissions.length !== new Set(permissionIds).size) {
      throw new NotFoundException("One or more permissions are unavailable");
    }
    if (!superAdmin) {
      const callerRoleIds = tenantContext?.roleIds ?? [];
      if (!tenantContext?.userId || !callerRoleIds.length) {
        throw new ForbiddenException(
          "Cannot grant permissions outside your current scope",
        );
      }
      const callerMemberships = await this.prisma.tenantMembership.findMany({
        where: {
          userId: tenantContext.userId,
          roleId: { in: callerRoleIds },
          appId: tenantContext.appId,
          ...(tenantContext.isAppScope
            ? { tenantId: null }
            : { tenantId: tenantContext.tenantId }),
          status: "active",
        },
      });
      const callerRoles = await this.prisma.role.findMany({
        where: { id: { in: callerRoleIds }, status: "active" },
      });
      const callerRoleById = new Map(
        callerRoles.map((callerRole) => [callerRole.id, callerRole]),
      );
      const validRoleIds = new Set(
        callerMemberships
          .filter((membership) =>
            isValidRoleMembership(
              membership,
              callerRoleById.get(membership.roleId),
            ),
          )
          .filter(
            (membership) =>
              !tenantContext.isAppScope ||
              callerRoleById.get(membership.roleId)?.dataScope === "app",
          )
          .map((membership) => membership.roleId),
      );
      if (!validRoleIds.size) {
        throw new ForbiddenException(
          "Cannot grant permissions outside your current scope",
        );
      }
      const callerGrants = await this.prisma.rolePermission.findMany({
        where: { roleId: { in: [...validRoleIds] } },
        select: { permissionId: true },
      });
      const activePermissions = await this.prisma.permission.findMany({
        where: {
          id: {
            in: callerGrants.map((grant) => grant.permissionId),
          },
          status: "active",
        },
        select: { id: true },
      });
      const callerPermissionIds = new Set(
        activePermissions.map((permission) => permission.id),
      );
      const targetPermissionIds = new Set([...existingIds, ...permissionIds]);
      if (
        [...targetPermissionIds].some(
          (permissionId) => !callerPermissionIds.has(permissionId),
        )
      ) {
        throw new ForbiddenException(
          "Cannot grant permissions outside your current scope",
        );
      }
      if (role.roleKey === "tenant_owner") {
        throw new ForbiddenException(
          "Tenant owner permissions cannot be changed here",
        );
      }
    }
    return this.prisma.$transaction(async (transaction) => {
      if (replace) {
        await transaction.rolePermission.deleteMany({
          where: permissionIds.length
            ? { roleId, permissionId: { notIn: permissionIds } }
            : { roleId },
        });
      }
      if (permissionIds.length) {
        await transaction.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
          skipDuplicates: true,
        });
      }
      return transaction.rolePermission.findMany({ where: { roleId } });
    });
  }

  private async isSuperAdmin(tenantContext?: TenantContext) {
    if (
      !tenantContext?.isSuperAdmin ||
      !tenantContext.userId ||
      !tenantContext.roleIds.length
    ) {
      return false;
    }
    const roles = await this.prisma.role.findMany({
      where: {
        id: { in: tenantContext.roleIds },
        roleKey: "platform_super_admin",
        dataScope: "platform",
        tenantId: null,
        status: "active",
      },
    });
    if (!roles.length) return false;
    const memberships = await this.prisma.tenantMembership.findMany({
      where: {
        userId: tenantContext.userId,
        roleId: { in: roles.map((role) => role.id) },
        tenantId: null,
        status: "active",
      },
    });
    return memberships.some((membership) =>
      roles.some(
        (role) =>
          role.id === membership.roleId &&
          role.appId === membership.appId &&
          role.tenantId === membership.tenantId,
      ),
    );
  }
}
