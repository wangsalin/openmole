import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['tenant-owner'],
};

const platformContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  isPlatform: true,
  isAppScope: false,
  roleIds: ['platform-operator'],
};

const superAdminContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ['platform-super-admin'],
};

const user = {
  sub: 'user-1',
  email: 'user@example.com',
};

function announcement(overrides: Record<string, unknown> = {}) {
  return {
    id: 'announcement-1',
    appId: 'app-a',
    tenantId: 'tenant-a',
    title: 'Maintenance',
    content: 'Window at 22:00',
    level: 'warning',
    status: 'published',
    pinned: true,
    startsAt: null,
    expiresAt: null,
    publishedAt: new Date('2026-12-14T10:00:00Z'),
    archivedAt: null,
    createdBy: 'admin-1',
    updatedBy: 'admin-1',
    createdAt: new Date('2026-12-14T09:00:00Z'),
    updatedAt: new Date('2026-12-14T10:00:00Z'),
    ...overrides,
  };
}

function makeService(overrides: Record<string, any> = {}) {
  const calls: Record<string, any> = {};
  const prisma = {
    announcement: {
      findMany: async (args: any) => {
        calls.findMany = args;
        return [];
      },
      count: async (args: any) => {
        calls.count ??= [];
        calls.count.push(args);
        return 0;
      },
      groupBy: async (args: any) => {
        calls.groupBy = args;
        return [];
      },
      findFirst: async (args: any) => {
        calls.findFirst = args;
        return { id: 'announcement-1' };
      },
      findUnique: async (args: any) => {
        calls.findUnique = args;
        return announcement();
      },
      create: async (args: any) => {
        calls.create = args;
        return announcement({
          ...args.data,
          id: 'announcement-created',
        });
      },
      update: async (args: any) => {
        calls.update = args;
        return announcement({ ...args.data });
      },
      ...overrides.announcement,
    },
    announcementReceipt: {
      upsert: async (args: any) => {
        calls.upsert = args;
        return { id: 'receipt-1', ...args.create };
      },
      createMany: async (args: any) => {
        calls.createMany = args;
        return { count: args.data.length };
      },
      ...overrides.announcementReceipt,
    },
    notificationOutbox: {
      updateMany: async (args: any) => {
        calls.outboxUpdateMany = args;
        return { count: 0 };
      },
      ...overrides.notificationOutbox,
    },
    $transaction: async (callback: (tx: any) => Promise<unknown>) => {
      const tx = {
        announcement: {
          update: async (args: any) => {
            calls.update = args;
            return announcement({ ...args.data });
          },
        },
        notificationOutbox: {
          updateMany: async (args: any) => {
            calls.outboxUpdateMany = args;
            return { count: 1 };
          },
        },
      };
      return callback(tx);
    },
  };
  return {
    service: new NotificationsService(prisma as unknown as PrismaService),
    calls,
  };
}

test('notification inbox applies global, app, and tenant visibility scopes', async () => {
  const { service, calls } = makeService();
  const result = await service.list({ page: 1, pageSize: 20 }, user, tenantContext);

  assert.equal(result.items.length, 0);
  const scopeOr = calls.findMany.where.AND[2].OR;
  assert.deepEqual(scopeOr, [
    { appId: null, tenantId: null },
    { appId: 'app-a', tenantId: null },
    { appId: 'app-a', tenantId: 'tenant-a' },
  ]);
  assert.equal(calls.findMany.where.status, 'published');
});

test('personal notification view exposes read state without leaking author ids', async () => {
  const { service } = makeService({
    announcement: {
      findMany: async () => [
        {
          ...announcement(),
          receipts: [{ readAt: new Date('2026-12-14T11:00:00Z') }],
        },
      ],
    },
  });
  const result = await service.list({}, user, tenantContext);

  assert.equal(result.items[0].read, true);
  assert.equal(result.items[0].readAt?.toISOString(), '2026-12-14T11:00:00.000Z');
  assert.equal('createdBy' in result.items[0], false);
});

