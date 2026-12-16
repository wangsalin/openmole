import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { resolveWhitelistedListSort } from "../../common/list-sort";
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from "../../common/prisma-list";
import { tenantScopedQuery } from "../../common/tenant-scope";
import { TenantContext } from "../../common/types/authenticated-request";
import { PrismaService } from "../prisma/prisma.service";
import { ListTasksDto } from "./dto/list-tasks.dto";

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListTasksDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.TaskWhereInput = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status as never,
      taskType: query.taskType,
    });
    const orderBy = resolveWhitelistedListSort(
      query,
      ["id", "createdAt", "updatedAt", "status", "taskType"] as const,
      { field: "createdAt", direction: "desc" },
    ).map(
      (item) =>
        ({
          [item.field]: item.direction,
        }) as Prisma.TaskOrderByWithRelationInput,
    );
    const [items, total] = await Promise.all([
      this.prisma.task.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.task.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }
}
