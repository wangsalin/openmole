import {
  BadRequestException,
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
  AnnouncementLevel,
  AnnouncementScope,
  CreateAnnouncementDto,
  ListManagedAnnouncementsDto,
  ListNotificationsDto,
  UpdateAnnouncementDto,
} from './dto/notification.dto';
import { NotificationOutboxService } from './notification-outbox.service';

interface AnnouncementRecord {
  id: string;
  appId: string | null;
  tenantId: string | null;
  title: string;
  content: string;
  level: string;
  status: string;
  pinned: boolean;
  startsAt: Date | null;
  expiresAt: Date | null;
  publishedAt: Date | null;
  archivedAt: Date | null;
  emailEnabled: boolean;
  notificationTemplateId: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
    @Optional()
    private readonly outbox?: NotificationOutboxService,
  ) {}

  async list(query: ListNotificationsDto, user: RequestUser, context?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const search = query.search?.trim();
    const baseWhere: Prisma.AnnouncementWhereInput = {
      ...this.publishedWhere(context),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { content: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const where: Prisma.AnnouncementWhereInput =
      query.unread === 'true'
        ? {
            ...baseWhere,
            receipts: { none: { userId: user.sub } },
          }
        : baseWhere;

    const [rows, total, allCount, unreadCount, pinnedCount] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        skip,
        take,
        orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          receipts: {
            where: { userId: user.sub },
            select: { readAt: true },
          },
        },
      }),
      this.prisma.announcement.count({ where }),
      this.prisma.announcement.count({ where: baseWhere }),
      this.prisma.announcement.count({
        where: { ...baseWhere, receipts: { none: { userId: user.sub } } },
      }),
      this.prisma.announcement.count({
        where: { ...baseWhere, pinned: true },
      }),
    ]);

    return {
      items: rows.map((row) => this.personalView(row)),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      counts: {
        all: allCount,
        unread: unreadCount,
        pinned: pinnedCount,
      },
    };
  }

  async unreadCount(user: RequestUser, context?: TenantContext) {
    const count = await this.prisma.announcement.count({
      where: {
        ...this.publishedWhere(context),
        receipts: { none: { userId: user.sub } },
      },
    });
    return { count };
  }

  async markRead(id: string, user: RequestUser, context?: TenantContext) {
    const announcement = await this.prisma.announcement.findFirst({
      where: { id, ...this.publishedWhere(context) },
      select: { id: true },
    });
    if (!announcement) {
      throw new NotFoundException('Announcement not found');
    }
    await this.prisma.announcementReceipt.upsert({
      where: {
        announcementId_userId: {
          announcementId: id,
          userId: user.sub,
        },
      },
      update: {},
      create: {
        announcementId: id,
        userId: user.sub,
      },
    });
    return { ok: true, announcementId: id };
  }

  async markAllRead(user: RequestUser, context?: TenantContext) {
    const rows = await this.prisma.announcement.findMany({
      where: {
        ...this.publishedWhere(context),
        receipts: { none: { userId: user.sub } },
      },
      select: { id: true },
    });
    if (rows.length) {
      await this.prisma.announcementReceipt.createMany({
        data: rows.map(({ id }) => ({
          announcementId: id,
          userId: user.sub,
        })),
        skipDuplicates: true,
      });
    }
    return { ok: true, marked: rows.length };
  }

  async listManaged(
    query: ListManagedAnnouncementsDto,
    context?: TenantContext,
  ) {
    const { skip, take } = buildPagination(query);
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const scope = this.managementScope(context);
    const search = query.search?.trim();
    const scopeWhere = this.filterByScope(scope, query.scope);
    const where: Prisma.AnnouncementWhereInput = omitUndefined({
      ...scopeWhere,
      status: query.status,
      level: query.level,
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { content: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    });

    const [rows, total, grouped] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          _count: { select: { receipts: true } },
        },
      }),
      this.prisma.announcement.count({ where }),
      this.prisma.announcement.groupBy({
        by: ['status'],
        where: scopeWhere,
        _count: { _all: true },
      }),
    ]);

    const counts = {
      all: grouped.reduce((sum, row) => sum + row._count._all, 0),
      draft: 0,
      published: 0,
      archived: 0,
    };
    for (const row of grouped) {
      if (row.status in counts) {
        counts[row.status as keyof typeof counts] = row._count._all;
      }
    }

    return {
      items: rows.map((row) => ({
        ...this.managementView(row),
        readCount: row._count.receipts,
        canManage: this.canManage(row, context),
      })),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      counts,
    };
  }

  async getManaged(id: string, context?: TenantContext) {
    const row = await this.prisma.announcement.findUnique({
      where: { id },
      include: { _count: { select: { receipts: true } } },
    });
    if (!row) {
      throw new NotFoundException('Announcement not found');
    }
    this.assertManageable(row, context);
    return {
      ...this.managementView(row),
      readCount: row._count.receipts,
      canManage: true,
    };
  }

  async create(
    dto: CreateAnnouncementDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const scope = this.resolveScope(dto.scope, context);
    await this.assertTemplateAvailable(
      dto.templateId,
      scope,
      Boolean(dto.emailEnabled || dto.templateId),
    );
    this.assertValidWindow(dto.startsAt, dto.expiresAt);
    const row = await this.prisma.announcement.create({
      data: {
        ...scope,
        title: dto.title.trim(),
        content: dto.content.trim(),
        level: dto.level ?? 'info',
        status: 'draft',
        pinned: Boolean(dto.pinned),
        emailEnabled: Boolean(dto.emailEnabled || dto.templateId),
        notificationTemplateId: dto.templateId ?? null,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        createdBy: user.sub,
        updatedBy: user.sub,
      },
    });
    await this.writeAudit(user, row, 'notification.announcement.create', {
      title: row.title,
      scope: dto.scope ?? this.inferScope(row),
      status: row.status,
    });
    return this.managementView(row);
  }

  async update(
    id: string,
    dto: UpdateAnnouncementDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findManagedRecord(id, context);
    if (current.status !== 'draft') {
      throw new BadRequestException({
        code:
          current.status === 'published'
            ? 'ANNOUNCEMENT_PUBLISHED_IMMUTABLE'
            : 'ANNOUNCEMENT_ARCHIVED_IMMUTABLE',
        message:
          current.status === 'published'
            ? 'Published or scheduled announcements cannot be edited directly'
            : 'Archived announcements cannot be edited',
      });
    }
    this.assertValidWindow(
      dto.startsAt === undefined ? current.startsAt?.toISOString() : dto.startsAt,
      dto.expiresAt === undefined ? current.expiresAt?.toISOString() : dto.expiresAt,
    );
    const nextScope =
      dto.scope === undefined
        ? { appId: current.appId, tenantId: current.tenantId }
        : this.resolveScope(dto.scope, context);
    const nextTemplateId =
      dto.templateId === undefined
        ? current.notificationTemplateId
        : dto.templateId;
    const nextEmailEnabled =
      dto.emailEnabled === undefined
        ? current.emailEnabled
        : dto.emailEnabled;
    await this.assertTemplateAvailable(
      nextTemplateId,
      nextScope,
      Boolean(nextEmailEnabled || nextTemplateId),
    );
    const row = await this.prisma.announcement.update({
      where: { id },
      data: omitUndefined({
        ...nextScope,
        title: dto.title?.trim(),
        content: dto.content?.trim(),
        level: dto.level,
        pinned: dto.pinned,
        emailEnabled:
          dto.emailEnabled === undefined
            ? dto.templateId === undefined
              ? undefined
              : Boolean(dto.templateId || current.emailEnabled)
            : dto.emailEnabled,
        notificationTemplateId:
          dto.templateId === undefined ? undefined : dto.templateId,
        startsAt:
          dto.startsAt === undefined
            ? undefined
            : dto.startsAt === null
              ? null
              : new Date(dto.startsAt),
        expiresAt:
          dto.expiresAt === undefined
            ? undefined
            : dto.expiresAt === null
              ? null
              : new Date(dto.expiresAt),
        updatedBy: user.sub,
      }),
    });
    await this.writeAudit(user, row, 'notification.announcement.update', {
      previousStatus: current.status,
      title: row.title,
      scope: this.inferScope(row),
      status: row.status,
    });
    return this.managementView(row);
  }

  async publish(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findManagedRecord(id, context);
    if (current.status === 'published') {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_ALREADY_PUBLISHED',
        message: 'Announcement is already published',
      });
    }
    if (current.status === 'archived') {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_ARCHIVED',
        message: 'Archived announcements cannot be republished',
      });
    }
    const now = new Date();
    const scheduledFor =
      current.startsAt && current.startsAt.getTime() > now.getTime()
        ? current.startsAt
        : null;
    const publishData = {
      status: 'published',
      publishedAt: scheduledFor ?? now,
      archivedAt: null,
      updatedBy: user.sub,
    };
    const row =
      current.emailEnabled && this.outbox
        ? await this.prisma.$transaction(async (tx) => {
            const updated = await tx.announcement.update({
              where: { id },
              data: publishData,
            });
            await this.outbox!.prepareAnnouncement(tx, updated, user);
            return updated;
          })
        : await this.prisma.announcement.update({
            where: { id },
            data: publishData,
          });
    const delivery =
      row.emailEnabled && this.outbox
        ? await this.outbox.dispatchAnnouncement(row.id)
        : { queued: 0, failed: 0 };
    await this.writeAudit(user, row, 'notification.announcement.publish', {
      previousStatus: current.status,
      title: row.title,
      scope: this.inferScope(row),
      emailEnabled: row.emailEnabled,
      queued: delivery.queued,
      scheduled: Boolean(scheduledFor),
      scheduledFor: scheduledFor?.toISOString() ?? null,
    });
    return {
      ...this.managementView(row),
      delivery,
      scheduled: Boolean(scheduledFor),
      scheduledFor: scheduledFor?.toISOString() ?? null,
    };
  }

  async archive(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findManagedRecord(id, context);
    if (current.status === 'archived') {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_ALREADY_ARCHIVED',
        message: 'Announcement is already archived',
      });
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.announcement.update({
        where: { id },
        data: {
          status: 'archived',
          archivedAt: new Date(),
          updatedBy: user.sub,
        },
      });
      await tx.notificationOutbox.updateMany({
        where: {
          announcementId: id,
          status: { in: ['pending', 'failed'] },
        },
        data: {
          status: 'cancelled',
          lockedAt: null,
          lastError: 'Announcement archived',
        },
      });
      return updated;
    });
    await this.writeAudit(user, row, 'notification.announcement.archive', {
      previousStatus: current.status,
      title: row.title,
      scope: this.inferScope(row),
    });
    return this.managementView(row);
  }

  private publishedWhere(context?: TenantContext): Prisma.AnnouncementWhereInput {
    this.requireContext(context);
    const now = new Date();
    const scopes: Prisma.AnnouncementWhereInput[] = [
      { appId: null, tenantId: null },
    ];
    if (context?.appId) {
      scopes.push({ appId: context.appId, tenantId: null });
    }
    if (context?.appId && context?.tenantId) {
      scopes.push({ appId: context.appId, tenantId: context.tenantId });
    }
    return {
      status: 'published',
      publishedAt: { lte: now },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: scopes },
      ],
    };
  }

  private managementScope(context?: TenantContext): Prisma.AnnouncementWhereInput {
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
      throw new ForbiddenException('Tenant context is required to manage announcements');
    }
    return { appId: context.appId, tenantId: context.tenantId };
  }

  private filterByScope(
    base: Prisma.AnnouncementWhereInput,
    scope?: AnnouncementScope,
  ): Prisma.AnnouncementWhereInput {
    if (!scope) return base;
    const scopeWhere: Prisma.AnnouncementWhereInput =
      scope === 'platform'
        ? { appId: null, tenantId: null }
        : scope === 'app'
          ? { appId: { not: null }, tenantId: null }
          : { tenantId: { not: null } };
    return { AND: [base, scopeWhere] };
  }

  private async findManagedRecord(id: string, context?: TenantContext) {
    const row = await this.prisma.announcement.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('Announcement not found');
    }
    this.assertManageable(row, context);
    return row;
  }

  private assertManageable(row: AnnouncementRecord, context?: TenantContext) {
    this.requireContext(context);
    if (context?.isSuperAdmin) return;
    if (!row.appId) {
      throw new ForbiddenException('Only a platform super administrator can manage global announcements');
    }
    if (row.appId !== context?.appId) {
      throw new ForbiddenException('Announcement is outside the current app');
    }
    if (context?.isPlatform) {
      if (context.tenantId && row.tenantId && row.tenantId !== context.tenantId) {
        throw new ForbiddenException('Announcement is outside the current tenant');
      }
      return;
    }
    if (!context?.tenantId || row.tenantId !== context.tenantId) {
      throw new ForbiddenException('Announcement is outside the current tenant');
    }
  }

  private canManage(row: AnnouncementRecord, context?: TenantContext) {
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
  ): { appId: string | null; tenantId: string | null } {
    this.requireContext(context);
    const scope =
      requested ??
      (context?.tenantId ? 'tenant' : context?.isPlatform ? 'app' : 'app');
    if (scope === 'platform') {
      if (!context?.isSuperAdmin) {
        throw new ForbiddenException('Only a platform super administrator can publish global announcements');
      }
      return { appId: null, tenantId: null };
    }
    if (scope === 'app') {
      if (!context?.appId) {
        throw new ForbiddenException('App context is required');
      }
      if (!context.isSuperAdmin && !context.isPlatform && !context.isAppScope) {
        throw new ForbiddenException('App-wide announcements require platform or app scope');
      }
      return { appId: context.appId, tenantId: null };
    }
    if (!context?.appId || !context.tenantId) {
      throw new ForbiddenException('Tenant context is required');
    }
    return { appId: context.appId, tenantId: context.tenantId };
  }

  private requireContext(context?: TenantContext) {
    if (!context?.appId && !context?.isSuperAdmin) {
      throw new ForbiddenException('Tenant context is required');
    }
  }

  private assertValidWindow(startsAt?: string | null, expiresAt?: string | null) {
    if (!startsAt || !expiresAt) return;
    if (new Date(expiresAt).getTime() <= new Date(startsAt).getTime()) {
      throw new BadRequestException('expiresAt must be later than startsAt');
    }
  }

  private async assertTemplateAvailable(
    templateId: string | null | undefined,
    scope: { appId: string | null; tenantId: string | null },
    emailEnabled: boolean,
  ) {
    if (!emailEnabled || !templateId) return;
    const template = await this.prisma.notificationTemplate.findUnique({
      where: { id: templateId },
      select: {
        appId: true,
        tenantId: true,
        channel: true,
        status: true,
      },
    });
    if (!template) {
      throw new NotFoundException('Notification template not found');
    }
    if (template.status !== 'active' || template.channel !== 'email') {
      throw new BadRequestException({
        code: 'NOTIFICATION_TEMPLATE_UNAVAILABLE',
        message: 'Only active email templates can be selected',
      });
    }
    if (
      (template.appId && template.appId !== scope.appId) ||
      (template.tenantId && template.tenantId !== scope.tenantId)
    ) {
      throw new BadRequestException({
        code: 'NOTIFICATION_TEMPLATE_SCOPE_MISMATCH',
        message: 'Notification template is outside the announcement scope',
      });
    }
  }

  private inferScope(row: { appId: string | null; tenantId: string | null }): AnnouncementScope {
    if (!row.appId) return 'platform';
    return row.tenantId ? 'tenant' : 'app';
  }

  private personalView<T extends AnnouncementRecord & { receipts?: Array<{ readAt: Date }> }>(
    row: T,
  ) {
    const receipt = row.receipts?.[0];
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      level: row.level as AnnouncementLevel,
      pinned: row.pinned,
      scope: this.inferScope(row),
      startsAt: row.startsAt,
      expiresAt: row.expiresAt,
      publishedAt: row.publishedAt,
      read: Boolean(receipt),
      readAt: receipt?.readAt ?? null,
      createdAt: row.createdAt,
    };
  }

  private managementView<T extends AnnouncementRecord>(row: T) {
    return {
      ...row,
      scope: this.inferScope(row),
    };
  }

  private async writeAudit(
    user: RequestUser,
    row: AnnouncementRecord,
    action: string,
    after: Record<string, unknown>,
  ) {
    await this.audit?.write({
      appId: row.appId,
      tenantId: row.tenantId,
      userId: user.sub,
      action,
      resource: 'announcement',
      resourceId: row.id,
      after,
    });
  }
}