test('tenant administrators cannot manage app-wide or global announcements', async () => {
  const { service } = makeService({
    announcement: {
      findUnique: async () => announcement({ tenantId: null }),
    },
  });

  await assert.rejects(
    () => service.publish('announcement-1', user, tenantContext),
    ForbiddenException,
  );

  const global = makeService({
    announcement: {
      findUnique: async () => announcement({ appId: null, tenantId: null }),
    },
  }).service;
  await assert.rejects(
    () => global.archive('announcement-1', user, tenantContext),
    ForbiddenException,
  );
});

test('only a super administrator can create a platform-global announcement', async () => {
  const tenantService = makeService().service;
  await assert.rejects(
    () =>
      tenantService.create(
        {
          title: 'Global',
          content: 'All apps',
          scope: 'platform',
        },
        user,
        tenantContext,
      ),
    ForbiddenException,
  );

  const { service, calls } = makeService();
  const created = await service.create(
    {
      title: 'Global',
      content: 'All apps',
      scope: 'platform',
      level: 'critical',
      pinned: true,
    },
    user,
    superAdminContext,
  );
  assert.equal(calls.create.data.appId, null);
  assert.equal(calls.create.data.tenantId, null);
  assert.equal(calls.create.data.status, 'draft');
  assert.equal(created.scope, 'platform');
});

test('announcement publishing and archiving update state without cross-scope access', async () => {
  let current = announcement({ status: 'draft' });
  const { service, calls } = makeService({
    announcement: {
      findUnique: async () => current,
      update: async ({ data }: any) => {
        calls.update = { data };
        current = { ...current, ...data };
        return current;
      },
    },
  });
  const published = await service.publish('announcement-1', user, tenantContext);
  assert.equal(published.status, 'published');
  assert.ok(calls.update.data.publishedAt instanceof Date);

  const archived = await service.archive('announcement-1', user, tenantContext);
  assert.equal(archived.status, 'archived');
  assert.ok(calls.update.data.archivedAt instanceof Date);
  assert.equal(calls.outboxUpdateMany.where.announcementId, 'announcement-1');
  assert.deepEqual(calls.outboxUpdateMany.where.status, {
    in: ['pending', 'failed'],
  });
  assert.equal(calls.outboxUpdateMany.data.status, 'cancelled');

  const platform = makeService();
  await platform.service.create(
    {
      title: 'App notice',
      content: 'Current app only',
      scope: 'app',
    },
    user,
    platformContext,
  );
  assert.equal(platform.calls.create.data.appId, 'app-a');
  assert.equal(platform.calls.create.data.tenantId, null);
});

test('publishing an email announcement prepares outbox rows in the same transaction and dispatches them', async () => {
  const calls: Record<string, any> = {};
  const current = announcement({
    status: 'draft',
    emailEnabled: true,
    notificationTemplateId: 'template-1',
  });
  const prisma = {
    announcement: {
      findUnique: async () => current,
      update: async () => {
        throw new Error('publish must use the transaction client');
      },
    },
    $transaction: async (callback: (tx: any) => Promise<unknown>) =>
      callback({
        announcement: {
          update: async (args: any) => {
            calls.update = args;
            return {
              ...current,
              ...args.data,
            };
          },
        },
      }),
  };
  const outbox = {
    prepareAnnouncement: async (tx: any, row: any, requestUser: any) => {
      calls.prepared = { tx, row, requestUser };
      return { prepared: 2 };
    },
    dispatchAnnouncement: async (announcementId: string) => {
      calls.dispatched = announcementId;
      return { queued: 2, failed: 0 };
    },
  };
  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    undefined,
    outbox as any,
  );

  const result = await service.publish(
    'announcement-1',
    user,
    tenantContext,
  );

  assert.equal(calls.update.data.status, 'published');
  assert.equal(calls.prepared.row.id, 'announcement-1');
  assert.equal(calls.dispatched, 'announcement-1');
  assert.deepEqual(result.delivery, { queued: 2, failed: 0 });
});

