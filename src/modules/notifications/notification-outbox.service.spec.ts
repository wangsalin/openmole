import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { test } from 'node:test';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationOutboxService } from './notification-outbox.service';

test('announcement outbox resolves tenant members, deduplicates email, and snapshots content', async () => {
  let created: any[] = [];
  const tx = {
    notificationTemplate: {
      findUnique: async () => null,
    },
    app: {
      findUnique: async () => ({ name: 'Demo App' }),
    },
    tenant: {
      findUnique: async () => ({ name: 'Demo Tenant' }),
    },
    tenantMembership: {
      findMany: async () => [{ userId: 'user-1' }, { userId: 'user-2' }],
    },
    user: {
      findMany: async () => [
        {
          id: 'user-1',
          email: 'USER@example.com',
          displayName: 'User One',
        },
        {
          id: 'user-2',
          email: 'user@example.com',
          displayName: 'Duplicate User',
        },
      ],
    },
    notificationOutbox: {
      createMany: async ({ data }: any) => {
        created = data;
        return { count: data.length };
      },
    },
  };
  const service = new NotificationOutboxService({
    notificationOutbox: {},
  } as unknown as PrismaService);

  const result = await service.prepareAnnouncement(
    tx as any,
    {
      id: 'announcement-1',
      appId: 'app-a',
      tenantId: 'tenant-a',
      title: 'Maintenance',
      content: 'Tonight at 22:00',
      level: 'warning',
      emailEnabled: true,
      notificationTemplateId: null,
    },
    { sub: 'admin-1' },
  );

  assert.deepEqual(result, { prepared: 1 });
  assert.equal(created.length, 1);
  assert.equal(created[0].recipient, 'USER@example.com');
  assert.equal(created[0].subject, '[warning] Maintenance · OpenMole');
  assert.match(created[0].body, /Tonight at 22:00/);
  assert.ok(created[0].availableAt.getTime() <= Date.now());
});

test('announcement outbox rejects archived or cross-scope templates', async () => {
  const service = new NotificationOutboxService({
    notificationOutbox: {},
  } as unknown as PrismaService);
  const tx = {
    notificationTemplate: {
      findUnique: async () => ({
        id: 'template-1',
        appId: 'app-b',
        tenantId: null,
        channel: 'email',
        status: 'active',
      }),
    },
  };

  await assert.rejects(
    () =>
      service.prepareAnnouncement(
        tx as any,
        {
          id: 'announcement-1',
          appId: 'app-a',
          tenantId: null,
          title: 'Maintenance',
          content: 'Tonight',
          level: 'info',
          emailEnabled: true,
          notificationTemplateId: 'template-1',
        },
        { sub: 'admin-1' },
      ),
    BadRequestException,
  );
});

test('scheduled announcements delay outbox delivery until their publish time', async () => {
  let created: any[] = [];
  const scheduledFor = new Date(Date.now() + 60 * 60 * 1000);
  const tx = {
    notificationTemplate: {
      findUnique: async () => null,
    },
    app: {
      findUnique: async () => ({ name: 'Demo App' }),
    },
    tenant: {
      findUnique: async () => ({ name: 'Demo Tenant' }),
    },
    tenantMembership: {
      findMany: async () => [{ userId: 'user-1' }],
    },
    user: {
      findMany: async () => [
        {
          id: 'user-1',
          email: 'user@example.com',
          displayName: 'User One',
        },
      ],
    },
    notificationOutbox: {
      createMany: async ({ data }: any) => {
        created = data;
        return { count: data.length };
      },
    },
  };
  const service = new NotificationOutboxService({
    notificationOutbox: {},
  } as unknown as PrismaService);

  await service.prepareAnnouncement(
    tx as any,
    {
      id: 'announcement-scheduled',
      appId: 'app-a',
      tenantId: 'tenant-a',
      title: 'Scheduled maintenance',
      content: 'Starts later',
      level: 'info',
      emailEnabled: true,
      notificationTemplateId: null,
      startsAt: scheduledFor,
      publishedAt: scheduledFor,
    },
    { sub: 'admin-1' },
  );

  assert.equal(created.length, 1);
  assert.equal(created[0].availableAt.getTime(), scheduledFor.getTime());
});

test('dispatchDue only polls deliveries whose availableAt is due', async () => {
  let query: any;
  const queued: Array<{ data: any; options: any }> = [];
  const prisma = {
    notificationOutbox: {
      updateMany: async () => ({ count: 0 }),
      findMany: async (args: any) => {
        query = args;
        return [
          {
            id: 'outbox-due',
            dedupeKey: 'announcement:due:email:user@example.com',
            announcementId: 'announcement-due',
            templateId: null,
            appId: 'app-a',
            tenantId: 'tenant-a',
            userId: 'user-1',
            channel: 'email',
            recipient: 'user@example.com',
            subject: 'Due',
            body: 'Due now',
            status: 'pending',
            attemptCount: 0,
            maxAttempts: 5,
            availableAt: new Date(Date.now() - 1000),
            lockedAt: null,
            sentAt: null,
            providerMessageId: null,
            lastError: null,
            createdBy: null,
            createdAt: new Date(Date.now() - 2000),
            updatedAt: new Date(Date.now() - 1000),
          },
        ];
      },
    },
  };
  const queue = {
    add: async (_name: string, data: any, options: any) => {
      queued.push({ data, options });
      return { id: data.outboxId };
    },
  };
  const service = new NotificationOutboxService(
    prisma as unknown as PrismaService,
    undefined,
    undefined,
    undefined,
    queue as any,
  );

  const result = await service.dispatchDue();

  assert.deepEqual(query.where.status, { in: ['pending', 'failed'] });
  assert.ok(query.where.availableAt.lte instanceof Date);
  assert.equal(result.queued, 1);
  assert.equal(queued[0].data.outboxId, 'outbox-due');
  assert.equal(queued[0].options.delay, 0);
});

