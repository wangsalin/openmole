import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRegistryService } from '../../common/modules/module-registry.service';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { ExportTenantQueryDto } from './dto/tenant.dto';
import {
  TenantExportAnnouncement,
  TenantExportAppProfile,
  TenantExportAuditEntry,
  TenantExportBundle,
  TenantExportMember,
  TenantExportOrder,
  TenantExportQuotaBucket,
  TenantExportSection,
  TenantExportSubscription,
  TenantExportSupportTicket,
  TenantExportTenantProfile,
  TenantExportUsageRow,
  TenantExportWallet,
} from './tenant-export.types';

export const TENANT_EXPORT_SCHEMA_VERSION = '1.0' as const;
export const TENANT_EXPORT_DEFAULT_LIMIT = 200;
export const TENANT_EXPORT_MAX_LIMIT = 500;

type TenantExportTenantRecord = Omit<
  TenantExportTenantProfile,
  'lifecycleStatus' | 'expiredAt' | 'createdAt' | 'updatedAt' | 'deletedAt'
> & {
  expiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function decimalNumber(
  value: { toString(): string } | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function emptySection<T>(skipped: boolean): TenantExportSection<T> {
  return {
    items: [],
    total: skipped ? null : 0,
    returned: 0,
    truncated: false,
    skipped,
  };
}

export function buildTenantExportFilename(
  tenantId: string,
  exportedAt: string,
): string {
  const characters: string[] = [];
  let previousWasHyphen = false;
  for (const character of tenantId) {
    const code = character.charCodeAt(0);
    const allowed =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      character === '_' ||
      character === '-';
    const normalized = allowed ? character : '-';
    if (normalized === '-' && previousWasHyphen) continue;
    characters.push(normalized);
    previousWasHyphen = normalized === '-';
  }
  let start = 0;
  while (start < characters.length && characters[start] === '-') {
    start += 1;
  }
  let safeId = characters.slice(start).join('').slice(0, 64);
  let end = safeId.length;
  while (end > 0 && safeId[end - 1] === '-') {
    end -= 1;
  }
  safeId = safeId.slice(0, end) || 'tenant';
  const dateParts = exportedAt.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/,
  );
  const stamp = dateParts
    ? `${dateParts[1]}${dateParts[2]}${dateParts[3]}T${dateParts[4]}${dateParts[5]}Z`
    : 'export';
  return `tenant-export-${safeId}-${stamp}.json`;
}

@Injectable()
export class TenantExportService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly moduleRegistry?: ModuleRegistryService,
  ) {}

  async exportTenant(
    id: string,
    query: ExportTenantQueryDto,
    tenantContext?: TenantContext,
  ): Promise<TenantExportBundle> {
    const tenant = await this.loadAccessibleTenant(id, tenantContext);
    const limit = this.resolveLimit(query?.limit);
    const enabledModules = await this.resolveEnabledModules(tenant);
    const exportedAt = new Date().toISOString();

    const billingEnabled = this.moduleEnabled(enabledModules, 'billing');
    const supportEnabled = this.moduleEnabled(enabledModules, 'support');

    const [
      app,
      members,
      subscriptions,
      orders,
      usage,
      quotaBuckets,
      wallet,
      supportTickets,
      announcements,
      audits,
    ] = await Promise.all([
      this.loadApp(tenant.appId),
      this.loadMembers(tenant, limit),
      billingEnabled
        ? this.loadSubscriptions(tenant, limit)
        : Promise.resolve(emptySection<TenantExportSubscription>(true)),
      billingEnabled
        ? this.loadOrders(tenant, limit)
        : Promise.resolve(emptySection<TenantExportOrder>(true)),
      billingEnabled
        ? this.loadUsage(tenant, limit)
        : Promise.resolve(emptySection<TenantExportUsageRow>(true)),
      billingEnabled
        ? this.loadQuotaBuckets(tenant, limit)
        : Promise.resolve(emptySection<TenantExportQuotaBucket>(true)),
      billingEnabled
        ? this.loadWallet(tenant)
        : Promise.resolve(emptySection<TenantExportWallet>(true)),
      supportEnabled
        ? this.loadSupportTickets(tenant, limit)
        : Promise.resolve(emptySection<TenantExportSupportTicket>(true)),
      this.loadAnnouncements(tenant, limit),
      this.loadAudits(tenant, limit),
    ]);

    const bundle: TenantExportBundle = {
      schemaVersion: TENANT_EXPORT_SCHEMA_VERSION,
      exportedAt,
      scope: {
        appId: tenant.appId,
        tenantId: tenant.id,
        generatedBy: tenantContext?.userId ?? null,
      },
      limits: {
        perSection: limit,
        maxPerSection: TENANT_EXPORT_MAX_LIMIT,
      },
      tenant: {
        id: tenant.id,
        appId: tenant.appId,
        name: tenant.name,
        tenantType: tenant.tenantType,
        contactName: tenant.contactName,
        phone: tenant.phone,
        email: tenant.email,
        industry: tenant.industry,
        region: tenant.region,
        status: tenant.status,
        lifecycleStatus: this.lifecycleStatus(tenant),
        currentPlanId: tenant.currentPlanId,
        subscriptionStatus: tenant.subscriptionStatus,
        expiredAt: iso(tenant.expiredAt),
        source: tenant.source,
        remark: tenant.remark,
        createdAt: tenant.createdAt.toISOString(),
        updatedAt: tenant.updatedAt.toISOString(),
        deletedAt: iso(tenant.deletedAt),
      },
      app,
      sections: {
        members,
        subscriptions,
        orders,
        usage,
        quotaBuckets,
        wallet,
        supportTickets,
        announcements,
        audits,
      },
    };

    await this.writeExportAudit(tenant, tenantContext, bundle);
    return bundle;
  }

  private resolveLimit(value?: number) {
    if (value === undefined || value === null) {
      return TENANT_EXPORT_DEFAULT_LIMIT;
    }
    if (!Number.isInteger(value) || value < 1) {
      return TENANT_EXPORT_DEFAULT_LIMIT;
    }
    return Math.min(TENANT_EXPORT_MAX_LIMIT, value);
  }

  private async loadAccessibleTenant(
    id: string,
    tenantContext?: TenantContext,
  ): Promise<TenantExportTenantRecord> {
    if (!tenantContext) {
      throw new ForbiddenException('Tenant context is required');
    }
    const tenant = await this.prisma.tenant.findFirst({
      where: { id },
      select: {
        id: true,
        appId: true,
        name: true,
        tenantType: true,
        contactName: true,
        phone: true,
        email: true,
        industry: true,
        region: true,
        status: true,
        currentPlanId: true,
        subscriptionStatus: true,
        expiredAt: true,
        source: true,
        remark: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }

    if (tenantContext.isPlatform) {
      if (
        (!tenantContext.isSuperAdmin &&
          (!tenantContext.appId || tenant.appId !== tenantContext.appId)) ||
        (tenantContext.tenantId && id !== tenantContext.tenantId)
      ) {
        throw new ForbiddenException('Tenant is outside current app context');
      }
      return tenant as TenantExportTenantRecord;
    }

    if (tenantContext.isAppScope && tenantContext.appId) {
      if (tenant.appId !== tenantContext.appId) {
        throw new ForbiddenException('Tenant is outside current app context');
      }
      return tenant as TenantExportTenantRecord;
    }

    if (
      !tenantContext.appId ||
      !tenantContext.tenantId ||
      tenantContext.tenantId !== id ||
      tenant.appId !== tenantContext.appId
    ) {
      throw new ForbiddenException('Tenant is outside current context');
    }
    return tenant as TenantExportTenantRecord;
  }

  private async resolveEnabledModules(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
  ): Promise<Set<string> | null> {
    if (!this.moduleRegistry) return null;
    const states = await this.moduleRegistry.getResolvedModules({
      appId: tenant.appId,
      tenantId: tenant.id,
    });
    return new Set(
      states.filter((state) => state.effectiveEnabled).map((state) => state.id),
    );
  }

  private moduleEnabled(enabled: Set<string> | null, moduleId: string) {
    return enabled === null || enabled.has(moduleId);
  }

  private lifecycleStatus(
    tenant: Pick<TenantExportTenantRecord, 'deletedAt' | 'status'>,
  ) {
    if (tenant.deletedAt) return 'archived';
    if (tenant.status === 'disabled') return 'suspended';
    return tenant.status;
  }

  private async loadApp(appId: string): Promise<TenantExportAppProfile | null> {
    const app = await this.prisma.app.findUnique({
      where: { id: appId },
      select: {
        id: true,
        name: true,
        appKey: true,
        appType: true,
        domain: true,
        status: true,
        createdAt: true,
      },
    });
    if (!app) return null;
    return {
      id: app.id,
      name: app.name,
      appKey: app.appKey,
      appType: app.appType,
      domain: app.domain,
      status: app.status,
      createdAt: app.createdAt.toISOString(),
    };
  }

  private async loadMembers(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportMember>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [memberships, total] = await Promise.all([
      this.prisma.tenantMembership.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          userId: true,
          roleId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.tenantMembership.count({ where }),
    ]);
    const visible = memberships.slice(0, limit);
    const userIds = [...new Set(visible.map((item) => item.userId))];
    const roleIds = [...new Set(visible.map((item) => item.roleId))];
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            email: true,
            displayName: true,
            status: true,
          },
        })
      : [];
    const roles = roleIds.length
      ? await this.prisma.role.findMany({
          where: { id: { in: roleIds } },
          select: {
            id: true,
            roleKey: true,
            name: true,
            dataScope: true,
            isBuiltin: true,
          },
        })
      : [];
    const userById = new Map<string, (typeof users)[number]>(
      users.map((user) => [user.id, user]),
    );
    const roleById = new Map<string, (typeof roles)[number]>(
      roles.map((role) => [role.id, role]),
    );
    return {
      items: visible.map((membership) => {
        const user = userById.get(membership.userId);
        const role = roleById.get(membership.roleId);
        return {
          membershipId: membership.id,
          status: membership.status,
          joinedAt: membership.createdAt.toISOString(),
          updatedAt: membership.updatedAt.toISOString(),
          user: user
            ? {
                id: user.id,
                email: user.email,
                displayName: user.displayName,
                status: user.status,
              }
            : null,
          role: role
            ? {
                id: role.id,
                roleKey: role.roleKey,
                name: role.name,
                dataScope: role.dataScope,
                isBuiltin: role.isBuiltin,
              }
            : null,
        };
      }),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadSubscriptions(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportSubscription>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [subscriptions, total] = await Promise.all([
      this.prisma.subscription.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          planId: true,
          status: true,
          startAt: true,
          endAt: true,
          autoRenew: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.subscription.count({ where }),
    ]);
    const visible = subscriptions.slice(0, limit);
    const planIds = [...new Set(visible.map((item) => item.planId))];
    const plans = planIds.length
      ? await this.prisma.plan.findMany({
          where: { id: { in: planIds } },
          select: { id: true, name: true },
        })
      : [];
    const planNameById = new Map(plans.map((plan) => [plan.id, plan.name]));
    return {
      items: visible.map((item) => ({
        id: item.id,
        planId: item.planId,
        planName: planNameById.get(item.planId) ?? null,
        status: item.status,
        startAt: item.startAt.toISOString(),
        endAt: item.endAt.toISOString(),
        autoRenew: item.autoRenew,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadOrders(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportOrder>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          orderNo: true,
          kind: true,
          planId: true,
          rechargePackageId: true,
          amount: true,
          currency: true,
          status: true,
          paidAt: true,
          paymentExpiresAt: true,
          cancelledAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.order.count({ where }),
    ]);
    const visible = orders.slice(0, limit);
    return {
      items: visible.map((item) => ({
        id: item.id,
        orderNo: item.orderNo,
        kind: item.kind,
        planId: item.planId,
        rechargePackageId: item.rechargePackageId,
        amount: item.amount.toString(),
        currency: item.currency,
        status: item.status,
        paidAt: iso(item.paidAt),
        paymentExpiresAt: iso(item.paymentExpiresAt),
        cancelledAt: iso(item.cancelledAt),
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadUsage(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportUsageRow>> {
    const rows = await this.prisma.usageLedger.groupBy({
      by: ['featureKey', 'metric'],
      where: { appId: tenant.appId, tenantId: tenant.id },
      _sum: { quantity: true, costAmount: true, chargeAmount: true },
      _count: { _all: true },
      orderBy: [{ featureKey: 'asc' }, { metric: 'asc' }],
      take: limit + 1,
    });
    const truncated = rows.length > limit;
    const visible = rows.slice(0, limit);
    return {
      items: visible.map((row) => ({
        featureKey: row.featureKey,
        metric: row.metric,
        quantity: Number(row._sum.quantity ?? 0),
        callCount: Number(row._count?._all ?? 0),
        costAmount: decimalNumber(row._sum.costAmount),
        chargeAmount: decimalNumber(row._sum.chargeAmount),
      })),
      total: truncated ? null : visible.length,
      returned: visible.length,
      truncated,
      skipped: false,
    };
  }

  private async loadQuotaBuckets(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportQuotaBucket>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [buckets, total] = await Promise.all([
      this.prisma.quotaBucket.findMany({
        where,
        orderBy: [{ periodEnd: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          featureKey: true,
          metric: true,
          limit: true,
          used: true,
          periodStart: true,
          periodEnd: true,
          updatedAt: true,
        },
      }),
      this.prisma.quotaBucket.count({ where }),
    ]);
    const visible = buckets.slice(0, limit);
    return {
      items: visible.map((bucket) => ({
        id: bucket.id,
        featureKey: bucket.featureKey,
        metric: bucket.metric,
        limit: bucket.limit,
        used: bucket.used,
        periodStart: bucket.periodStart.toISOString(),
        periodEnd: bucket.periodEnd.toISOString(),
        updatedAt: bucket.updatedAt.toISOString(),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadWallet(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
  ): Promise<TenantExportSection<TenantExportWallet>> {
    const wallet = await this.prisma.tenantWallet.findFirst({
      where: { appId: tenant.appId, tenantId: tenant.id },
      select: {
        balance: true,
        reservedBalance: true,
        lowBalanceThreshold: true,
        updatedAt: true,
      },
    });
    return {
      items: wallet
        ? [
            {
              balance: wallet.balance,
              reservedBalance: wallet.reservedBalance,
              lowBalanceThreshold: wallet.lowBalanceThreshold,
              updatedAt: wallet.updatedAt.toISOString(),
            },
          ]
        : [],
      total: wallet ? 1 : 0,
      returned: wallet ? 1 : 0,
      truncated: false,
      skipped: false,
    };
  }

  private async loadSupportTickets(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportSupportTicket>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [tickets, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          ticketNo: true,
          title: true,
          category: true,
          priority: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          resolvedAt: true,
          closedAt: true,
        },
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    const visible = tickets.slice(0, limit);
    return {
      items: visible.map((ticket) => ({
        id: ticket.id,
        ticketNo: ticket.ticketNo,
        title: ticket.title,
        category: ticket.category,
        priority: ticket.priority,
        status: ticket.status,
        createdAt: ticket.createdAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString(),
        resolvedAt: iso(ticket.resolvedAt),
        closedAt: iso(ticket.closedAt),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadAnnouncements(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportAnnouncement>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [announcements, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          title: true,
          level: true,
          status: true,
          pinned: true,
          startsAt: true,
          expiresAt: true,
          publishedAt: true,
          archivedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.announcement.count({ where }),
    ]);
    const visible = announcements.slice(0, limit);
    return {
      items: visible.map((announcement) => ({
        id: announcement.id,
        title: announcement.title,
        level: announcement.level,
        status: announcement.status,
        pinned: announcement.pinned,
        startsAt: iso(announcement.startsAt),
        expiresAt: iso(announcement.expiresAt),
        publishedAt: iso(announcement.publishedAt),
        archivedAt: iso(announcement.archivedAt),
        createdAt: announcement.createdAt.toISOString(),
        updatedAt: announcement.updatedAt.toISOString(),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async loadAudits(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    limit: number,
  ): Promise<TenantExportSection<TenantExportAuditEntry>> {
    const where = { appId: tenant.appId, tenantId: tenant.id };
    const [audits, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          userId: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const visible = audits.slice(0, limit);
    return {
      items: visible.map((audit) => ({
        id: audit.id,
        action: audit.action,
        resource: audit.resource,
        resourceId: audit.resourceId,
        userId: audit.userId,
        createdAt: audit.createdAt.toISOString(),
      })),
      total,
      returned: visible.length,
      truncated: total > visible.length,
      skipped: false,
    };
  }

  private async writeExportAudit(
    tenant: Pick<TenantExportTenantRecord, 'appId' | 'id'>,
    tenantContext: TenantContext | undefined,
    bundle: TenantExportBundle,
  ) {
    const sectionSummary = Object.fromEntries(
      Object.entries(bundle.sections).map(([name, section]) => [
        name,
        {
          returned: section.returned,
          total: section.total,
          truncated: section.truncated,
          skipped: section.skipped,
        },
      ]),
    );
    await this.prisma.auditLog.create({
      data: {
        appId: tenant.appId,
        tenantId: tenant.id,
        userId: tenantContext?.userId ?? null,
        action: 'tenant.export',
        resource: 'tenants',
        resourceId: tenant.id,
        after: {
          schemaVersion: bundle.schemaVersion,
          limit: bundle.limits.perSection,
          sections: sectionSummary,
        } as never,
      },
    });
  }
}