test('publishing a future announcement schedules visibility and delivery time', async () => {
  const calls: Record<string, any> = {};
  const startsAt = new Date(Date.now() + 60 * 60 * 1000);
  const current = announcement({
    status: 'draft',
    startsAt,
    publishedAt: null,
    emailEnabled: true,
    notificationTemplateId: 'template-1',
  });
  const prisma = {
    announcement: {
      findUnique: async () => current,
      update: async () => {
        throw new Error('publish must use the transaction client');
      },
    },
    $transaction: async (callback: (tx: any) => Promise<unknown>) =>
      callback({
        announcement: {
          update: async (args: any) => {
            calls.update = args;
            return { ...current, ...args.data };
          },
        },
      }),
  };
  const outbox = {
    prepareAnnouncement: async (tx: any, row: any) => {
      calls.prepared = { tx, row };
      return { prepared: 1 };
    },
    dispatchAnnouncement: async (announcementId: string) => {
      calls.dispatched = announcementId;
      return { queued: 0, failed: 0 };
    },
  };
  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    undefined,
    outbox as any,
  );

  const result = await service.publish('announcement-1', user, tenantContext);

  assert.equal(calls.update.data.publishedAt.getTime(), startsAt.getTime());
  assert.equal(calls.prepared.row.publishedAt.getTime(), startsAt.getTime());
  assert.equal(result.scheduled, true);
  assert.equal(result.scheduledFor, startsAt.toISOString());
  assert.deepEqual(result.delivery, { queued: 0, failed: 0 });
});

test('published announcements are immutable and archived announcements cannot be republished', async () => {
  const publishedService = makeService({
    announcement: {
      findUnique: async () => announcement({ status: 'published' }),
    },
  }).service;
  await assert.rejects(
    () =>
      publishedService.update(
        'announcement-1',
        { title: 'Changed after publish' },
        user,
        tenantContext,
      ),
    BadRequestException,
  );

  const archivedService = makeService({
    announcement: {
      findUnique: async () => announcement({ status: 'archived' }),
    },
  }).service;
  await assert.rejects(
    () => archivedService.publish('announcement-1', user, tenantContext),
    BadRequestException,
  );
});

test('archived announcements cannot be edited while drafts remain editable', async () => {
  const archivedService = makeService({
    announcement: {
      findUnique: async () => announcement({ status: 'archived' }),
    },
  }).service;
  await assert.rejects(
    () =>
      archivedService.update(
        'announcement-1',
        { content: 'Changed after archive' },
        user,
        tenantContext,
      ),
    BadRequestException,
  );

  const { service, calls } = makeService({
    announcement: {
      findUnique: async () => announcement({ status: 'draft' }),
      update: async (args: any) => {
        calls.update = args;
        return announcement({ ...args.data, status: 'draft' });
      },
    },
  });
  const updated = await service.update(
    'announcement-1',
    { content: 'Updated draft body' },
    user,
    tenantContext,
  );
  assert.equal(updated.content, 'Updated draft body');
  assert.equal(calls.update.data.content, 'Updated draft body');
});

test('immediate publishing keeps now as publishedAt and is not marked scheduled', async () => {
  const calls: Record<string, any> = {};
  const current = announcement({
    status: 'draft',
    startsAt: new Date(Date.now() - 60_000),
    publishedAt: null,
    emailEnabled: false,
  });
  const { service } = makeService({
    announcement: {
      findUnique: async () => current,
      update: async (args: any) => {
        calls.update = args;
        return announcement({ ...current, ...args.data });
      },
    },
  });
  const before = Date.now();
  const result = await service.publish('announcement-1', user, tenantContext);
  const after = Date.now();

  assert.equal(result.scheduled, false);
  assert.equal(result.scheduledFor, null);
  assert.ok(calls.update.data.publishedAt.getTime() >= before);
  assert.ok(calls.update.data.publishedAt.getTime() <= after);
});
