import assert from 'node:assert/strict';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { test } from 'node:test';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { BUILTIN_MODULES } from '../../common/modules/module-registry';
import { TENANT_ROLE_TEMPLATES } from '../../common/tenant-role-templates';
import { TenantContext } from '../../common/types/authenticated-request';
import {
  buildTenantExportFilename,
  TenantExportService,
} from './tenant-export.service';
import { TenantsController } from './tenants.controller';

function makeExportFixture() {
  const now = new Date('2026-12-16T08:00:00.000Z');
  const earlier = new Date('2026-12-15T08:00:00.000Z');
  const calls: string[] = [];
  const createdAudits: Array<Record<string, unknown>> = [];

  const tenant = {
    id: 'tenant-1',
    appId: 'app-1',
    name: 'Acme',
    tenantType: 'enterprise',
    contactName: 'Alice',
    phone: '13800000001',
    email: 'alice@acme.example',
    industry: 'manufacturing',
    region: 'cn-east',
    status: 'active',
    currentPlanId: 'plan-pro',
    subscriptionStatus: 'active',
    expiredAt: new Date('2027-01-01T00:00:00.000Z'),
    source: 'sales',
    remark: 'handoff',
    config: { secret: 'must-not-leak' },
    createdAt: earlier,
    updatedAt: now,
    deletedAt: null,
  };
  const memberships = [
    {
      id: 'membership-1',
      userId: 'user-1',
      roleId: 'role-1',
      status: 'active',
      createdAt: now,
      updatedAt: now,
      passwordHash: 'must-not-leak',
    },
    {
      id: 'membership-2',
      userId: 'user-2',
      roleId: 'role-2',
      status: 'disabled',
      createdAt: earlier,
      updatedAt: earlier,
    },
  ];
  const users = [
    {
      id: 'user-1',
      email: 'owner@acme.example',
      displayName: 'Owner',
      status: 'active',
      phone: '13900000000',
      passwordHash: 'must-not-leak',
      authVersion: 7,
    },
    {
      id: 'user-2',
      email: 'member@acme.example',
      displayName: 'Member',
      status: 'active',
      passwordHash: 'must-not-leak',
    },
  ];
  const roles = [
    {
      id: 'role-1',
      roleKey: 'tenant_owner',
      name: 'Tenant Owner',
      dataScope: 'tenant',
      isBuiltin: true,
      permissionIds: ['secret-permission'],
    },
    {
      id: 'role-2',
      roleKey: 'tenant_member',
      name: 'Tenant Member',
      dataScope: 'own',
      isBuiltin: true,
    },
  ];
  const subscriptions = [
    {
      id: 'sub-1',
      planId: 'plan-pro',
      status: 'active',
      startAt: earlier,
      endAt: new Date('2027-01-01T00:00:00.000Z'),
      autoRenew: true,
      createdAt: earlier,
      updatedAt: now,
      providerSecret: 'must-not-leak',
    },
  ];
  const plans = [{ id: 'plan-pro', name: 'Pro Plan' }];
  const orders = [
    {
      id: 'order-1',
      orderNo: 'OM-001',
      kind: 'plan',
      planId: 'plan-pro',
      rechargePackageId: null,
      amount: { toString: () => '99.50' },
      currency: 'CNY',
      status: 'paid',
      paidAt: now,
      paymentExpiresAt: null,
      cancelledAt: null,
      createdAt: earlier,
      updatedAt: now,
      rawPayload: { secret: 'must-not-leak' },
    },
  ];
  const usageRows = [
    {
      featureKey: 'ai_text_generate',
      metric: 'tokens',
      _sum: {
        quantity: 120,
        costAmount: { toString: () => '0.42' },
        chargeAmount: { toString: () => '1.20' },
      },
      _count: { _all: 3 },
    },
    {
      featureKey: 'knowledge_base',
      metric: 'count',
      _sum: { quantity: 2, costAmount: null, chargeAmount: null },
      _count: { _all: 2 },
    },
  ];
  const buckets = [
    {
      id: 'bucket-1',
      featureKey: 'ai_text_generate',
      metric: 'tokens',
      limit: 1000,
      used: 120,
      periodStart: earlier,
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
      updatedAt: now,
      internalKey: 'must-not-leak',
    },
  ];
  const wallet = {
    balance: 500,
    reservedBalance: 20,
    lowBalanceThreshold: 100,
    updatedAt: now,
    secretRef: 'must-not-leak',
  };
  const tickets = [
    {
      id: 'ticket-1',
      ticketNo: 'TK-001',
      title: 'Billing question',
      category: 'billing',
      priority: 'medium',
      status: 'open',
      createdAt: earlier,
      updatedAt: now,
      resolvedAt: null,
      closedAt: null,
      description: 'private body must-not-leak',
      resolutionNote: 'internal note must-not-leak',
    },
  ];
  const announcements = [
    {
      id: 'announcement-1',
      title: 'Maintenance',
      level: 'info',
      status: 'published',
      pinned: true,
      startsAt: earlier,
      expiresAt: null,
      publishedAt: earlier,
      archivedAt: null,
      createdAt: earlier,
      updatedAt: now,
      content: 'must-not-leak',
    },
  ];
  const audits = [
    {
      id: 'audit-1',
      action: 'tenant.update',
      resource: 'tenants',
      resourceId: 'tenant-1',
      userId: 'user-1',
      createdAt: earlier,
      before: { secret: 'must-not-leak' },
      after: { passwordHash: 'must-not-leak' },
      ip: '203.0.113.10',
      userAgent: 'must-not-leak',
    },
  ];

  const limited = <T>(rows: T[], args?: { take?: number }) =>
    args?.take === undefined ? rows : rows.slice(0, args.take);

  const prisma = {
    tenant: {
      findFirst: async (args?: { where?: { id?: string } }) => {
        calls.push('tenant.findFirst');
        return args?.where?.id === tenant.id ? tenant : null;
      },
    },
    app: {
      findUnique: async (args?: { where?: { id?: string } }) => {
        calls.push('app.findUnique');
        return args?.where?.id === tenant.appId
          ? {
              id: 'app-1',
              name: 'Aurora',
              appKey: 'aurora',
              appType: 'saas',
              domain: 'aurora.example',
              status: 'active',
              createdAt: earlier,
              config: { secret: 'must-not-leak' },
            }
          : null;
      },
    },
    tenantMembership: {
      findMany: async (args?: { take?: number }) => {
        calls.push('tenantMembership.findMany');
        return limited(memberships, args);
      },
      count: async () => {
        calls.push('tenantMembership.count');
        return memberships.length;
      },
    },
    user: {
      findMany: async () => {
        calls.push('user.findMany');
        return users;
      },
    },
    role: {
      findMany: async () => {
        calls.push('role.findMany');
        return roles;
      },
    },
    subscription: {
      findMany: async (args?: { take?: number }) => {
        calls.push('subscription.findMany');
        return limited(subscriptions, args);
      },
      count: async () => {
        calls.push('subscription.count');
        return subscriptions.length;
      },
    },
    plan: {
      findMany: async () => {
        calls.push('plan.findMany');
        return plans;
      },
    },
    order: {
      findMany: async (args?: { take?: number }) => {
        calls.push('order.findMany');
        return limited(orders, args);
      },
      count: async () => {
        calls.push('order.count');
        return orders.length;
      },
    },
    usageLedger: {
      groupBy: async (args?: { take?: number }) => {
        calls.push('usageLedger.groupBy');
        return limited(usageRows, args);
      },
    },
    quotaBucket: {
      findMany: async (args?: { take?: number }) => {
        calls.push('quotaBucket.findMany');
        return limited(buckets, args);
      },
      count: async () => {
        calls.push('quotaBucket.count');
        return buckets.length;
      },
    },
    tenantWallet: {
      findFirst: async () => {
        calls.push('tenantWallet.findFirst');
        return wallet;
      },
    },
    supportTicket: {
      findMany: async (args?: { take?: number }) => {
        calls.push('supportTicket.findMany');
        return limited(tickets, args);
      },
      count: async () => {
        calls.push('supportTicket.count');
        return tickets.length;
      },
    },
    announcement: {
      findMany: async (args?: { take?: number }) => {
        calls.push('announcement.findMany');
        return limited(announcements, args);
      },
      count: async () => {
        calls.push('announcement.count');
        return announcements.length;
      },
    },
    auditLog: {
      findMany: async (args?: { take?: number }) => {
        calls.push('auditLog.findMany');
        return limited(audits, args);
      },
      count: async () => {
        calls.push('auditLog.count');
        return audits.length;
      },
      create: async (args?: { data?: Record<string, unknown> }) => {
        calls.push('auditLog.create');
        createdAudits.push(args?.data ?? {});
        return { id: `audit-export-${createdAudits.length}` };
      },
    },
  };

  return { prisma, calls, createdAudits };
}

