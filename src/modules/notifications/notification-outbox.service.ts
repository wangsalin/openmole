import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import {
  MAIL_DELIVERY,
  MailDelivery,
} from '../auth/mail-delivery';
import { PrismaService } from '../prisma/prisma.service';
import {
  ListNotificationDeliveriesDto,
  NotificationDeliveryStatus,
} from './dto/notification.dto';
import {
  NOTIFICATION_DEFAULT_MAX_ATTEMPTS,
  NOTIFICATION_DISPATCH_INTERVAL_MS,
  NOTIFICATION_EMAIL_JOB,
  NOTIFICATION_LOCK_TIMEOUT_MS,
  NOTIFICATION_QUEUE,
} from './notification.constants';
import {
  renderNotificationTemplate,
  safeNotificationError,
} from './notification-renderer';

interface AnnouncementDeliveryRecord {
  id: string;
  appId: string | null;
  tenantId: string | null;
  title: string;
  content: string;
  level: string;
  emailEnabled: boolean;
  notificationTemplateId: string | null;
  startsAt?: Date | null;
  publishedAt?: Date | null;
}

interface OutboxRecord {
  id: string;
  dedupeKey: string;
  announcementId: string | null;
  templateId: string | null;
  appId: string | null;
  tenantId: string | null;
  userId: string | null;
  channel: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  availableAt: Date;
  lockedAt: Date | null;
  sentAt: Date | null;
  providerMessageId: string | null;
  lastError: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class NotificationOutboxService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationOutboxService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly audit?: AuditService,
    @Optional()
    @Inject(MAIL_DELIVERY)
    private readonly mail?: MailDelivery,
    @Optional()
    @InjectQueue(NOTIFICATION_QUEUE)
    private readonly queue?: Queue,
  ) {}

  onModuleInit() {
    if (!this.queue) return;
    this.timer = setInterval(() => {
      void this.dispatchDue().catch((error) => {
        this.logger.warn(
          `Notification outbox recovery failed: ${safeNotificationError(error)}`,
        );
      });
    }, NOTIFICATION_DISPATCH_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async prepareAnnouncement(
    tx: Prisma.TransactionClient,
    announcement: AnnouncementDeliveryRecord,
    user?: RequestUser,
  ) {
    if (!announcement.emailEnabled) return { prepared: 0 };
    const now = new Date();
    const scheduledAt = [announcement.publishedAt, announcement.startsAt]
      .filter((value): value is Date => value instanceof Date)
      .reduce<Date | null>(
        (latest, value) =>
          !latest || value.getTime() > latest.getTime() ? value : latest,
        null,
      );
    const availableAt =
      scheduledAt && scheduledAt.getTime() > now.getTime() ? scheduledAt : now;

    const template = announcement.notificationTemplateId
      ? await tx.notificationTemplate.findUnique({
          where: { id: announcement.notificationTemplateId },
        })
      : null;
    if (
      announcement.notificationTemplateId &&
      (!template ||
        template.status !== 'active' ||
        template.channel !== 'email' ||
        !this.templateMatchesAnnouncement(template, announcement))
    ) {
      throw new BadRequestException({
        code: 'NOTIFICATION_TEMPLATE_UNAVAILABLE',
        message:
          'The selected notification template is unavailable or outside this announcement scope',
      });
    }

    const [app, tenant, users] = await Promise.all([
      announcement.appId
        ? tx.app.findUnique({
            where: { id: announcement.appId },
            select: { name: true },
          })
        : Promise.resolve(null),
      announcement.tenantId
        ? tx.tenant.findUnique({
            where: { id: announcement.tenantId },
            select: { name: true },
          })
        : Promise.resolve(null),
      this.resolveRecipients(tx, announcement),
    ]);

    const seen = new Set<string>();
    const rows: Prisma.NotificationOutboxCreateManyInput[] = [];
    const templateVariables =
      template?.variables &&
      typeof template.variables === 'object' &&
      !Array.isArray(template.variables)
        ? (template.variables as Record<string, unknown>)
        : {};
    for (const recipient of users) {
      const email = recipient.email?.trim();
      if (!email) continue;
      const normalized = email.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const rendered = renderNotificationTemplate({
        subject:
          template?.subject ??
          `[{{level}}] {{title}} · ${this.brandName()}`,
        body: template?.body ?? '{{title}}\n\n{{content}}',
        variables: {
          ...templateVariables,
          title: announcement.title,
          content: announcement.content,
          level: announcement.level,
          userName: recipient.displayName ?? recipient.email ?? '',
          userEmail: email,
          appName: app?.name ?? '',
          tenantName: tenant?.name ?? '',
        },
        brand: this.brandName(),
      });
      rows.push({
        dedupeKey: `announcement:${announcement.id}:email:${normalized}`,
        announcementId: announcement.id,
        templateId: template?.id ?? null,
        appId: announcement.appId,
        tenantId: announcement.tenantId,
        userId: recipient.id,
        channel: 'email',
        recipient: email,
        subject: rendered.subject,
        body: rendered.text,
        status: 'pending',
        attemptCount: 0,
        maxAttempts: NOTIFICATION_DEFAULT_MAX_ATTEMPTS,
        availableAt,
        createdBy: user?.sub ?? null,
      });
    }

    if (rows.length) {
      await tx.notificationOutbox.createMany({
        data: rows,
        skipDuplicates: true,
      });
    }
    return { prepared: rows.length };
  }

  async dispatchAnnouncement(announcementId: string) {
    const rows = await this.prisma.notificationOutbox.findMany({
      where: {
        announcementId,
        status: { in: ['pending', 'failed'] },
        availableAt: { lte: new Date() },
      },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    return this.enqueueRows(rows);
  }

  async dispatchDue() {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - NOTIFICATION_LOCK_TIMEOUT_MS);
    await this.prisma.notificationOutbox.updateMany({
      where: {
        status: 'processing',
        lockedAt: { lt: staleBefore },
      },
      data: {
        status: 'failed',
        lockedAt: null,
        availableAt: now,
        lastError: 'Delivery worker lock expired',
      },
    });
    const rows = await this.prisma.notificationOutbox.findMany({
      where: {
        status: { in: ['pending', 'failed'] },
        availableAt: { lte: now },
      },
      orderBy: { availableAt: 'asc' },
      take: 100,
    });
    return this.enqueueRows(
      rows.filter((row) => row.attemptCount < row.maxAttempts),
    );
  }

  async processOutbox(outboxId: string) {
    const outbox = await this.prisma.notificationOutbox.findUnique({
      where: { id: outboxId },
    });
    if (!outbox) {
      throw new NotFoundException('Notification outbox record not found');
    }
    if (outbox.status === 'succeeded' || outbox.status === 'cancelled') {
      return { skipped: true, status: outbox.status };
    }
    if (
      outbox.status === 'processing' &&
      outbox.lockedAt &&
      outbox.lockedAt.getTime() >
        Date.now() - NOTIFICATION_LOCK_TIMEOUT_MS
    ) {
      return { skipped: true, status: outbox.status };
    }
    if (outbox.attemptCount >= outbox.maxAttempts) {
      return { skipped: true, status: 'exhausted' };
    }

    const now = new Date();
    const claimed = await this.prisma.notificationOutbox.updateMany({
      where: {
        id: outbox.id,
        attemptCount: outbox.attemptCount,
        OR: [
          { status: { in: ['pending', 'failed'] } },
          {
            status: 'processing',
            lockedAt: {
              lt: new Date(now.getTime() - NOTIFICATION_LOCK_TIMEOUT_MS),
            },
          },
        ],
      },
      data: {
        status: 'processing',
        lockedAt: now,
        availableAt: now,
        attemptCount: { increment: 1 },
        lastError: null,
      },
    });
    if (!claimed.count) {
      return { skipped: true, status: 'claimed-elsewhere' };
    }

    const attemptNumber = outbox.attemptCount + 1;
    const attempt = await this.prisma.notificationDeliveryAttempt.create({
      data: {
        outboxId: outbox.id,
        attemptNumber,
        status: 'processing',
      },
    });

    try {
      if (!this.mail) {
        throw new Error('Email delivery adapter is unavailable');
      }
      this.mail.assertReady();
      const result = await this.mail.send({
        to: outbox.recipient,
        subject: outbox.subject,
        text: outbox.body,
        html: renderNotificationTemplate({
          subject: outbox.subject,
          body: outbox.body,
          variables: {},
          brand: this.brandName(),
        }).html,
      });
      const finishedAt = new Date();
      await this.prisma.$transaction([
        this.prisma.notificationDeliveryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: 'succeeded',
            providerMessageId: result.id,
            finishedAt,
          },
        }),
        this.prisma.notificationOutbox.update({
          where: { id: outbox.id },
          data: {
            status: 'succeeded',
            lockedAt: null,
            sentAt: finishedAt,
            providerMessageId: result.id,
            lastError: null,
          },
        }),
      ]);
      return { status: 'succeeded', transport: result.transport };
    } catch (error) {
      const message = safeNotificationError(error);
      const finishedAt = new Date();
      const retryAt = this.nextRetryAt(attemptNumber);
      await this.prisma.$transaction([
        this.prisma.notificationDeliveryAttempt.update({
          where: { id: attempt.id },
          data: {
            status: 'failed',
            errorMessage: message,
            finishedAt,
          },
        }),
        this.prisma.notificationOutbox.update({
          where: { id: outbox.id },
          data: {
            status: 'failed',
            lockedAt: null,
            availableAt: retryAt,
            lastError: message,
          },
        }),
      ]);
      return { status: 'failed', retryAt: retryAt.toISOString() };
    }
  }

  async list(query: ListNotificationDeliveriesDto, context?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const scope = this.managementScope(context);
    const search = query.search?.trim();
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && to.getTime() <= from.getTime()) {
      throw new BadRequestException('to must be later than from');
    }
    const where: Prisma.NotificationOutboxWhereInput = omitUndefined({
      ...scope,
      status: query.status,
      channel: query.channel,
      announcementId: query.announcementId,
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { recipient: { contains: search, mode: 'insensitive' } },
              { subject: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    });
    const [rows, total, grouped] = await Promise.all([
      this.prisma.notificationOutbox.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          _count: { select: { attempts: true } },
        },
      }),
      this.prisma.notificationOutbox.count({ where }),
      this.prisma.notificationOutbox.groupBy({
        by: ['status'],
        where: scope,
        _count: { _all: true },
      }),
    ]);
    const counts = {
      all: grouped.reduce((sum, row) => sum + row._count._all, 0),
      pending: 0,
      processing: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
    };
    for (const row of grouped) {
      if (row.status in counts) {
        counts[row.status as keyof typeof counts] = row._count._all;
      }
    }
    return {
      items: rows.map((row) => this.view(row)),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      counts,
    };
  }

  async get(id: string, context?: TenantContext) {
    const row = await this.prisma.notificationOutbox.findUnique({
      where: { id },
      include: {
        attempts: {
          orderBy: { attemptNumber: 'desc' },
        },
      },
    });
    if (!row) throw new NotFoundException('Notification delivery not found');
    this.assertManageable(row, context);
    return {
      ...this.view(row),
      attempts: row.attempts,
    };
  }

  async retry(
    id: string,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.prisma.notificationOutbox.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException('Notification delivery not found');
    this.assertManageable(current, context);
    if (current.status === 'processing') {
      throw new ConflictException({
        code: 'NOTIFICATION_DELIVERY_PROCESSING',
        message: 'Notification delivery is already being processed',
      });
    }
    if (current.status === 'succeeded') {
      throw new BadRequestException({
        code: 'NOTIFICATION_DELIVERY_ALREADY_SUCCEEDED',
        message: 'Successful notification deliveries do not need a retry',
      });
    }
    if (current.status === 'cancelled') {
      throw new BadRequestException({
        code: 'NOTIFICATION_DELIVERY_CANCELLED',
        message: 'Cancelled notification deliveries cannot be retried',
      });
    }
    if (
      current.status === 'pending' &&
      current.availableAt.getTime() > Date.now()
    ) {
      throw new BadRequestException({
        code: 'NOTIFICATION_DELIVERY_SCHEDULED',
        message:
          'Scheduled notification deliveries cannot be sent before their scheduled time',
      });
    }

    const row = await this.prisma.notificationOutbox.update({
      where: { id },
      data: {
        status: 'failed',
        availableAt: new Date(),
        lockedAt: null,
        lastError: null,
        maxAttempts: Math.max(current.maxAttempts, current.attemptCount + 1),
      },
    });
    await this.audit?.write({
      appId: row.appId,
      tenantId: row.tenantId,
      userId: user.sub,
      action: 'notification.delivery.retry',
      resource: 'notification_delivery',
      resourceId: row.id,
      after: {
        channel: row.channel,
        status: row.status,
        attemptCount: row.attemptCount,
      },
    });
    const dispatch = await this.enqueueRows([row]);
    return {
      ...this.view(row),
      dispatch,
    };
  }

  private resolveRecipients(
    tx: Prisma.TransactionClient,
    announcement: AnnouncementDeliveryRecord,
  ) {
    if (!announcement.appId) {
      return tx.user.findMany({
        where: {
          status: 'active',
          deletedAt: null,
          email: { not: null },
        },
        select: {
          id: true,
          email: true,
          displayName: true,
        },
      });
    }

    return tx.tenantMembership
      .findMany({
        where: {
          appId: announcement.appId,
          ...(announcement.tenantId
            ? { tenantId: announcement.tenantId }
            : {}),
          status: 'active',
        },
        select: { userId: true },
        distinct: ['userId'],
      })
      .then((memberships) =>
        tx.user.findMany({
          where: {
            id: { in: memberships.map((membership) => membership.userId) },
            status: 'active',
            deletedAt: null,
            email: { not: null },
          },
          select: {
            id: true,
            email: true,
            displayName: true,
          },
        }),
      );
  }

  private templateMatchesAnnouncement(
    template: {
      appId: string | null;
      tenantId: string | null;
    },
    announcement: AnnouncementDeliveryRecord,
  ) {
    if (template.appId && template.appId !== announcement.appId) return false;
    if (template.tenantId && template.tenantId !== announcement.tenantId) {
      return false;
    }
    return true;
  }

  private async enqueueRows(rows: OutboxRecord[]) {
    if (!this.queue || !rows.length) {
      return { queued: 0, failed: 0 };
    }
    const results = await Promise.allSettled(
      rows.map((row) =>
        this.queue!.add(
          NOTIFICATION_EMAIL_JOB,
          { outboxId: row.id },
          {
            jobId: `notification:${row.id}:${row.attemptCount + 1}`,
            delay: Math.max(0, row.availableAt.getTime() - Date.now()),
            attempts: 1,
            removeOnComplete: { count: 1000 },
            removeOnFail: { count: 1000 },
          },
        ),
      ),
    );
    const queued = results.filter((result) => result.status === 'fulfilled').length;
    const failed = results.length - queued;
    if (failed) {
      this.logger.warn(
        `${failed} notification outbox job(s) could not be queued and will be retried by the recovery loop`,
      );
    }
    return { queued, failed };
  }

  private managementScope(
    context?: TenantContext,
  ): Prisma.NotificationOutboxWhereInput {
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
        'Tenant context is required to inspect notification deliveries',
      );
    }
    return { appId: context.appId, tenantId: context.tenantId };
  }

  private assertManageable(
    row: { appId: string | null; tenantId: string | null },
    context?: TenantContext,
  ) {
    this.requireContext(context);
    if (context?.isSuperAdmin) return;
    if (!row.appId) {
      throw new ForbiddenException(
        'Only a platform super administrator can manage global notification deliveries',
      );
    }
    if (row.appId !== context?.appId) {
      throw new ForbiddenException(
        'Notification delivery is outside the current app',
      );
    }
    if (context?.isPlatform) {
      if (context.tenantId && row.tenantId && row.tenantId !== context.tenantId) {
        throw new ForbiddenException(
          'Notification delivery is outside the current tenant',
        );
      }
      return;
    }
    if (!context?.tenantId || row.tenantId !== context.tenantId) {
      throw new ForbiddenException(
        'Notification delivery is outside the current tenant',
      );
    }
  }

  private requireContext(context?: TenantContext) {
    if (!context?.appId && !context?.isSuperAdmin) {
      throw new ForbiddenException('Tenant context is required');
    }
  }

  private view<T extends OutboxRecord & { _count?: { attempts: number } }>(
    row: T,
  ) {
    return {
      ...row,
      attemptLogCount: row._count?.attempts ?? undefined,
      status: row.status as NotificationDeliveryStatus,
    };
  }

  private nextRetryAt(attemptNumber: number) {
    const delays = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
    return new Date(
      Date.now() +
        (delays[Math.min(attemptNumber - 1, delays.length - 1)] ?? 6 * 60 * 60_000),
    );
  }

  private brandName() {
    return (
      this.config?.get<string>('MAIL_BRAND_NAME')?.trim() || 'OpenMole'
    );
  }
}
