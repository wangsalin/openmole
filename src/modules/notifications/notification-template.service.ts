import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AnnouncementScope,
  CreateNotificationTemplateDto,
  ListNotificationTemplatesDto,
  PreviewNotificationTemplateDto,
  UpdateNotificationTemplateDto,
} from './dto/notification.dto';
import {
  renderNotificationTemplate,
  RenderedNotification,
} from './notification-renderer';

interface TemplateRecord {
  id: string;
  scopeKey: string;
  appId: string | null;
  tenantId: string | null;
  templateKey: string;
  name: string;
  description: string | null;
  channel: string;
  subject: string;
  body: string;
  variables: Prisma.JsonValue | null;
  status: string;
  createdBy: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class NotificationTemplateService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async list(query: ListNotificationTemplatesDto, context?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const base = this.managementScope(context);
    const scoped = this.filterByScope(base, query.scope);
    const search = query.search?.trim();
    const where: Prisma.NotificationTemplateWhereInput = omitUndefined({
      ...scoped,
      status: query.status,
      channel: query.channel,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { templateKey: { contains: search, mode: 'insensitive' } },
              { subject: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    });

    const [rows, total, grouped] = await Promise.all([
      this.prisma.notificationTemplate.findMany({
        where,
        skip,
        take,
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.notificationTemplate.count({ where }),
      this.prisma.notificationTemplate.groupBy({
        by: ['status'],
        where: scoped,
        _count: { _all: true },
      }),
    ]);

    const counts = {
      all: grouped.reduce((sum, row) => sum + row._count._all, 0),
      active: 0,
      inactive: 0,
      archived: 0,
    };
    for (const row of grouped) {
      if (row.status in counts) {
        counts[row.status as keyof typeof counts] = row._count._all;
      }
    }

    return {
      items: rows.map((row) => ({
        ...this.view(row),
        canManage: this.canManage(row, context),
      })),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      counts,
    };
  }

  async get(id: string, context?: TenantContext) {
    const row = await this.findRecord(id, context);
    return {
      ...this.view(row),
      canManage: this.canManage(row, context),
    };
  }

  async create(
    dto: CreateNotificationTemplateDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const scope = this.resolveScope(dto.scope, context);
    const row = await this.prisma.notificationTemplate
      .create({
        data: {
          ...scope,
          templateKey: dto.templateKey.trim(),
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          channel: dto.channel ?? 'email',
          subject: dto.subject.trim(),
          body: dto.body.trim(),
          variables: dto.variables ?? Prisma.JsonNull,
          status: 'active',
          createdBy: user.sub,
          updatedBy: user.sub,
        },
      })
      .catch((error) => this.rethrowUnique(error));
    await this.writeAudit(user, row, 'notification.template.create', {
      templateKey: row.templateKey,
      scope: this.inferScope(row),
      status: row.status,
    });
    return this.view(row);
  }

  async update(
    id: string,
    dto: UpdateNotificationTemplateDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findRecord(id, context);
    const nextScope =
      dto.scope === undefined
        ? { appId: current.appId, tenantId: current.tenantId }
        : this.resolveScope(dto.scope, context);
    const row = await this.prisma.notificationTemplate
      .update({
        where: { id },
        data: omitUndefined({
          ...nextScope,
          scopeKey:
            dto.scope === undefined ? undefined : this.scopeKey(nextScope),
          templateKey: dto.templateKey?.trim(),
          name: dto.name?.trim(),
          description:
            dto.description === undefined
              ? undefined
              : dto.description?.trim() || null,
          subject: dto.subject?.trim(),
          body: dto.body?.trim(),
          variables:
            dto.variables === undefined
              ? undefined
              : ((dto.variables ?? Prisma.JsonNull) as Prisma.InputJsonValue),
          status: dto.status,
          updatedBy: user.sub,
        }),
      })
      .catch((error) => this.rethrowUnique(error));
    await this.writeAudit(user, row, 'notification.template.update', {
      previousStatus: current.status,
      templateKey: row.templateKey,
      scope: this.inferScope(row),
      status: row.status,
    });
    return this.view(row);
  }

  async archive(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findRecord(id, context);
    if (current.status === 'archived') {
      throw new BadRequestException({
        code: 'NOTIFICATION_TEMPLATE_ALREADY_ARCHIVED',
        message: 'Notification template is already archived',
      });
    }
    const row = await this.prisma.notificationTemplate.update({
      where: { id },
      data: {
        status: 'archived',
        updatedBy: user.sub,
      },
    });
    await this.writeAudit(user, row, 'notification.template.archive', {
      previousStatus: current.status,
      templateKey: row.templateKey,
      scope: this.inferScope(row),
    });
    return this.view(row);
  }

  async preview(
    id: string,
    dto: PreviewNotificationTemplateDto,
    context?: TenantContext,
  ): Promise<RenderedNotification> {
    const row = await this.findRecord(id, context);
    const configured =
      row.variables && typeof row.variables === 'object' && !Array.isArray(row.variables)
        ? (row.variables as Record<string, unknown>)
        : {};
    return renderNotificationTemplate({
      subject: row.subject,
      body: row.body,
      variables: {
        title: '示例公告标题',
        content: '这是一条通知内容预览。',
        level: 'info',
        userName: '示例用户',
        userEmail: 'user@example.com',
        appName: '示例应用',
        tenantName: '示例租户',
        ...configured,
        ...(dto.variables ?? {}),
      },
    });
  }

  private async findRecord(id: string, context?: TenantContext) {
    const row = await this.prisma.notificationTemplate.findUnique({
      where: { id },
    });
    if (!row) {
      throw new NotFoundException('Notification template not found');
    }
    this.assertManageable(row, context);
    return row;
  }

  private managementScope(
    context?: TenantContext,
  ): Prisma.NotificationTemplateWhereInput {
    this.requireContext(context);
    if (context?.isSuperAdmin) return {};
    if (context?.isPlatform) {
      return {
        OR: [
          { appId: null, tenantId: null },
          { appId: context.appId, tenantId: null },
          ...(context.tenantId
            ? [{ appId: context.appId, tenantId: context.tenantId }]
            : []),
        ],
      };
    }
    if (!context?.appId || !context.tenantId) {
      throw new ForbiddenException(
        'Tenant context is required to manage notification templates',
      );
    }
    return { appId: context.appId, tenantId: context.tenantId };
  }

  private filterByScope(
    base: Prisma.NotificationTemplateWhereInput,
    scope?: AnnouncementScope,
  ): Prisma.NotificationTemplateWhereInput {
    if (!scope) return base;
    const scopeWhere: Prisma.NotificationTemplateWhereInput =
      scope === 'platform'
        ? { appId: null, tenantId: null }
        : scope === 'app'
          ? { appId: { not: null }, tenantId: null }
          : { tenantId: { not: null } };
    return { AND: [base, scopeWhere] };
  }

  private assertManageable(row: TemplateRecord, context?: TenantContext) {
    this.requireContext(context);
    if (context?.isSuperAdmin) return;
    if (!row.appId) {
      throw new ForbiddenException(
        'Only a platform super administrator can manage global notification templates',
      );
    }
    if (row.appId !== context?.appId) {
      throw new ForbiddenException(
        'Notification template is outside the current app',
      );
    }
    if (context?.isPlatform) {
      if (context.tenantId && row.tenantId && row.tenantId !== context.tenantId) {
        throw new ForbiddenException(
          'Notification template is outside the current tenant',
        );
      }
      return;
    }
    if (!context?.tenantId || row.tenantId !== context.tenantId) {
      throw new ForbiddenException(
        'Notification template is outside the current tenant',
      );
    }
  }

  private canManage(row: TemplateRecord, context?: TenantContext) {
    try {
      this.assertManageable(row, context);
      return true;
    } catch {
      return false;
    }
  }

  private resolveScope(
    requested: AnnouncementScope | undefined,
    context?: TenantContext,
  ): { scopeKey: string; appId: string | null; tenantId: string | null } {
    this.requireContext(context);
    const scope =
      requested ??
      (context?.tenantId ? 'tenant' : context?.isPlatform ? 'app' : 'app');
    if (scope === 'platform') {
      if (!context?.isSuperAdmin) {
        throw new ForbiddenException(
          'Only a platform super administrator can create global notification templates',
        );
      }
      return { scopeKey: 'platform', appId: null, tenantId: null };
    }
    if (scope === 'app') {
      if (!context?.appId) {
        throw new ForbiddenException('App context is required');
      }
      if (!context.isSuperAdmin && !context.isPlatform && !context.isAppScope) {
        throw new ForbiddenException(
          'App-wide notification templates require platform or app scope',
        );
      }
      return {
        scopeKey: `app:${context.appId}`,
        appId: context.appId,
        tenantId: null,
      };
    }
    if (!context?.appId || !context.tenantId) {
      throw new ForbiddenException('Tenant context is required');
    }
    return {
      scopeKey: `tenant:${context.appId}:${context.tenantId}`,
      appId: context.appId,
      tenantId: context.tenantId,
    };
  }

  private scopeKey(scope: { appId: string | null; tenantId: string | null }) {
    if (!scope.appId) return 'platform';
    return scope.tenantId
      ? `tenant:${scope.appId}:${scope.tenantId}`
      : `app:${scope.appId}`;
  }

  private requireContext(context?: TenantContext) {
    if (!context?.appId && !context?.isSuperAdmin) {
      throw new ForbiddenException('Tenant context is required');
    }
  }

  private inferScope(row: {
    appId: string | null;
    tenantId: string | null;
  }): AnnouncementScope {
    if (!row.appId) return 'platform';
    return row.tenantId ? 'tenant' : 'app';
  }

  private view<T extends TemplateRecord>(row: T) {
    return {
      ...row,
      scope: this.inferScope(row),
    };
  }

  private rethrowUnique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException({
        code: 'NOTIFICATION_TEMPLATE_KEY_CONFLICT',
        message:
          'A notification template with this key and channel already exists in the selected scope',
      });
    }
    throw error;
  }

  private async writeAudit(
    user: RequestUser,
    row: TemplateRecord,
    action: string,
    after: Record<string, unknown>,
  ) {
    await this.audit?.write({
      appId: row.appId,
      tenantId: row.tenantId,
      userId: user.sub,
      action,
      resource: 'notification_template',
      resourceId: row.id,
      after,
    });
  }
}