const superAdmin: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-sa',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: [],
};

test('tenant export returns whitelisted, bounded sections and a summary audit', async () => {
  const fixture = makeExportFixture();
  const service = new TenantExportService(fixture.prisma as never);

  const bundle = await service.exportTenant(
    'tenant-1',
    { limit: 1 },
    superAdmin,
  );

  assert.equal(bundle.schemaVersion, '1.0');
  assert.deepEqual(bundle.scope, {
    appId: 'app-1',
    tenantId: 'tenant-1',
    generatedBy: 'user-sa',
  });
  assert.equal(bundle.tenant.name, 'Acme');
  assert.equal(bundle.tenant.lifecycleStatus, 'active');
  assert.equal(bundle.app?.appKey, 'aurora');
  assert.equal(bundle.sections.members.returned, 1);
  assert.equal(bundle.sections.members.total, 2);
  assert.equal(bundle.sections.members.truncated, true);
  assert.equal(bundle.sections.members.items[0]?.user?.email, 'owner@acme.example');
  assert.equal(bundle.sections.members.items[0]?.role?.roleKey, 'tenant_owner');
  assert.equal(bundle.sections.orders.items[0]?.amount, '99.50');
  assert.equal(bundle.sections.usage.returned, 1);
  assert.equal(bundle.sections.usage.truncated, true);
  assert.equal(bundle.sections.usage.total, null);
  assert.equal(bundle.sections.usage.items[0]?.costAmount, 0.42);
  assert.equal(bundle.sections.wallet.items[0]?.balance, 500);
  assert.equal(bundle.sections.supportTickets.items[0]?.title, 'Billing question');
  assert.equal(bundle.sections.announcements.items[0]?.title, 'Maintenance');
  assert.equal(bundle.sections.audits.items[0]?.action, 'tenant.update');

  const serialized = JSON.stringify(bundle);
  for (const forbidden of [
    'passwordHash',
    'authVersion',
    'must-not-leak',
    'secretRef',
    'rawPayload',
    'objectKey',
    'internalKey',
    'userAgent',
    '203.0.113.10',
    'private body',
    'internal note',
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }

  assert.equal(fixture.createdAudits.length, 1);
  const audit = fixture.createdAudits[0]!;
  assert.equal(audit.action, 'tenant.export');
  assert.equal(audit.resource, 'tenants');
  assert.equal(audit.resourceId, 'tenant-1');
  assert.equal(audit.before, undefined);
  const auditAfter = audit.after as Record<string, unknown>;
  assert.equal(auditAfter.schemaVersion, '1.0');
  assert.equal(auditAfter.limit, 1);
  assert.equal(JSON.stringify(auditAfter).includes('owner@acme.example'), false);
});

test('tenant export enforces app and tenant scope for every caller type', async () => {
  const fixture = makeExportFixture();
  const service = new TenantExportService(fixture.prisma as never);
  const base: TenantContext = {
    appId: 'app-1',
    tenantId: null,
    userId: 'user-1',
    isPlatform: false,
    isSuperAdmin: false,
    isAppScope: false,
    roleIds: ['role-app'],
  };

  await assert.doesNotReject(() =>
    service.exportTenant(
      'tenant-1',
      {},
      { ...base, isAppScope: true },
    ),
  );
  await assert.doesNotReject(() =>
    service.exportTenant('tenant-1', {}, { ...base, tenantId: 'tenant-1' }),
  );
  await assert.doesNotReject(() =>
    service.exportTenant(
      'tenant-1',
      {},
      { ...base, isPlatform: true },
    ),
  );
  await assert.rejects(
    () =>
      service.exportTenant(
        'tenant-1',
        {},
        { ...base, isAppScope: true, appId: 'app-2' },
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.exportTenant('tenant-1', {}, { ...base, tenantId: 'tenant-2' }),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.exportTenant(
        'tenant-1',
        {},
        { ...base, isPlatform: true, appId: 'app-2' },
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.exportTenant(
        'tenant-1',
        {},
        { ...base, isPlatform: true, appId: undefined },
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.exportTenant('tenant-1', {}, undefined),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.exportTenant('missing', {}, superAdmin),
    NotFoundException,
  );
});

test('tenant export skips disabled modules without querying their tables', async () => {
  const fixture = makeExportFixture();
  const moduleRegistry = {
    getResolvedModules: async () => [
      { id: 'core', effectiveEnabled: true },
      { id: 'billing', effectiveEnabled: false },
      { id: 'support', effectiveEnabled: false },
    ],
  };
  const service = new TenantExportService(
    fixture.prisma as never,
    moduleRegistry as never,
  );

  const bundle = await service.exportTenant('tenant-1', {}, superAdmin);

  assert.equal(bundle.sections.subscriptions.skipped, true);
  assert.equal(bundle.sections.orders.skipped, true);
  assert.equal(bundle.sections.usage.skipped, true);
  assert.equal(bundle.sections.quotaBuckets.skipped, true);
  assert.equal(bundle.sections.wallet.skipped, true);
  assert.equal(bundle.sections.supportTickets.skipped, true);
  assert.equal(bundle.sections.subscriptions.items.length, 0);
  assert.equal(bundle.sections.members.skipped, false);
  for (const delegate of [
    'subscription.findMany',
    'subscription.count',
    'order.findMany',
    'order.count',
    'usageLedger.groupBy',
    'quotaBucket.findMany',
    'quotaBucket.count',
    'tenantWallet.findFirst',
    'supportTicket.findMany',
    'supportTicket.count',
  ]) {
    assert.equal(fixture.calls.includes(delegate), false, delegate);
  }
});

test('tenant export filenames cannot inject paths or quotes', () => {
  const filename = buildTenantExportFilename(
    '../tenant?"name"/x',
    '2026-12-16T08:00:00.000Z',
  );
  assert.match(filename, /^tenant-export-[A-Za-z0-9_-]+-\d{8}T\d{4}Z\.json$/);
  assert.equal(filename.includes('/'), false);
  assert.equal(filename.includes('\\'), false);
  assert.equal(filename.includes('"'), false);
});

test('tenant export route and role templates expose the dedicated permission', () => {
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      TenantsController.prototype.exportTenant,
    ),
    ['tenant.export'],
  );
  const core = BUILTIN_MODULES.find((module) => module.id === 'core');
  assert.ok(core?.permissions.includes('tenant.export'));
  for (const roleKey of ['tenant_owner', 'tenant_admin']) {
    const template = TENANT_ROLE_TEMPLATES.find(
      (candidate) => candidate.roleKey === roleKey,
    );
    assert.ok(template?.permissions.includes('tenant.export'), roleKey);
  }
});

test('tenant export controller returns no-store attachment headers', async () => {
  const fixture = makeExportFixture();
  const service = new TenantExportService(fixture.prisma as never);
  const bundle = await service.exportTenant('tenant-1', { limit: 1 }, superAdmin);
  const headers = new Map<string, string>();
  const controller = new TenantsController(
    {} as never,
    {
      exportTenant: async () => bundle,
    } as never,
  );
  const response = {
    setHeader: (name: string, value: string) => headers.set(name, value),
  };

  const result = await controller.exportTenant(
    'tenant-1',
    { limit: 1 },
    superAdmin,
    response as never,
  );

  assert.equal(result.schemaVersion, '1.0');
  assert.equal(headers.get('Cache-Control'), 'no-store');
  assert.equal(headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.match(
    headers.get('Content-Disposition') ?? '',
    /^attachment; filename="tenant-export-tenant-1-\d{8}T\d{4}Z\.json"$/,
  );
});
