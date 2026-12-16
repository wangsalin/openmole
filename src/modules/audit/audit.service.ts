import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { sanitizeAuditRecord } from "../../common/audit-sanitizer";
import { resolveWhitelistedListSort } from "../../common/list-sort";
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from "../../common/prisma-list";
import { tenantScopedQuery } from "../../common/tenant-scope";
import { TenantContext } from "../../common/types/authenticated-request";
import { PrismaService } from "../prisma/prisma.service";
import { AuditQueryDto } from "./dto/audit-query.dto";
import { ExportAuditLogsDto } from "./dto/export-audit-logs.dto";

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: AuditQueryDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const where = this.buildWhere(query, tenantContext);
    const orderBy = this.buildOrderBy(query);
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return buildPaginatedResponse(
      rows.map((row) => sanitizeAuditRecord(row)),
      query,
      total,
    );
  }

  async exportCsv(query: ExportAuditLogsDto, tenantContext?: TenantContext) {
    const limit = query.limit ?? 5000;
    const where = this.buildWhere(query, tenantContext);
    const orderBy = this.buildOrderBy(query);
    const rows = await this.prisma.auditLog.findMany({
      where,
      take: limit + 1,
      orderBy,
    });
    const truncated = rows.length > limit;
    const safeRows = rows
      .slice(0, limit)
      .map((row) => sanitizeAuditRecord(row));
    const csv = this.auditRowsToCsv(safeRows);
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    return {
      filename: `audit-logs-${timestamp}.csv`,
      contentType: "text/csv; charset=utf-8",
      rowCount: safeRows.length,
      truncated,
      limit,
      csv,
    };
  }

  write(data: Record<string, unknown>) {
    return this.prisma.auditLog.create({ data: data as never });
  }

  writeSecurityEvent(data: {
    action: string;
    resource: string;
    userId?: string;
    appId?: string;
    tenantId?: string | null;
    ip?: string;
    userAgent?: string;
    requestId?: string;
    after?: Record<string, unknown>;
  }) {
    return this.prisma.auditLog.create({
      data: {
        action: data.action,
        resource: data.resource,
        userId: data.userId,
        appId: data.appId,
        tenantId: data.tenantId,
        ip: data.ip,
        userAgent: data.userAgent,
        after: omitUndefined({
          requestId: data.requestId,
          ...data.after,
        }) as never,
      },
    });
  }

  private buildWhere(
    query: AuditQueryDto,
    tenantContext?: TenantContext,
  ): Prisma.AuditLogWhereInput {
    const scope = tenantScopedQuery(query, tenantContext);
    return omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      userId: query.userId,
      action: query.action,
      resource: query.resource,
      createdAt:
        query.from || query.to
          ? omitUndefined({ gte: query.from, lte: query.to })
          : undefined,
    });
  }

  private buildOrderBy(
    query: AuditQueryDto,
  ): Prisma.AuditLogOrderByWithRelationInput[] {
    return resolveWhitelistedListSort(
      query,
      ["id", "createdAt", "action", "resource"] as const,
      { field: "createdAt", direction: "desc" },
    ).map(
      (item) =>
        ({
          [item.field]: item.direction,
        }) as Prisma.AuditLogOrderByWithRelationInput,
    );
  }

  private auditRowsToCsv(
    rows: Array<{
      id: string;
      createdAt: Date;
      action: string;
      resource: string;
      resourceId?: string | null;
      appId?: string | null;
      tenantId?: string | null;
      userId?: string | null;
      ip?: string | null;
      userAgent?: string | null;
      before?: unknown;
      after?: unknown;
    }>,
  ) {
    const header = [
      "id",
      "createdAt",
      "action",
      "resource",
      "resourceId",
      "appId",
      "tenantId",
      "userId",
      "ip",
      "userAgent",
      "before",
      "after",
    ];
    const csvRows = rows.map((row) =>
      this.csvRow([
        row.id,
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : row.createdAt,
        row.action,
        row.resource,
        row.resourceId ?? "",
        row.appId ?? "",
        row.tenantId ?? "",
        row.userId ?? "",
        row.ip ?? "",
        row.userAgent ?? "",
        this.serializeJsonCell(row.before),
        this.serializeJsonCell(row.after),
      ]),
    );
    return [this.csvRow(header), ...csvRows].join("\r\n") + "\r\n";
  }

  private serializeJsonCell(value: unknown) {
    if (value === null || value === undefined) return "";
    return JSON.stringify(value);
  }

  private csvRow(values: unknown[]) {
    return values.map((value) => this.csvCell(value)).join(",");
  }

  private csvCell(value: unknown) {
    const raw = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@]/.test(raw.trimStart()) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  }
}
