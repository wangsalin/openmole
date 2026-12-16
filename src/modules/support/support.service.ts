import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssignSupportTicketDto,
  CloseSupportTicketDto,
  CreateSupportCommentDto,
  CreateSupportTicketDto,
  ListSupportTicketsDto,
  ReopenSupportTicketDto,
  ResolveSupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';

export interface UserSummary {
  id: string;
  email: string | null;
  displayName: string | null;
}

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async list(query: ListSupportTicketsDto, tenantContext?: TenantContext) {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const { skip, take } = buildPagination({ page, pageSize });

    const scope = tenantScopedQuery(
      {
        appId: query.appId ?? (tenantContext?.isSuperAdmin ? tenantContext.appId : undefined),
        tenantId:
          query.tenantId ??
          (tenantContext?.isSuperAdmin
            ? tenantContext.tenantId ?? undefined
            : undefined),
      },
      tenantContext,
    );

    const search = query.search?.trim();
    const baseWhere = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      priority: query.priority,
      category: query.category?.trim() || undefined,
      OR: search
        ? [
            { ticketNo: { contains: search, mode: 'insensitive' } },
            { title: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ]
        : undefined,
    });

    const where = omitUndefined({
      ...baseWhere,
      status: query.status,
    });

    const [items, total, groupedCounts] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          _count: {
            select: { comments: true },
          },
        },
      }),
      this.prisma.supportTicket.count({ where }),
      this.prisma.supportTicket.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);

    const counts = {
      all: 0,
      open: 0,
      in_progress: 0,
      resolved: 0,
      closed: 0,
    };
    for (const row of groupedCounts) {
      const count = row._count._all;
      counts.all += count;
      if (row.status in counts) {
        counts[row.status as keyof typeof counts] = count;
      }
    }

    const userIds = [
      ...new Set(
        items
          .flatMap((ticket) => [ticket.creatorUserId, ticket.assigneeUserId])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const usersById = await this.loadUsersMap(userIds);

    return {
      items: items.map((ticket) => ({
        ...ticket,
        commentCount: ticket._count?.comments ?? 0,
        creator: usersById.get(ticket.creatorUserId) ?? null,
        assignee: ticket.assigneeUserId
          ? usersById.get(ticket.assigneeUserId) ?? null
          : null,
      })),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
      counts,
    };
  }

  async create(
    dto: CreateSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const scope = await this.resolveCreateScope(dto.tenantId, tenantContext);
    const membershipId = this.resolveActorMembershipId(
      user,
      scope.appId,
      scope.tenantId,
    );

    const ticket = await this.prisma.supportTicket.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        ticketNo: this.generateTicketNo(),
        creatorMembershipId: membershipId,
        creatorUserId: user.sub,
        title: dto.title.trim(),
        description: dto.description.trim(),
        category: dto.category?.trim() || 'general',
        priority: dto.priority ?? 'medium',
        status: 'open',
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.create',
      resourceId: ticket.id,
      after: {
        ticketNo: ticket.ticketNo,
        title: ticket.title,
        priority: ticket.priority,
        status: ticket.status,
      },
    });

    const usersById = await this.loadUsersMap([ticket.creatorUserId]);
    return {
      ...ticket,
      commentCount: 0,
      creator: usersById.get(ticket.creatorUserId) ?? null,
      assignee: null,
    };
  }

  async get(id: string, tenantContext?: TenantContext) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: {
        comments: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    assertTenantScopedAccess(
      { appId: ticket.appId, tenantId: ticket.tenantId },
      tenantContext,
    );

    const userIds = [
      ...new Set(
        [
          ticket.creatorUserId,
          ticket.assigneeUserId,
          ...ticket.comments.map((comment) => comment.authorUserId),
        ].filter((uid): uid is string => Boolean(uid)),
      ),
    ];
    const usersById = await this.loadUsersMap(userIds);

    return {
      ...ticket,
      commentCount: ticket.comments.length,
      creator: usersById.get(ticket.creatorUserId) ?? null,
      assignee: ticket.assigneeUserId
        ? usersById.get(ticket.assigneeUserId) ?? null
        : null,
      comments: ticket.comments.map((comment) => ({
        ...comment,
        author: usersById.get(comment.authorUserId) ?? null,
      })),
    };
  }

  async update(
    id: string,
    dto: UpdateSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status === 'closed') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: 'Closed tickets cannot be updated; reopen the ticket first',
      });
    }

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: omitUndefined({
        title: dto.title?.trim(),
        description: dto.description?.trim(),
        category: dto.category?.trim(),
        priority: dto.priority,
      }),
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.update',
      resourceId: ticket.id,
      before: {
        title: ticket.title,
        description: ticket.description,
        category: ticket.category,
        priority: ticket.priority,
      },
      after: {
        title: updated.title,
        description: updated.description,
        category: updated.category,
        priority: updated.priority,
      },
    });

    return updated;
  }

  async assign(
    id: string,
    dto: AssignSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status !== 'open' && ticket.status !== 'in_progress') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: `Cannot assign ticket in '${ticket.status}' status`,
      });
    }

    let assigneeMembershipId: string;
    let assigneeUserId: string;

    if (dto?.assigneeMembershipId) {
      const membership = await this.prisma.tenantMembership.findFirst({
        where: {
          id: dto.assigneeMembershipId,
          appId: ticket.appId,
          status: 'active',
        },
      });
      if (!membership) {
        throw new BadRequestException('Assignee membership not found in this app');
      }
      if (membership.tenantId !== ticket.tenantId) {
        if (membership.tenantId !== null) {
          throw new ForbiddenException('Assignee membership belongs to another tenant');
        }
        const role = await this.prisma.role.findFirst({
          where: { id: membership.roleId, status: 'active' },
          select: { dataScope: true },
        });
        if (!role || (role.dataScope !== 'platform' && role.dataScope !== 'app')) {
          throw new ForbiddenException('Assignee membership does not cover this tenant');
        }
      }
      const assigneeUser = await this.prisma.user.findFirst({
        where: { id: membership.userId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!assigneeUser) {
        throw new BadRequestException('Assignee user is inactive');
      }
      assigneeMembershipId = membership.id;
      assigneeUserId = membership.userId;
    } else {
      assigneeMembershipId = this.resolveActorMembershipId(
        user,
        ticket.appId,
        ticket.tenantId,
      );
      assigneeUserId = user.sub;
    }

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'in_progress',
        assigneeMembershipId,
        assigneeUserId,
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.assign',
      resourceId: ticket.id,
      before: {
        status: ticket.status,
        assigneeMembershipId: ticket.assigneeMembershipId,
        assigneeUserId: ticket.assigneeUserId,
      },
      after: {
        status: updated.status,
        assigneeMembershipId: updated.assigneeMembershipId,
        assigneeUserId: updated.assigneeUserId,
      },
    });

    return updated;
  }

  async resolve(
    id: string,
    dto: ResolveSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status !== 'open' && ticket.status !== 'in_progress') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: `Cannot resolve ticket in '${ticket.status}' status`,
      });
    }

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'resolved',
        resolvedAt: new Date(),
        resolutionNote: dto?.resolutionNote?.trim() ?? ticket.resolutionNote,
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.resolve',
      resourceId: ticket.id,
      before: {
        status: ticket.status,
        resolvedAt: ticket.resolvedAt,
      },
      after: {
        status: updated.status,
        resolvedAt: updated.resolvedAt,
        resolutionNote: updated.resolutionNote,
      },
    });

    return updated;
  }

  async close(
    id: string,
    dto: CloseSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status === 'closed') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: 'Ticket is already closed',
      });
    }

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'closed',
        closedAt: new Date(),
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.close',
      resourceId: ticket.id,
      before: {
        status: ticket.status,
        closedAt: ticket.closedAt,
      },
      after: {
        status: updated.status,
        closedAt: updated.closedAt,
        reason: dto?.reason?.trim() || undefined,
      },
    });

    return updated;
  }

  async reopen(
    id: string,
    dto: ReopenSupportTicketDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status !== 'resolved' && ticket.status !== 'closed') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: `Cannot reopen ticket in '${ticket.status}' status`,
      });
    }

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'open',
        resolvedAt: null,
        closedAt: null,
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.ticket.reopen',
      resourceId: ticket.id,
      before: {
        status: ticket.status,
        resolvedAt: ticket.resolvedAt,
        closedAt: ticket.closedAt,
      },
      after: {
        status: updated.status,
        resolvedAt: null,
        closedAt: null,
        reason: dto?.reason?.trim() || undefined,
      },
    });

    return updated;
  }

  async addComment(
    id: string,
    dto: CreateSupportCommentDto,
    user: RequestUser,
    tenantContext?: TenantContext,
  ) {
    const ticket = await this.findTicketForMutation(id, tenantContext);
    if (ticket.status === 'closed') {
      throw new BadRequestException({
        code: 'INVALID_TICKET_TRANSITION',
        message: 'Cannot comment on a closed ticket; reopen it first',
      });
    }

    const membershipId = this.resolveActorMembershipId(
      user,
      ticket.appId,
      ticket.tenantId,
    );

    const comment = await this.prisma.supportComment.create({
      data: {
        appId: ticket.appId,
        tenantId: ticket.tenantId,
        ticketId: ticket.id,
        authorMembershipId: membershipId,
        authorUserId: user.sub,
        body: dto.body.trim(),
        isInternal: Boolean(dto.isInternal),
      },
    });

    await this.writeAudit({
      appId: ticket.appId,
      tenantId: ticket.tenantId,
      userId: user.sub,
      action: 'support.comment.create',
      resourceId: ticket.id,
      after: {
        commentId: comment.id,
        isInternal: comment.isInternal,
      },
    });

    const usersById = await this.loadUsersMap([comment.authorUserId]);
    return {
      ...comment,
      author: usersById.get(comment.authorUserId) ?? null,
    };
  }

  private async findTicketForMutation(id: string, tenantContext?: TenantContext) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    assertTenantScopedAccess(
      { appId: ticket.appId, tenantId: ticket.tenantId },
      tenantContext,
    );
    return ticket;
  }

  private async resolveCreateScope(
    requestedTenantId: string | undefined,
    tenantContext?: TenantContext,
  ): Promise<{ appId: string; tenantId: string }> {
    if (!tenantContext?.appId && !tenantContext?.isSuperAdmin) {
      throw new ForbiddenException('Tenant context is required');
    }

    if (tenantContext?.tenantId) {
      if (requestedTenantId && requestedTenantId !== tenantContext.tenantId) {
        throw new ForbiddenException('Resource is outside tenant context');
      }
      if (!tenantContext.appId) {
        throw new ForbiddenException('Tenant context is required');
      }
      return {
        appId: tenantContext.appId,
        tenantId: tenantContext.tenantId,
      };
    }

    if (
      tenantContext?.isSuperAdmin ||
      tenantContext?.isAppScope ||
      tenantContext?.isPlatform
    ) {
      if (!requestedTenantId) {
        throw new BadRequestException('tenantId is required to create a support ticket');
      }
      const tenant = await this.prisma.tenant.findFirst({
        where: omitUndefined({
          id: requestedTenantId,
          appId: tenantContext.isSuperAdmin ? undefined : tenantContext.appId,
          deletedAt: null,
        }),
        select: { id: true, appId: true },
      });
      if (!tenant) {
        throw new NotFoundException('Tenant not found');
      }
      assertTenantScopedAccess(
        { appId: tenant.appId, tenantId: tenant.id },
        tenantContext,
      );
      return { appId: tenant.appId, tenantId: tenant.id };
    }

    throw new ForbiddenException('Tenant context is required');
  }

  private resolveActorMembershipId(
    user: RequestUser,
    appId: string,
    tenantId: string,
  ): string {
    const memberships = user.memberships ?? [];
    const exactMatch = memberships.find(
      (membership) =>
        membership.appId === appId && membership.tenantId === tenantId,
    );
    if (exactMatch?.id) return exactMatch.id;

    const appOrPlatformMatch = memberships.find(
      (membership) =>
        (membership.appId === appId && membership.tenantId == null) ||
        membership.tenantId == null,
    );
    return appOrPlatformMatch?.id ?? `user:${user.sub}`;
  }

  private generateTicketNo(): string {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `TK-${stamp}-${suffix}`;
  }

  private async loadUsersMap(userIds: string[]): Promise<Map<string, UserSummary>> {
    if (!userIds.length) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, email: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user]));
  }

  private async writeAudit(entry: {
    appId: string;
    tenantId: string;
    userId: string;
    action: string;
    resourceId: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }) {
    await this.audit?.write({
      appId: entry.appId,
      tenantId: entry.tenantId,
      userId: entry.userId,
      action: entry.action,
      resource: 'support_ticket',
      resourceId: entry.resourceId,
      before: entry.before,
      after: entry.after,
    });
  }
}