test('scheduled pending deliveries cannot be retried before their scheduled time', async () => {
  const scheduledAt = new Date(Date.now() + 60 * 60 * 1000);
  const prisma = {
    notificationOutbox: {
      findUnique: async () => ({
        id: 'outbox-scheduled',
        appId: 'app-a',
        tenantId: 'tenant-a',
        channel: 'email',
        status: 'pending',
        attemptCount: 0,
        maxAttempts: 5,
        availableAt: scheduledAt,
      }),
      update: async () => {
        throw new Error('scheduled pending delivery must not be retried early');
      },
    },
  };
  const service = new NotificationOutboxService(
    prisma as unknown as PrismaService,
  );
  const tenantContext = {
    appId: 'app-a',
    tenantId: 'tenant-a',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['tenant-owner'],
  };

  await assert.rejects(
    () =>
      service.retry(
        'outbox-scheduled',
        { sub: 'user-1', email: 'admin@example.com' },
        tenantContext,
      ),
    BadRequestException,
  );
});

test('outbox processor records successful delivery attempts', async () => {
  const calls: Record<string, any> = {};
  const row = {
    id: 'outbox-1',
    status: 'pending',
    attemptCount: 0,
    maxAttempts: 5,
    lockedAt: null,
    recipient: 'user@example.com',
    subject: 'Subject',
    body: 'Body',
    availableAt: new Date(),
  };
  const prisma = {
    notificationOutbox: {
      findUnique: async () => row,
      updateMany: async () => ({ count: 1 }),
      update: async (args: any) => {
        calls.outbox = args;
        return { ...row, ...args.data };
      },
    },
    notificationDeliveryAttempt: {
      create: async (args: any) => {
        calls.createdAttempt = args;
        return { id: 'attempt-1', ...args.data };
      },
      update: async (args: any) => {
        calls.attempt = args;
        return { id: 'attempt-1', ...args.data };
      },
    },
    $transaction: async (operations: Promise<unknown>[]) =>
      Promise.all(operations),
  };
  const service = new NotificationOutboxService(
    prisma as unknown as PrismaService,
    undefined,
    undefined,
    {
      transport: 'outbox',
      assertReady: () => undefined,
      send: async () => ({ id: 'mail-1', transport: 'outbox' }),
    },
  );

  const result = await service.processOutbox('outbox-1');

  assert.deepEqual(result, { status: 'succeeded', transport: 'outbox' });
  assert.equal(calls.createdAttempt.data.attemptNumber, 1);
  assert.equal(calls.attempt.data.status, 'succeeded');
  assert.equal(calls.outbox.data.status, 'succeeded');
  assert.equal(calls.outbox.data.providerMessageId, 'mail-1');
});

test('outbox processor records safe failure details and schedules a retry', async () => {
  const calls: Record<string, any> = {};
  const row = {
    id: 'outbox-2',
    status: 'pending',
    attemptCount: 0,
    maxAttempts: 5,
    lockedAt: null,
    recipient: 'user@example.com',
    subject: 'Subject',
    body: 'Body',
    availableAt: new Date(),
  };
  const prisma = {
    notificationOutbox: {
      findUnique: async () => row,
      updateMany: async () => ({ count: 1 }),
      update: async (args: any) => {
        calls.outbox = args;
        return { ...row, ...args.data };
      },
    },
    notificationDeliveryAttempt: {
      create: async (args: any) => ({ id: 'attempt-2', ...args.data }),
      update: async (args: any) => {
        calls.attempt = args;
        return { id: 'attempt-2', ...args.data };
      },
    },
    $transaction: async (operations: Promise<unknown>[]) =>
      Promise.all(operations),
  };
  const service = new NotificationOutboxService(
    prisma as unknown as PrismaService,
    undefined,
    undefined,
    {
      transport: 'smtp',
      assertReady: () => undefined,
      send: async () => {
        throw new Error('SMTP password=top-secret');
      },
    },
  );

  const result = await service.processOutbox('outbox-2');

  assert.equal(result.status, 'failed');
  assert.equal(calls.attempt.data.status, 'failed');
  assert.equal(calls.outbox.data.status, 'failed');
  assert.equal(calls.outbox.data.lastError.includes('top-secret'), false);
  assert.ok(calls.outbox.data.availableAt instanceof Date);
});
