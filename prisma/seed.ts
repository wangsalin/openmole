import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { TENANT_ROLE_TEMPLATES } from '../src/common/tenant-role-templates';

const prisma = new PrismaClient();

async function main() {
  const email = process.env.DEFAULT_SUPER_ADMIN_EMAIL ?? 'admin@example.com';
  const existingUser = await prisma.user.findUnique({ where: { email } });
  const password = process.env.DEFAULT_SUPER_ADMIN_PASSWORD ?? 'ChangeMe123!';
  if (
    !existingUser && process.env.NODE_ENV === 'production' &&
    (password === 'ChangeMe123!' || password.trim().length < 12 || Buffer.byteLength(password) > 72)
  ) {
    throw new Error('Set a non-default DEFAULT_SUPER_ADMIN_PASSWORD of at least 12 characters and at most 72 UTF-8 bytes to create a production administrator');
  }

  const app = await prisma.app.upsert({
    where: { appKey: 'default' },
    update: {},
    create: {
      name: 'Default App',
      appKey: 'default',
      appType: 'ai_saas',
      status: 'active',
      config: { locale: 'zh-CN' },
    },
  });

  const minioEndpoint = process.env.MINIO_ENDPOINT?.trim() || 'minio';
  const minioPort = process.env.MINIO_PORT?.trim() || '9000';
  await prisma.objectStorageConfiguration.upsert({
    where: { purpose: 'media' },
    update: {},
    create: {
      purpose: 'media',
      provider: 's3',
      displayName: 'Knowledge Media Storage',
      endpoint: `${minioEndpoint}:${minioPort}`,
      region: process.env.MINIO_REGION?.trim() || 'us-east-1',
      bucket: process.env.MINIO_BUCKET?.trim() || 'openmole-media',
      prefix: 'media',
      useSsl: process.env.MINIO_USE_SSL === 'true',
      pathStyle: true,
      accessKeyRef: 'MINIO_ACCESS_KEY',
      secretKeyRef: 'MINIO_SECRET_KEY',
      allowPrivateNetwork: true,
      enabled: Boolean(
        process.env.MINIO_ACCESS_KEY?.trim() &&
          process.env.MINIO_SECRET_KEY?.trim(),
      ),
    },
  });

  const existingRole = await prisma.role.findFirst({
    where: {
      appId: app.id,
      tenantId: null,
      roleKey: 'platform_super_admin',
    },
  });
  const role =
    existingRole ??
    (await prisma.role.create({
      data: {
        appId: app.id,
        roleKey: 'platform_super_admin',
        name: 'Platform Super Admin',
        dataScope: 'platform',
        isBuiltin: true,
      },
    }));

  const passwordHash = await bcrypt.hash(password, 12);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      emailVerifiedAt: existingUser?.emailVerifiedAt ?? new Date(),
    },
    create: {
      email,
      emailVerifiedAt: new Date(),
      passwordHash,
      displayName: 'Platform Admin',
      status: 'active',
    },
  });

  const existingMembership = await prisma.tenantMembership.findFirst({
    where: {
      appId: app.id,
      tenantId: null,
      userId: user.id,
      roleId: role.id,
    },
  });
  if (!existingMembership) {
    await prisma.tenantMembership.create({
      data: {
        appId: app.id,
        userId: user.id,
        roleId: role.id,
        status: 'active',
      },
    });
  }

  const existingNotificationTemplate =
    await prisma.notificationTemplate.findFirst({
      where: {
        scopeKey: 'platform',
        templateKey: 'announcement.default',
        channel: 'email',
      },
    });
  if (!existingNotificationTemplate) {
    await prisma.notificationTemplate.create({
      data: {
        scopeKey: 'platform',
        templateKey: 'announcement.default',
        name: 'Default Announcement Email',
        description:
          'Default platform-wide email template for published announcements',
        channel: 'email',
        subject: '[{{level}}] {{title}}',
        body: '{{title}}\n\n{{content}}\n\nSent by {{appName}}.',
        status: 'active',
        createdBy: user.id,
        updatedBy: user.id,
      },
    });
  }

  const permissions = [
    ['app.read', 'App Read', 'app', 'read'],
    ['app.create', 'App Create', 'app', 'create'],
    ['app.update', 'App Update', 'app', 'update'],
    ['tenant.read', 'Tenant Read', 'tenant', 'read'],
    ['tenant.create', 'Tenant Create', 'tenant', 'create'],
    ['tenant.update', 'Tenant Update', 'tenant', 'update'],
    ['tenant.export', 'Tenant Data Export', 'tenant', 'export'],
    ['tenant.member.read', 'Tenant Member Read', 'tenant', 'read'],
    ['tenant.member.create', 'Tenant Member Create', 'tenant', 'create'],
    ['tenant.member.update', 'Tenant Member Update', 'tenant', 'update'],
    ['tenant.member.disable', 'Tenant Member Disable', 'tenant', 'disable'],
    ['tenant.verification.read', 'Tenant Verification Read', 'tenant', 'read'],
    ['tenant.verification.submit', 'Tenant Verification Submit', 'tenant', 'submit'],
    ['tenant.verification.review', 'Tenant Verification Review', 'tenant', 'review'],
    ['identity.user.read', 'User Read', 'identity', 'read'],
    ['identity.user.create', 'User Create', 'identity', 'create'],
    ['identity.user.update', 'User Update', 'identity', 'update'],
    ['identity.user.delete', 'User Delete', 'identity', 'delete'],
    ['identity.user.restore', 'User Restore', 'identity', 'restore'],
    ['permission.role.read', 'Role Read', 'permission', 'read'],
    ['permission.role.create', 'Role Create', 'permission', 'create'],
    ['permission.role.update', 'Role Update', 'permission', 'update'],
    ['permission.permission.read', 'Permission Read', 'permission', 'read'],
    ['permission.permission.create', 'Permission Create', 'permission', 'create'],
    ['dashboard.read', 'Dashboard Read', 'dashboard', 'read'],
    ['system.audit.read', 'Audit Log Read', 'system', 'read'],
    ['task.read', 'Task Read', 'task', 'read'],
    ['system.setting.read', 'Setting Read', 'system', 'read'],
    ['system.setting.update', 'Setting Update', 'system', 'update'],
    ['system.dict.read', 'Dict Read', 'system', 'read'],
    ['system.dict.create', 'Dict Create', 'system', 'create'],
    ['auth.policy.read', 'Auth Policy Read', 'auth', 'read'],
    ['auth.policy.update', 'Auth Policy Update', 'auth', 'update'],
    ['auth.session.read', 'Session Read', 'auth', 'read'],
    ['auth.session.revoke', 'Session Revoke', 'auth', 'revoke'],
    ['system.backup.read', 'Backup Read', 'system', 'read'],
    ['system.backup.run', 'Backup Run', 'system', 'run'],
    ['system.backup.update', 'Backup Policy Update', 'system', 'update'],
    ['system.storage.read', 'Object Storage Read', 'system', 'read'],
    ['system.storage.update', 'Object Storage Update', 'system', 'update'],
    ['system.storage.test', 'Object Storage Test', 'system', 'test'],
    ['billing.feature.read', 'Feature Read', 'billing', 'read'],
    ['billing.feature.create', 'Feature Create', 'billing', 'create'],
    ['billing.feature.update', 'Feature Update', 'billing', 'update'],
    ['billing.plan.read', 'Plan Read', 'billing', 'read'],
    ['billing.plan.create', 'Plan Create', 'billing', 'create'],
    ['billing.plan.update', 'Plan Update', 'billing', 'update'],
    ['finance.wallet.read', 'Wallet Read', 'billing', 'read'],
    ['finance.wallet.adjust', 'Wallet Adjust', 'billing', 'adjust'],
    ['finance.recharge.read', 'Recharge Package Read', 'billing', 'read'],
    ['finance.recharge.update', 'Recharge Package Update', 'billing', 'update'],
    ['finance.pricing.read', 'Pricing Studio Read', 'billing', 'read'],
    ['finance.pricing.update', 'Pricing Studio Update', 'billing', 'update'],
    ['billing.subscription.read', 'Subscription Read', 'billing', 'read'],
    [
      'billing.subscription.create',
      'Subscription Create',
      'billing',
      'create',
    ],
    ['billing.subscription.renew', 'Subscription Renew', 'billing', 'renew'],
    ['billing.order.read', 'Order Read', 'billing', 'read'],
    ['billing.order.create', 'Order Create', 'billing', 'create'],
    ['billing.order.pay', 'Order Pay', 'billing', 'pay'],
    ['billing.order.refund', 'Order Refund', 'billing', 'refund'],
    ['billing.payment.read', 'Payment Channel Read', 'billing', 'read'],
    ['billing.payment.update', 'Payment Channel Update', 'billing', 'update'],
    ['billing.provider_cost.read', 'Provider Cost Read', 'billing', 'read'],
    ['billing.provider_cost.update', 'Provider Cost Update', 'billing', 'update'],
    ['billing.provider_cost.review', 'Provider Cost Review', 'billing', 'review'],
    ['usage.ledger.read', 'Usage Ledger Read', 'usage', 'read'],
    ['usage.ledger.create', 'Usage Ledger Create', 'usage', 'create'],
    ['usage.quota.read', 'Usage Quota Read', 'usage', 'read'],
    [
      'usage.entitlement.check',
      'Entitlement Check',
      'usage',
      'check',
    ],
    ['usage.operations.read', 'Usage Operations Read', 'usage', 'read'],
    [
      'usage.operations.cleanup',
      'Usage Operations Cleanup',
      'usage',
      'cleanup',
    ],
    ['ai.provider.read', 'AI Provider Read', 'ai', 'read'],
    ['ai.provider.create', 'AI Provider Create', 'ai', 'create'],
    ['ai.provider.update', 'AI Provider Update', 'ai', 'update'],
    ['ai.model.read', 'AI Model Read', 'ai', 'read'],
    ['ai.model.create', 'AI Model Create', 'ai', 'create'],
    ['ai.model.update', 'AI Model Update', 'ai', 'update'],
    ['ai.route.read', 'AI Route Read', 'ai', 'read'],
    ['ai.route.create', 'AI Route Create', 'ai', 'create'],
    ['ai.route.update', 'AI Route Update', 'ai', 'update'],
    ['ai.call.read', 'AI Call Read', 'ai', 'read'],
    ['ai.call.retry', 'AI Call Retry', 'ai', 'retry'],
    ['ai.call.refund', 'AI Call Point Refund', 'ai', 'refund'],
    ['ai.call.reconcile', 'AI Call Reconcile', 'ai', 'reconcile'],
    ['ai.queue.read', 'AI Queue Health Read', 'ai', 'read'],
    ['ai.prompt.read', 'Prompt Read', 'ai', 'read'],
    ['ai.prompt.update', 'Prompt Update', 'ai', 'update'],
    ['ai.prompt.test-run', 'Prompt Test Run', 'ai', 'test-run'],
    ['ai.prompt.create', 'Prompt Create', 'ai', 'create'],
    [
      'ai.prompt.version.create',
      'Prompt Version Create',
      'ai',
      'create',
    ],
    ['ai.prompt.publish', 'Prompt Publish', 'ai', 'publish'],
    ['ai.scenario.read', 'AI Scenario Read', 'ai', 'read'],
    ['ai.scenario.create', 'AI Scenario Create', 'ai', 'create'],
    ['ai.scenario.update', 'AI Scenario Update', 'ai', 'update'],
    ['ai.scenario.publish', 'AI Scenario Publish', 'ai', 'publish'],
    ['ai.scenario.test-run', 'AI Scenario Test Run', 'ai', 'test-run'],
    ['ai.workflow.read', 'Workflow Read', 'ai', 'read'],
    ['ai.workflow.create', 'Workflow Create', 'ai', 'create'],
    ['ai.workflow.update', 'Workflow Update', 'ai', 'update'],
    ['ai.workflow.publish', 'Workflow Publish', 'ai', 'publish'],
    ['ai.workflow.test-run', 'Workflow Test Run', 'ai', 'test-run'],
    ['developer.api_key.read', 'API Key Read', 'developer', 'read'],
    ['developer.api_key.create', 'API Key Create', 'developer', 'create'],
    ['developer.api_key.rotate', 'API Key Rotate', 'developer', 'rotate'],
    ['developer.api_key.disable', 'API Key Disable', 'developer', 'disable'],
    ['developer.webhook.read', 'Webhook Read', 'developer', 'read'],
    ['developer.webhook.create', 'Webhook Create', 'developer', 'create'],
    ['developer.webhook.update', 'Webhook Update', 'developer', 'update'],
    ['developer.webhook.delete', 'Webhook Archive', 'developer', 'delete'],
    ['developer.webhook.test', 'Webhook Test', 'developer', 'test'],
    [
      'developer.webhook.secret.rotate',
      'Webhook Secret Rotate',
      'developer',
      'rotate',
    ],
    [
      'developer.webhook.delivery.read',
      'Webhook Delivery Read',
      'developer',
      'read',
    ],
    [
      'developer.webhook.delivery.retry',
      'Webhook Delivery Retry',
      'developer',
      'retry',
    ],
    ['knowledge.base.read', 'Knowledge Base Read', 'knowledge', 'read'],
    ['knowledge.base.create', 'Knowledge Base Create', 'knowledge', 'create'],
    ['knowledge.file.upload', 'Knowledge File Upload', 'knowledge', 'upload'],
    ['knowledge.file.retry', 'Knowledge File Parse Retry', 'knowledge', 'retry'],
    ['knowledge.file.delete', 'Knowledge File Delete', 'knowledge', 'delete'],
    ['knowledge.config.read', 'RAG Config Read', 'knowledge', 'read'],
    ['knowledge.config.update', 'RAG Config Update', 'knowledge', 'update'],
    ['knowledge.rag.test', 'RAG Test', 'knowledge', 'test'],
    ['knowledge.file.read', 'Knowledge File Read', 'knowledge', 'read'],
    ['knowledge.chunk.read', 'Knowledge Chunk Read', 'knowledge', 'read'],
    ['knowledge.integrity.read', 'Knowledge Integrity Read', 'knowledge', 'read'],
    ['knowledge.analytics.read', 'Knowledge Analytics Read', 'knowledge', 'read'],
    ['knowledge.public.read', 'Public Knowledge Read', 'knowledge', 'read'],
    ['knowledge.public.update', 'Public Knowledge Update', 'knowledge', 'update'],
    [
      'knowledge.public.publish',
      'Public Knowledge Publish',
      'knowledge',
      'publish',
    ],
    [
      'knowledge.public.analytics.read',
      'Public Knowledge Analytics Read',
      'knowledge',
      'read',
    ],
    [
      'knowledge.index.rebuild',
      'Knowledge Index Rebuild',
      'knowledge',
      'rebuild',
    ],
    ['notification.read', 'Notification Read', 'notification', 'read'],
    ['notification.manage', 'Notification Manage', 'notification', 'manage'],
    ['notification.publish', 'Notification Publish', 'notification', 'publish'],
    ['support.ticket.read', 'Support Ticket Read', 'support', 'read'],
    ['support.ticket.create', 'Support Ticket Create', 'support', 'create'],
    ['support.ticket.assign', 'Support Ticket Assign', 'support', 'assign'],
    ['support.ticket.update', 'Support Ticket Update', 'support', 'update'],
    ['support.ticket.resolve', 'Support Ticket Resolve', 'support', 'resolve'],
    ['support.ticket.close', 'Support Ticket Close', 'support', 'close'],
    ['support.ticket.reopen', 'Support Ticket Reopen', 'support', 'reopen'],
    ['support.comment.create', 'Support Comment Create', 'support', 'create'],
    ['support.module.manage', 'Support Module Manage', 'support', 'manage'],
  ];

  for (const [permissionKey, name, module, action] of permissions) {
    const permission = await prisma.permission.upsert({
      where: { permissionKey },
      update: {},
      create: { permissionKey, name, module, action },
    });

    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: role.id,
          permissionId: permission.id,
        },
      },
      update: {},
      create: {
        roleId: role.id,
        permissionId: permission.id,
      },
    });
  }

  const platformRoleTemplates = [
    {
      roleKey: 'platform_operator',
      name: 'Platform Operator',
      permissions: [
        'dashboard.read',
        'app.read',
        'tenant.read',
        'tenant.create',
        'tenant.update',
        'tenant.export',
        'tenant.member.read',
        'tenant.member.create',
        'tenant.member.update',
        'tenant.member.disable',
        'tenant.verification.read',
        'tenant.verification.review',
        'identity.user.read',
        'identity.user.create',
        'identity.user.update',
        'identity.user.delete',
        'identity.user.restore',
        'permission.role.read',
        'system.audit.read',
        'system.setting.read',
        'auth.policy.read',
        'auth.session.read',
        'auth.session.revoke',
        'system.backup.read',
        'system.storage.read',
        'system.storage.update',
        'system.storage.test',
        'task.read',
        'billing.plan.read',
        'finance.wallet.read',
        'finance.recharge.read',
        'finance.pricing.read',
        'billing.subscription.read',
        'billing.order.read',
        'billing.provider_cost.read',
        'billing.provider_cost.update',
        'billing.provider_cost.review',
        'usage.operations.read',
        'usage.operations.cleanup',
        'ai.provider.read',
        'ai.model.read',
        'ai.route.read',
        'ai.call.read',
        'ai.call.retry',
        'ai.call.reconcile',
        'ai.prompt.read',
        'ai.prompt.update',
        'ai.prompt.test-run',
        'ai.scenario.read',
        'ai.scenario.create',
        'ai.scenario.update',
        'ai.scenario.publish',
        'ai.scenario.test-run',
        'ai.workflow.read',
        'ai.workflow.create',
        'ai.workflow.update',
        'ai.workflow.publish',
        'ai.workflow.test-run',
        'knowledge.base.read',
        'knowledge.config.read',
        'knowledge.config.update',
        'knowledge.rag.test',
        'knowledge.file.read',
        'knowledge.chunk.read',
        'knowledge.integrity.read',
        'knowledge.analytics.read',
        'knowledge.public.read',
        'knowledge.public.update',
        'knowledge.public.publish',
        'knowledge.public.analytics.read',
        'notification.read',
        'notification.manage',
        'notification.publish',
        'support.ticket.read',
        'support.ticket.create',
        'support.ticket.assign',
        'support.ticket.update',
        'support.ticket.resolve',
        'support.ticket.close',
        'support.ticket.reopen',
        'support.comment.create',
      ],
    },
    {
      roleKey: 'platform_finance',
      name: 'Platform Finance',
      permissions: [
        'dashboard.read',
        'app.read',
        'tenant.read',
        'identity.user.read',
        'system.audit.read',
        'billing.feature.read',
        'billing.feature.create',
        'billing.feature.update',
        'billing.plan.read',
        'billing.plan.create',
        'billing.plan.update',
        'finance.wallet.read',
        'finance.wallet.adjust',
        'finance.recharge.read',
        'finance.recharge.update',
        'finance.pricing.read',
        'finance.pricing.update',
        'billing.subscription.read',
        'billing.subscription.create',
        'billing.subscription.renew',
        'billing.order.read',
        'billing.order.create',
        'billing.order.pay',
        'billing.order.refund',
        'billing.payment.read',
        'billing.payment.update',
        'billing.provider_cost.read',
        'billing.provider_cost.update',
        'billing.provider_cost.review',
        'usage.ledger.read',
        'usage.quota.read',
        'usage.entitlement.check',
        'usage.operations.read',
        'ai.provider.read',
        'ai.call.read',
        'ai.call.refund',
        'ai.workflow.read',
        'notification.read',
      ],
    },
  ];

  for (const template of platformRoleTemplates) {
    const existingPlatformRole = await prisma.role.findFirst({
      where: {
        appId: app.id,
        tenantId: null,
        roleKey: template.roleKey,
      },
    });
    const platformRole = existingPlatformRole
      ? await prisma.role.update({
          where: { id: existingPlatformRole.id },
          data: {
            name: template.name,
            dataScope: 'platform',
            isBuiltin: true,
            status: 'active',
          },
        })
      : await prisma.role.create({
          data: {
            appId: app.id,
            roleKey: template.roleKey,
            name: template.name,
            dataScope: 'platform',
            isBuiltin: true,
            status: 'active',
          },
        });
    const platformPermissions = await prisma.permission.findMany({
      where: { permissionKey: { in: template.permissions } },
    });
    await prisma.rolePermission.createMany({
      data: platformPermissions.map((permission) => ({
        roleId: platformRole.id,
        permissionId: permission.id,
      })),
      skipDuplicates: true,
    });
  }

  for (const template of TENANT_ROLE_TEMPLATES) {
    const existingTemplateRole = await prisma.role.findFirst({
      where: {
        appId: app.id,
        tenantId: null,
        roleKey: template.roleKey,
      },
    });
    const templateRole = existingTemplateRole
      ? await prisma.role.update({
          where: { id: existingTemplateRole.id },
          data: {
            name: template.name,
            dataScope: template.dataScope,
            isBuiltin: true,
            status: 'active',
          },
        })
      : await prisma.role.create({
          data: {
            appId: app.id,
            roleKey: template.roleKey,
            name: template.name,
            dataScope: template.dataScope,
            isBuiltin: true,
            status: 'active',
          },
        });
    const templatePermissions = await prisma.permission.findMany({
      where: { permissionKey: { in: template.permissions } },
    });
    await prisma.rolePermission.createMany({
      data: templatePermissions.map((permission) => ({
        roleId: templateRole.id,
        permissionId: permission.id,
      })),
      skipDuplicates: true,
    });
  }

  for (const template of TENANT_ROLE_TEMPLATES) {
    const tenantRoles = await prisma.role.findMany({
      where: {
        tenantId: { not: null },
        roleKey: template.roleKey,
        isBuiltin: true,
      },
      select: { id: true },
    });
    if (!tenantRoles.length) continue;
    const permissions = await prisma.permission.findMany({
      where: {
        permissionKey: { in: template.permissions },
        status: 'active',
      },
      select: { id: true },
    });
    await prisma.rolePermission.createMany({
      data: tenantRoles.flatMap((role) =>
        permissions.map((permission) => ({
          roleId: role.id,
          permissionId: permission.id,
        })),
      ),
      skipDuplicates: true,
    });
  }

  const features = [
    ['ai_text_generate', 'AI Text Generate', 'ai', true],
    ['knowledge_base', 'Knowledge Base', 'knowledge', true],
    ['file_upload', 'File Upload', 'file', true],
    ['api_access', 'Open API Access', 'developer', true],
    ['webhook_access', 'Webhook Access', 'developer', false],
  ];

  for (const [featureKey, name, module, isMetered] of features) {
    await prisma.feature.upsert({
      where: { featureKey: String(featureKey) },
      update: {},
      create: {
        featureKey: String(featureKey),
        name: String(name),
        module: String(module),
        isMetered: Boolean(isMetered),
      },
    });
  }

  const menus = [
    {
      menuKey: 'dashboard',
      componentKey: 'overview',
      title: 'Dashboard',
      path: '/dashboard',
      icon: 'LayoutDashboard',
      sortOrder: 10,
      permissionKey: 'dashboard.read',
    },
    {
      menuKey: 'app-center',
      componentKey: 'apps',
      title: 'App Center',
      path: '/apps',
      icon: 'Boxes',
      sortOrder: 20,
      permissionKey: 'app.read',
    },
    {
      menuKey: 'tenancy',
      componentKey: 'tenants',
      title: 'Tenants',
      path: '/tenants',
      icon: 'Building2',
      sortOrder: 30,
      permissionKey: 'tenant.read',
      children: [
        {
          menuKey: 'tenancy.members',
          componentKey: 'tenants',
          title: 'Tenant Members',
          path: '/tenants/members',
          permissionKey: 'tenant.member.read',
          sortOrder: 10,
        },
        {
          menuKey: 'tenancy.recovery',
          componentKey: 'tenant-recovery',
          title: 'Tenant Recovery',
          path: '/tenants/recovery',
          permissionKey: 'tenant.update',
          sortOrder: 20,
        },
        {
          menuKey: 'tenancy.verifications',
          componentKey: 'verifications',
          title: 'Tenant Verifications',
          path: '/verifications',
          permissionKey: 'tenant.verification.read',
          sortOrder: 30,
        },
      ],
    },
    {
      menuKey: 'identity',
      componentKey: null,
      title: 'Identity',
      path: '/identity',
      icon: 'ShieldCheck',
      sortOrder: 40,
      children: [
        {
          menuKey: 'identity.users',
          componentKey: 'users',
          title: 'Users',
          path: '/identity/users',
          permissionKey: 'identity.user.read',
          sortOrder: 10,
        },
        {
          menuKey: 'identity.roles',
          componentKey: 'roles',
          title: 'Roles',
          path: '/identity/roles',
          permissionKey: 'permission.role.read',
          sortOrder: 20,
        },
        {
          menuKey: 'identity.permissions',
          componentKey: 'permissions',
          title: 'Permissions',
          path: '/identity/permissions',
          permissionKey: 'permission.permission.read',
          sortOrder: 30,
        },
      ],
    },
    {
      menuKey: 'platform.members',
      componentKey: 'platform-members',
      title: 'Platform Members',
      path: '/platform/members',
      icon: 'ShieldCheck',
      sortOrder: 45,
      permissionKey: 'app.update',
    },
    {
      menuKey: 'billing',
      componentKey: 'plans',
      title: 'Billing',
      path: '/billing',
      icon: 'CreditCard',
      sortOrder: 50,
      permissionKey: 'billing.plan.read',
      children: [
        {
          menuKey: 'billing.finance',
          componentKey: 'finance-overview',
          title: 'Finance Overview',
          path: '/finance',
          permissionKey: 'billing.order.read',
          sortOrder: 5,
        },
        {
          menuKey: 'billing.wallets',
          componentKey: 'wallets',
          title: 'Wallet Balances',
          path: '/finance/wallets',
          permissionKey: 'finance.wallet.read',
          sortOrder: 7,
        },
        {
          menuKey: 'billing.pricing',
          componentKey: 'pricing-studio',
          title: 'Pricing Studio',
          path: '/finance/pricing',
          permissionKey: 'finance.pricing.read',
          sortOrder: 8,
        },
        {
          menuKey: 'billing.orders',
          componentKey: 'orders',
          title: 'Orders',
          path: '/billing/orders',
          permissionKey: 'billing.order.read',
          sortOrder: 10,
        },
        {
          menuKey: 'billing.subscriptions',
          componentKey: 'subscriptions',
          title: 'Subscriptions',
          path: '/billing/subscriptions',
          permissionKey: 'billing.subscription.read',
          sortOrder: 20,
        },
        {
          menuKey: 'billing.payments',
          componentKey: 'payment-channels',
          title: 'Payment Channels',
          path: '/finance/payments',
          permissionKey: 'billing.payment.read',
          sortOrder: 30,
        },
        {
          menuKey: 'billing.providerCosts',
          componentKey: 'provider-costs',
          title: 'Provider Costs',
          path: '/finance/provider-costs',
          permissionKey: 'billing.provider_cost.read',
          sortOrder: 40,
        },
      ],
    },
    {
      menuKey: 'ai-center',
      componentKey: 'ai-center',
      title: 'AI Center',
      path: '/ai',
      icon: 'Bot',
      sortOrder: 60,
      permissionKey: null,
      children: [
        {
          menuKey: 'ai.prompts',
          componentKey: 'prompts',
          title: 'Prompts',
          path: '/ai/prompts',
          permissionKey: 'ai.prompt.read',
          sortOrder: 10,
        },
        {
          menuKey: 'ai.monitor',
          componentKey: 'ai-monitor',
          title: 'AI Monitor',
          path: '/ai/monitor',
          permissionKey: 'ai.call.read',
          sortOrder: 20,
        },
        {
          menuKey: 'ai.workflows',
          componentKey: 'workflow-studio',
          title: 'Workflow Studio',
          path: '/ai/workflows',
          permissionKey: 'ai.workflow.read',
          sortOrder: 25,
        },
        {
          menuKey: 'ai.scenarios',
          componentKey: 'scenarios',
          title: 'AI Scenarios',
          path: '/ai/scenarios',
          permissionKey: 'ai.scenario.read',
          sortOrder: 28,
        },
        {
          menuKey: 'knowledge.rag',
          componentKey: 'rag-config',
          title: 'RAG Tuning',
          path: '/ai/rag',
          permissionKey: 'knowledge.config.read',
          sortOrder: 30,
        },
        {
          menuKey: 'knowledge.usage',
          componentKey: 'knowledge-usage',
          title: 'Knowledge Usage',
          path: '/ai/knowledge-usage',
          permissionKey: 'knowledge.analytics.read',
          sortOrder: 40,
        },
      ],
    },
    {
      menuKey: 'developer',
      componentKey: 'developer',
      title: 'Developer',
      path: '/developer',
      icon: 'Code2',
      sortOrder: 80,
      permissionKey: 'developer.api_key.read',
    },
    {
      menuKey: 'knowledge',
      componentKey: 'knowledge-bases',
      title: 'Knowledge',
      path: '/knowledge',
      icon: 'Library',
      sortOrder: 70,
      permissionKey: 'knowledge.base.read',
      children: [
        {
          menuKey: 'knowledge.files',
          componentKey: 'knowledge-files',
          title: 'Knowledge Files',
          path: '/knowledge/files',
          permissionKey: 'knowledge.file.read',
          sortOrder: 10,
        },
        {
          menuKey: 'knowledge.public',
          componentKey: 'public-knowledge',
          title: 'Public Knowledge',
          path: '/knowledge/public',
          permissionKey: 'knowledge.public.read',
          sortOrder: 20,
        },
      ],
    },
    {
      menuKey: 'support',
      componentKey: 'support',
      title: 'Support',
      path: '/support',
      icon: 'LifeBuoy',
      sortOrder: 75,
      permissionKey: 'support.ticket.read',
    },
    {
      menuKey: 'notification.center',
      componentKey: 'notifications',
      title: 'Notifications',
      path: '/notifications',
      icon: 'Bell',
      sortOrder: 77,
      permissionKey: 'notification.read',
    },
    {
      menuKey: 'notification.manage',
      componentKey: 'notifications-manage',
      title: 'Announcement Management',
      path: '/notifications/manage',
      icon: 'Megaphone',
      sortOrder: 78,
      permissionKey: 'notification.manage',
    },
    {
      menuKey: 'system',
      componentKey: null,
      title: 'System',
      path: '/system',
      icon: 'Settings',
      sortOrder: 90,
      children: [
        {
          menuKey: 'system.settings',
          componentKey: 'site-settings',
          title: 'Settings',
          path: '/system/settings',
          permissionKey: 'system.setting.read',
          sortOrder: 10,
        },
        {
          menuKey: 'system.dict',
          componentKey: 'dictionary',
          title: 'Dictionaries',
          path: '/system/dict',
          permissionKey: 'system.dict.read',
          sortOrder: 20,
        },
        {
          menuKey: 'system.auth',
          componentKey: 'auth-policy',
          title: 'Authentication',
          path: '/system/auth-config',
          permissionKey: 'auth.policy.read',
          sortOrder: 25,
        },
        {
          menuKey: 'system.sessions',
          componentKey: 'sessions',
          title: 'Sessions',
          path: '/system/sessions',
          permissionKey: 'auth.session.read',
          sortOrder: 28,
        },
        {
          menuKey: 'system.backups',
          componentKey: 'backups',
          title: 'Backups',
          path: '/system/backups',
          permissionKey: 'system.backup.read',
          sortOrder: 29,
        },
        {
          menuKey: 'system.storage',
          componentKey: 'storage',
          title: 'Object Storage',
          path: '/system/storage',
          permissionKey: 'system.storage.read',
          sortOrder: 30,
        },
        {
          menuKey: 'system.audit',
          componentKey: 'audit',
          title: 'Audit Logs',
          path: '/system/audit-logs',
          permissionKey: 'system.audit.read',
          sortOrder: 31,
        },
        {
          menuKey: 'system.tasks',
          componentKey: 'tasks',
          title: 'Tasks',
          path: '/system/tasks',
          permissionKey: 'task.read',
          sortOrder: 40,
        },
      ],
    },
  ];

  const seededMenuIds: string[] = [];
  for (const menu of menus) {
    const parent = await prisma.menu.upsert({
      where: { menuKey: menu.menuKey },
      update: {
        title: menu.title,
        path: menu.path,
        icon: menu.icon,
        componentKey: menu.componentKey,
        sortOrder: menu.sortOrder,
        permissionKey: menu.permissionKey,
        status: 'active',
      },
      create: {
        menuKey: menu.menuKey,
        title: menu.title,
        path: menu.path,
        icon: menu.icon,
        componentKey: menu.componentKey,
        sortOrder: menu.sortOrder,
        permissionKey: menu.permissionKey,
        status: 'active',
      },
    });
    seededMenuIds.push(parent.id);

    for (const child of menu.children ?? []) {
      const childMenu = await prisma.menu.upsert({
        where: { menuKey: child.menuKey },
        update: {
          parentId: parent.id,
          title: child.title,
          path: child.path,
          componentKey: child.componentKey,
          sortOrder: child.sortOrder,
          permissionKey: child.permissionKey,
          status: 'active',
        },
        create: {
          parentId: parent.id,
          menuKey: child.menuKey,
          title: child.title,
          path: child.path,
          componentKey: child.componentKey,
          sortOrder: child.sortOrder,
          permissionKey: child.permissionKey,
          status: 'active',
        },
      });
      seededMenuIds.push(childMenu.id);
    }
  }

  for (const menuId of seededMenuIds) {
    await prisma.roleMenu.upsert({
      where: {
        roleId_menuId: {
          roleId: role.id,
          menuId,
        },
      },
      update: {},
      create: {
        roleId: role.id,
        menuId,
      },
    });
  }

  const permissionMenus = await prisma.menu.findMany({
    where: { permissionKey: { not: null } },
  });
  for (const menu of permissionMenus) {
    if (!menu.permissionKey) continue;
    const permission = await prisma.permission.findUnique({
      where: { permissionKey: menu.permissionKey },
    });
    if (permission?.status !== 'active') continue;
    const grants = await prisma.rolePermission.findMany({
      where: { permissionId: permission.id },
      select: { roleId: true },
    });
    if (grants.length) {
      await prisma.roleMenu.createMany({
        data: grants.map(({ roleId }) => ({ roleId, menuId: menu.id })),
        skipDuplicates: true,
      });
    }
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
