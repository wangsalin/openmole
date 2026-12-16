import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationTemplateService } from './notification-template.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['tenant-owner'],
};

const user = { sub: 'user-a', email: 'owner@example.com' };

function template(overrides: Record<string, unknown> = {}) {
  return {
    id: 'template-1',
    scopeKey: 'tenant:app-a:tenant-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    templateKey: 'announcement.default',
    name: 'Default announcement',
    description: null,
    channel: 'email',
    subject: '[{{level}}] {{title}}',
    body: '{{title}}\n\n{{content}}',
    variables: null,
    status: 'active',
    createdBy: user.sub,
    updatedBy: user.sub,
    createdAt: new Date('2026-12-14T10:00:00Z'),
    updatedAt: new Date('2026-12-14T10:00:00Z'),
    ...overrides,
  };
}

function makeService(overrides: Record<string, any> = {}) {
  const calls: Record<string, any> = {};
  const prisma = {
    notificationTemplate: {
      findMany: async (args: any) => {
        calls.findMany = args;
        return [];
      },
      count: async (args: any) => {
        calls.count = args;
        return 0;
      },
      groupBy: async (args: any) => {
        calls.groupBy = args;
        return [];
      },
      findUnique: async (args: any) => {
        calls.findUnique = args;
        return template();
      },
      create: async (args: any) => {
        calls.create = args;
        return template(args.data);
      },
      update: async (args: any) => {
        calls.update = args;
        return template({ ...args.data, id: 'template-1' });
      },
      ...overrides.notificationTemplate,
    },
  };
  return {
    service: new NotificationTemplateService(
      prisma as unknown as PrismaService,
    ),
    calls,
  };
}

test('tenant template creation is scoped to the current tenant', async () => {
  const { service, calls } = makeService();
  const result = await service.create(
    {
      templateKey: 'announcement.default',
      name: 'Default announcement',
      subject: '[{{level}}] {{title}}',
      body: '{{title}}\n\n{{content}}',
      scope: 'tenant',
    },
    user,
    tenantContext,
  );

  assert.equal(calls.create.data.appId, 'app-a');
  assert.equal(calls.create.data.tenantId, 'tenant-a');
  assert.equal(calls.create.data.scopeKey, 'tenant:app-a:tenant-a');
  assert.equal(result.scope, 'tenant');
});

test('tenant administrators cannot manage global notification templates', async () => {
  const { service } = makeService({
    notificationTemplate: {
      findUnique: async () =>
        template({ appId: null, tenantId: null, scopeKey: 'platform' }),
    },
  });
  await assert.rejects(
    () => service.archive('template-1', user, tenantContext),
    ForbiddenException,
  );
});

test('template preview escapes configured variables', async () => {
  const { service } = makeService({
    notificationTemplate: {
      findUnique: async () =>
        template({
          subject: '{{title}}',
          body: '{{content}}',
        }),
    },
  });
  const rendered = await service.preview(
    'template-1',
    { variables: { title: '<unsafe>', content: '<script>x</script>' } },
    tenantContext,
  );
  assert.equal(rendered.subject, '<unsafe>');
  assert.match(rendered.html, /&lt;script&gt;x&lt;\/script&gt;/);
});
