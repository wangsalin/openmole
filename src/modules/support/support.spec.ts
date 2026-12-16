import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { REQUIRED_MODULE_KEY } from '../../common/modules/require-module.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

interface TicketRecord {
  id: string;
  appId: string;
  tenantId: string;
  ticketNo: string;
  creatorMembershipId: string;
  creatorUserId: string;
  assigneeMembershipId: string | null;
  assigneeUserId: string | null;
  title: string;
  description: string;
  category: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  resolutionNote: string | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface CommentRecord {
  id: string;
  appId: string;
  tenantId: string;
  ticketId: string;
  authorMembershipId: string | null;
  authorUserId: string;
  body: string;
  isInternal: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function makeSupportHarness() {
  const tickets: TicketRecord[] = [];
  const comments: CommentRecord[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const memberships = [
    { id: 'm-a1', appId: 'app-1', tenantId: 'tenant-a', userId: 'user-a1', roleId: 'role-a', status: 'active' },
    { id: 'm-a2', appId: 'app-1', tenantId: 'tenant-a', userId: 'user-a2', roleId: 'role-a', status: 'active' },
    { id: 'm-b1', appId: 'app-1', tenantId: 'tenant-b', userId: 'user-b1', roleId: 'role-b', status: 'active' },
  ];
  const users = [
    { id: 'user-a1', email: 'a1@example.com', displayName: 'Alice', status: 'active', deletedAt: null },
    { id: 'user-a2', email: 'a2@example.com', displayName: 'Aaron', status: 'active', deletedAt: null },
    { id: 'user-b1', email: 'b1@example.com', displayName: 'Bob', status: 'active', deletedAt: null },
  ];

  let ticketSeq = 0;
  let commentSeq = 0;

  function matchesWhere(ticket: TicketRecord, where: Record<string, any>): boolean {
    if (where.appId !== undefined && ticket.appId !== where.appId) return false;
    if (where.tenantId !== undefined && ticket.tenantId !== where.tenantId) return false;
    if (where.status !== undefined && ticket.status !== where.status) return false;
    if (where.priority !== undefined && ticket.priority !== where.priority) return false;
    if (where.category !== undefined && ticket.category !== where.category) return false;
    if (Array.isArray(where.OR)) {
      const needle = String(where.OR[0]?.ticketNo?.contains ?? '').toLowerCase();
      const hit =
        ticket.ticketNo.toLowerCase().includes(needle) ||
        ticket.title.toLowerCase().includes(needle) ||
        ticket.description.toLowerCase().includes(needle);
      if (!hit) return false;
    }
    return true;
  }

  const prisma = {
    supportTicket: {
      findMany: async ({ where, skip = 0, take = 20 }: any) =>
        tickets
          .filter((t) => matchesWhere(t, where ?? {}))
          .slice(skip, skip + take)
          .map((t) => ({
            ...t,
            _count: { comments: comments.filter((c) => c.ticketId === t.id).length },
          })),
      count: async ({ where }: any) =>
        tickets.filter((t) => matchesWhere(t, where ?? {})).length,
      groupBy: async ({ where }: any) => {
        const filtered = tickets.filter((t) => matchesWhere(t, where ?? {}));
        const grouped = new Map<string, number>();
        for (const item of filtered) {
          grouped.set(item.status, (grouped.get(item.status) ?? 0) + 1);
        }
        return [...grouped.entries()].map(([status, count]) => ({
          status,
          _count: { _all: count },
        }));
      },
      findUnique: async ({ where, include }: any) => {
        const found = tickets.find((t) => t.id === where.id);
        if (!found) return null;
        if (include?.comments) {
          return {
            ...found,
            comments: comments.filter((c) => c.ticketId === found.id),
          };
        }
        return found;
      },
      create: async ({ data }: any) => {
        const now = new Date();
        const record: TicketRecord = {
          id: `ticket-${++ticketSeq}`,
          appId: data.appId,
          tenantId: data.tenantId,
          ticketNo: data.ticketNo,
          creatorMembershipId: data.creatorMembershipId,
          creatorUserId: data.creatorUserId,
          assigneeMembershipId: null,
          assigneeUserId: null,
          title: data.title,
          description: data.description,
          category: data.category ?? 'general',
          priority: data.priority ?? 'medium',
          status: data.status ?? 'open',
          resolutionNote: null,
          resolvedAt: null,
          closedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        tickets.push(record);
        return record;
      },
      update: async ({ where, data }: any) => {
        const idx = tickets.findIndex((t) => t.id === where.id);
        tickets[idx] = { ...tickets[idx], ...data, updatedAt: new Date() };
        return tickets[idx];
      },
    },
    supportComment: {
      create: async ({ data }: any) => {
        const now = new Date();
        const record: CommentRecord = {
          id: `comment-${++commentSeq}`,
          appId: data.appId,
          tenantId: data.tenantId,
          ticketId: data.ticketId,
          authorMembershipId: data.authorMembershipId ?? null,
          authorUserId: data.authorUserId,
          body: data.body,
          isInternal: Boolean(data.isInternal),
          createdAt: now,
          updatedAt: now,
        };
        comments.push(record);
        return record;
      },
    },
    tenantMembership: {
      findFirst: async ({ where }: any) =>
        memberships.find(
          (m) =>
            m.id === where.id &&
            m.appId === where.appId &&
            m.status === where.status,
        ) ?? null,
    },
    user: {
      findMany: async ({ where }: any) =>
        users.filter((u) => where.id.in.includes(u.id)),
      findFirst: async ({ where }: any) =>
        users.find((u) => u.id === where.id && u.status === where.status) ?? null,
    },
  };

  const service = new SupportService(
    prisma as never,
    { write: async (entry: Record<string, unknown>) => auditLogs.push(entry) } as never,
  );

  return { service, auditLogs };
}

const tenantAContext: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-a',
  userId: 'user-a1',
  isPlatform: false,
  roleIds: ['role-a'],
};
const tenantAUser = {
  sub: 'user-a1',
  memberships: [{ id: 'm-a1', appId: 'app-1', tenantId: 'tenant-a', userId: 'user-a1', roleId: 'role-a' }],
};

const tenantBContext: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-b',
  userId: 'user-b1',
  isPlatform: false,
  roleIds: ['role-b'],
};
const tenantBUser = {
  sub: 'user-b1',
  memberships: [{ id: 'm-b1', appId: 'app-1', tenantId: 'tenant-b', userId: 'user-b1', roleId: 'role-b' }],
};

test('SupportService enforces ticket lifecycle, counts, comments, and audit logging', async () => {
  const { service, auditLogs } = makeSupportHarness();

  const created = await service.create(
    {
      title: 'Webhook signature mismatch',
      description: 'Verify HMAC-SHA256 header format',
      priority: 'high',
      category: 'integration',
    },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(created.status, 'open');
  assert.equal(created.tenantId, 'tenant-a');
  assert.equal(created.creator?.email, 'a1@example.com');

  await assert.rejects(
    () => service.reopen(created.id, {}, tenantAUser, tenantAContext),
    BadRequestException,
  );

  const assigned = await service.assign(
    created.id,
    { assigneeMembershipId: 'm-a2' },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(assigned.status, 'in_progress');
  assert.equal(assigned.assigneeMembershipId, 'm-a2');
  assert.equal(assigned.assigneeUserId, 'user-a2');

  const comment = await service.addComment(
    created.id,
    { body: 'Investigating raw payload hashing' },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(comment.author?.displayName, 'Alice');

  const resolved = await service.resolve(
    created.id,
    { resolutionNote: 'Updated webhook secret verification docs' },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(resolved.status, 'resolved');
  assert.ok(resolved.resolvedAt instanceof Date);

  const closed = await service.close(
    created.id,
    { reason: 'Confirmed by customer' },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(closed.status, 'closed');
  assert.ok(closed.closedAt instanceof Date);

  await assert.rejects(
    () => service.addComment(created.id, { body: 'Late note' }, tenantAUser, tenantAContext),
    BadRequestException,
  );

  const reopened = await service.reopen(
    created.id,
    { reason: 'Follow-up question' },
    tenantAUser,
    tenantAContext,
  );
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.resolvedAt, null);
  assert.equal(reopened.closedAt, null);

  const list = await service.list({ search: 'HMAC' }, tenantAContext);
  assert.equal(list.total, 1);
  assert.equal(list.counts.all, 1);
  assert.equal(list.counts.open, 1);
  assert.equal(list.items[0].commentCount, 1);
  const categoryList = await service.list(
    { category: 'integration' },
    tenantAContext,
  );
  assert.equal(categoryList.total, 1);
  assert.equal(categoryList.items[0].id, created.id);
  assert.equal(
    (await service.list({ category: 'billing' }, tenantAContext)).total,
    0,
  );
  assert.equal(auditLogs.length, 6);
});

test('SupportService enforces strict multi-tenant isolation across Tenant A and Tenant B', async () => {
  const { service } = makeSupportHarness();

  const ticketA = await service.create(
    { title: 'Tenant A private issue', description: 'Secret details' },
    tenantAUser,
    tenantAContext,
  );
  await service.create(
    { title: 'Tenant B issue', description: 'Tenant B details' },
    tenantBUser,
    tenantBContext,
  );

  // Tenant B spoofing query.tenantId='tenant-a' still gets clamped to tenant-b
  const bList = await service.list({ tenantId: 'tenant-a' }, tenantBContext);
  assert.equal(bList.total, 1);
  assert.equal(bList.items[0].tenantId, 'tenant-b');

  // Tenant B spoofing body.tenantId='tenant-a' on create is rejected
  await assert.rejects(
    () =>
      service.create(
        { title: 'Spoof', description: 'Attempt', tenantId: 'tenant-a' },
        tenantBUser,
        tenantBContext,
      ),
    ForbiddenException,
  );

  // Tenant B cannot read, assign, update, resolve, close, reopen, or comment on Tenant A ticket
  await assert.rejects(() => service.get(ticketA.id, tenantBContext), ForbiddenException);
  await assert.rejects(
    () => service.update(ticketA.id, { title: 'Hacked' }, tenantBUser, tenantBContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.assign(ticketA.id, {}, tenantBUser, tenantBContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.resolve(ticketA.id, {}, tenantBUser, tenantBContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.close(ticketA.id, {}, tenantBUser, tenantBContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.addComment(ticketA.id, { body: 'Cross-tenant' }, tenantBUser, tenantBContext),
    ForbiddenException,
  );

  // Tenant A cannot assign a ticket to Tenant B's membership
  await assert.rejects(
    () =>
      service.assign(
        ticketA.id,
        { assigneeMembershipId: 'm-b1' },
        tenantAUser,
        tenantAContext,
      ),
    ForbiddenException,
  );
});

test('SupportController declares RequireModule(support) and granular permissions', () => {
  assert.equal(Reflect.getMetadata(REQUIRED_MODULE_KEY, SupportController), 'support');
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.list),
    ['support.ticket.read'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.create),
    ['support.ticket.create'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.assign),
    ['support.ticket.assign'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.resolve),
    ['support.ticket.resolve'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.close),
    ['support.ticket.close'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.reopen),
    ['support.ticket.reopen'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, SupportController.prototype.addComment),
    ['support.comment.create'],
  );
});
