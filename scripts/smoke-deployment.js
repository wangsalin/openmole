const assert = require('node:assert/strict');

const apiOrigin =
  process.env.SMOKE_API_URL ??
  `http://127.0.0.1:${process.env.API_PORT ?? 3000}`;
const adminOrigin =
  process.env.SMOKE_ADMIN_URL ??
  `http://127.0.0.1:${process.env.ADMIN_PORT ?? 18080}`;

async function request(origin, path, options) {
  const response = await fetch(new URL(path, origin), {
    ...options,
    signal: AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok, `${path} returned HTTP ${response.status}`);
  return response;
}

function assertNoSensitiveKeys(value, label, extraForbidden = []) {
  const forbidden = new Set([
    'passwordhash',
    'clientsecret',
    'clientsecretciphertext',
    'refreshtoken',
    'accesstoken',
    'secretref',
    'rawpayload',
    'objectkey',
    ...extraForbidden,
  ]);
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      assert.equal(
        forbidden.has(key.toLowerCase()),
        false,
        `${label} must not expose ${key}`,
      );
      visit(child);
    }
  };
  visit(value);
}

async function assertHealth(origin) {
  const response = await request(origin, '/health');
  const health = await response.json();
  assert.equal(health.status, 'ok', 'API should report healthy');
  for (const dependency of ['postgres', 'redis', 'minio']) {
    assert.equal(
      health.checks?.[dependency]?.status,
      'ok',
      `${dependency} should be healthy`,
    );
  }
}

async function assertAdminAssets() {
  const response = await request(adminOrigin, '/');
  const html = await response.text();
  assert.match(
    html,
    /<div id="root">/,
    'Admin should serve the React entry page',
  );
  const entryPath = html.match(
    /<script\b[^>]*\bsrc="(\/assets\/[^"<>]+\.js)"/,
  )?.[1];
  assert.ok(
    entryPath,
    'Admin entry page should reference a built JavaScript asset',
  );
  const entry = await request(adminOrigin, entryPath);
  assert.match(
    entry.headers.get('content-type') ?? '',
    /javascript|ecmascript/i,
  );
  await entry.arrayBuffer();
}

async function assertAdminSession(email, password) {
  const login = await request(adminOrigin, '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let session = await login.json();
  assert.ok(
    typeof session.accessToken === 'string' && session.accessToken.length > 0,
    'Login should return an access token',
  );
  assert.ok(
    typeof session.refreshToken === 'string' && session.refreshToken.length >= 32,
    'Login should return a refresh token',
  );
  const originalRefreshToken = session.refreshToken;
  const refreshedResponse = await request(adminOrigin, '/auth/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  session = await refreshedResponse.json();
  assert.ok(
    typeof session.accessToken === 'string' && session.accessToken.length > 0,
    'Refresh should return an access token',
  );
  assert.ok(
    typeof session.refreshToken === 'string' &&
      session.refreshToken !== originalRefreshToken,
    'Refresh should rotate the refresh token',
  );
  assert.ok(
    session.user?.email === email,
    'Login should return the seeded administrator',
  );

  const contexts = await (
    await request(adminOrigin, '/auth/contexts', {
      headers: { authorization: `Bearer ${session.accessToken}` },
    })
  ).json();
  assert.ok(
    Array.isArray(contexts) && contexts.length > 0,
    'Administrator should have a workspace',
  );
  const selectedContext =
    contexts.find((context) => context.membership?.tenantId) ?? contexts[0];
  const contextHeaders = {
    authorization: `Bearer ${session.accessToken}`,
    'x-app-id': selectedContext.membership.appId,
    ...(selectedContext.membership.tenantId
      ? { 'x-tenant-id': selectedContext.membership.tenantId }
      : {}),
  };
  const options = { headers: contextHeaders };
  const moduleContext = await (
    await request(adminOrigin, '/admin/v1/modules/context', options)
  ).json();
  assert.ok(
    ['full', 'core'].includes(moduleContext.profile),
    'Module context should expose the active deployment profile',
  );
  assert.equal(
    moduleContext.appId,
    selectedContext.membership.appId,
    'Module context should match the selected App',
  );
  const menus = await (
    await request(adminOrigin, '/auth/menus', options)
  ).json();
  assert.ok(
    Array.isArray(menus) && menus.some((menu) => menu.menuKey === 'dashboard'),
    'Administrator should see the dashboard menu',
  );
  const permissions = await (
    await request(adminOrigin, '/auth/permissions', options)
  ).json();
  assert.equal(
    permissions.isSuperAdmin,
    true,
    'Super administrator should receive unrestricted operation permissions',
  );
  assert.ok(
    Array.isArray(permissions.permissions),
    'Operation permission responses should contain a permission list',
  );
  const menuKeys = new Set();
  function collectKeys(items) {
    for (const menu of items) {
      menuKeys.add(menu.menuKey);
      collectKeys(menu.children ?? []);
    }
  }
  collectKeys(menus);
  for (const key of [
    'billing.finance',
    'billing.orders',
    'billing.subscriptions',
    'billing.payments',
    'billing.wallets',
    'billing.pricing',
    'system.auth',
    'system.sessions',
    'system.backups',
    'system.storage',
    'system.tasks',
    'system.audit',
    'notification.center',
    'notification.manage',
    'platform.members',
    'tenancy.recovery',
    'tenancy.verifications',
    'billing.providerCosts',
  ]) {
    assert.ok(menuKeys.has(key), `Administrator should see ${key}`);
  }
  const expectsAi = moduleContext.profile === 'full';
  for (const key of [
    'ai-center',
    'ai.prompts',
    'ai.monitor',
    'ai.workflows',
    'ai.scenarios',
    'knowledge',
    'knowledge.rag',
    'knowledge.usage',
    'knowledge.files',
    'knowledge.public',
  ]) {
    assert.equal(
      menuKeys.has(key),
      expectsAi,
      `${key} should match the deployment profile`,
    );
  }
  for (const path of ['/admin/v1/ai/providers', '/admin/v1/knowledge-bases']) {
    const response = await fetch(new URL(path, adminOrigin), {
      ...options,
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(
      response.status,
      expectsAi ? 200 : 404,
      `${path} should match the deployment profile`,
    );
  }
  for (const path of [
    '/admin/v1/tasks',
    '/admin/v1/audit-logs',
  ]) {
    const records = await (
      await request(adminOrigin, `${path}?page=1&pageSize=5`, options)
    ).json();
    assert.ok(
      Array.isArray(records.items),
      `${path} should return paginated items`,
    );
    assert.ok(Number.isSafeInteger(records.total), `${path} should return total`);
    assert.equal(typeof records.hasMore, 'boolean');
  }
  const auditExport = await request(
    adminOrigin,
    '/admin/v1/audit-logs/export?limit=5',
    options,
  );
  assert.match(
    auditExport.headers.get('content-type') ?? '',
    /text\/csv/i,
    'Audit export should return CSV',
  );
  assert.match(
    auditExport.headers.get('content-disposition') ?? '',
    /attachment/i,
    'Audit export should be downloadable',
  );
  assert.match(
    auditExport.headers.get('x-export-row-count') ?? '',
    /^\d+$/,
    'Audit export should report its row count',
  );
  await auditExport.arrayBuffer();
  for (const path of [
    '/admin/v1/orders?paginated=true&page=1&pageSize=5',
    '/admin/v1/subscriptions?paginated=true&page=1&pageSize=5',
  ]) {
    const page = await (
      await request(adminOrigin, path, options)
    ).json();
    assert.ok(Array.isArray(page.items), `${path} should return items`);
    assert.ok(Number.isSafeInteger(page.total), `${path} should return total`);
    assert.equal(typeof page.hasMore, 'boolean');
  }
  for (const path of [
    '/admin/v1/apps',
    '/admin/v1/tenants',
    '/admin/v1/users?page=1&pageSize=5',
    '/admin/v1/permission/roles',
    '/admin/v1/permission/permissions',
    '/admin/v1/developer/api-keys',
    '/admin/v1/developer/webhooks',
    '/admin/v1/usage/ledger?page=1&pageSize=5',
    '/admin/v1/usage/quotas?page=1&pageSize=5',
    '/admin/v1/usage/operations/health',
    '/admin/v1/system/settings',
    '/admin/v1/system/dict-items',
    '/admin/v1/platform/members?page=1&pageSize=5',
    '/admin/v1/platform/member-roles',
    '/admin/v1/wallets?page=1&pageSize=5',
    '/admin/v1/recharge-packages?page=1&pageSize=5',
    '/admin/v1/pricing/features?page=1&pageSize=5',
  ]) {
    const response = await request(adminOrigin, path, options);
    await response.json();
  }
  const tenants = await (
    await request(adminOrigin, '/admin/v1/tenants', options)
  ).json();
  assert.ok(Array.isArray(tenants), 'Tenants should return a list');
  const exportTarget =
    tenants.find(
      (tenant) => tenant.appId === selectedContext.membership.appId,
    ) ?? tenants[0];
  if (exportTarget?.id) {
    const exportResponse = await request(
      adminOrigin,
      `/admin/v1/tenants/${exportTarget.id}/export?limit=5`,
      options,
    );
    assert.match(
      exportResponse.headers.get('content-type') ?? '',
      /application\/json/i,
      'Tenant export should return JSON',
    );
    assert.match(
      exportResponse.headers.get('content-disposition') ?? '',
      /attachment/i,
      'Tenant export should be downloadable',
    );
    assert.match(
      exportResponse.headers.get('cache-control') ?? '',
      /no-store/i,
      'Tenant export should not be cached',
    );
    assert.equal(
      exportResponse.headers.get('x-export-schema-version'),
      '1.0',
      'Tenant export should advertise its schema version',
    );
    const bundle = await exportResponse.json();
    assert.equal(bundle.schemaVersion, '1.0');
    assert.equal(bundle.scope?.tenantId, exportTarget.id);
    for (const section of [
      'members',
      'subscriptions',
      'orders',
      'usage',
      'quotaBuckets',
      'wallet',
      'supportTickets',
      'announcements',
      'audits',
    ]) {
      assert.ok(
        bundle.sections?.[section] &&
          Array.isArray(bundle.sections[section].items),
        `Tenant export should include ${section}`,
      );
    }
    assertNoSensitiveKeys(bundle, 'Tenant export', ['authversion']);
  }
  const usageMaintenance = await (
    await request(
      adminOrigin,
      '/admin/v1/usage/operations/health',
      options,
    )
  ).json();
  assert.equal(
    typeof usageMaintenance.scheduler?.enabled,
    'boolean',
    'Usage maintenance should expose its scheduler state',
  );
  assert.ok(
    usageMaintenance.operations?.byStatus,
    'Usage maintenance should expose operation status counts',
  );
  assert.ok(
    usageMaintenance.walletReservations?.byStatus,
    'Usage maintenance should expose reservation status counts',
  );
  const recoveryUsers = await (
    await request(
      adminOrigin,
      '/admin/v1/users?deleted=deleted&page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(recoveryUsers.items),
    'User recovery should return a paginated page',
  );
  assert.equal(
    typeof recoveryUsers.counts?.deleted,
    'number',
    'User recovery should return deleted counts',
  );
  const paymentChannels = await (
    await request(
      adminOrigin,
      '/admin/v1/payment-channels?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(paymentChannels.items),
    'Payment channels should return a paginated page',
  );
  const backupPolicy = await (
    await request(adminOrigin, '/admin/v1/system/backups/policy', options)
  ).json();
  assert.equal(
    typeof backupPolicy.enabled,
    'boolean',
    'Backup policy should expose its enabled state',
  );
  assert.ok(
    ['local', 'object-storage'].includes(backupPolicy.targetMode),
    'Backup policy should expose its local or remote target mode',
  );
  const backupRuns = await (
    await request(
      adminOrigin,
      '/admin/v1/system/backups?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(backupRuns.items),
    'Backup runs should return a paginated page',
  );
  const backupDrills = await (
    await request(
      adminOrigin,
      '/admin/v1/system/backups/drills?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(backupDrills.items),
    'Backup restore drills should return a paginated page',
  );
  const siteSettings = await (
    await request(adminOrigin, '/admin/v1/system/site-settings', options)
  ).json();
  assert.equal(
    typeof siteSettings.brandName,
    'string',
    'Site settings should expose the current brand name',
  );
  const publicSiteSettings = await (
    await request(adminOrigin, '/public/v1/site-settings')
  ).json();
  assert.equal(
    typeof publicSiteSettings.registrationEnabled,
    'boolean',
    'Public site settings should expose the registration policy',
  );
  const storageConfigs = await (
    await request(adminOrigin, '/admin/v1/system/storage', options)
  ).json();
  assert.ok(
    Array.isArray(storageConfigs.items),
    'Object storage should return configuration records',
  );
  const notifications = await (
    await request(
      adminOrigin,
      '/admin/v1/notifications?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(notifications.items),
    'Notifications should return a paginated inbox',
  );
  const announcements = await (
    await request(
      adminOrigin,
      '/admin/v1/announcements?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(announcements.items),
    'Announcements should return a paginated management list',
  );
  const verifications = await (
    await request(
      adminOrigin,
      '/admin/v1/verifications?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(verifications.items),
    'Tenant verifications should return a paginated page',
  );
  if (expectsAi) {
    const prompts = await (
      await request(
        adminOrigin,
        '/admin/v1/prompts?paginated=true&page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(
      Array.isArray(prompts.items),
      'AI prompts should return a paginated page',
    );
    const aiMonitor = await (
      await request(adminOrigin, '/admin/v1/ai/monitor/summary?days=7', options)
    ).json();
    assert.ok(
      Number.isSafeInteger(aiMonitor.metrics?.total),
      'AI monitor should return totals',
    );
    assert.ok(
      aiMonitor.p95DurationMs === null ||
        Number.isFinite(aiMonitor.p95DurationMs),
      'AI monitor should return a P95 latency',
    );
    assert.ok(
      Number.isSafeInteger(aiMonitor.reconciliation?.statusMismatchCount),
      'AI monitor should return reconciliation totals',
    );
    const workflows = await (
      await request(
        adminOrigin,
        '/admin/v1/ai/workflows?page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(
      Array.isArray(workflows.items),
      'Workflow Studio should return a paginated list',
    );
    const workflowTemplates = await (
      await request(
        adminOrigin,
        '/admin/v1/ai/workflows/templates',
        options,
      )
    ).json();
    assert.ok(
      Array.isArray(workflowTemplates) && workflowTemplates.length >= 3,
      'Workflow Studio should expose its built-in templates',
    );
    for (const templateKey of [
      'prompt-sequence',
      'rag-qa',
      'classification-branch',
    ]) {
      assert.ok(
        workflowTemplates.some((template) => template.key === templateKey),
        `Workflow templates should include ${templateKey}`,
      );
    }
    const scenarios = await (
      await request(
        adminOrigin,
        '/admin/v1/ai/scenarios?page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(
      Array.isArray(scenarios.items),
      'AI scenarios should return a paginated list',
    );
    const ragConfig = await (
      await request(adminOrigin, '/admin/v1/ai/rag/config', options)
    ).json();
    assert.equal(typeof ragConfig.effective, 'object');
    const knowledgeBases = await (
      await request(
        adminOrigin,
        '/admin/v1/knowledge-bases?page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(
      Array.isArray(knowledgeBases.items),
      'Knowledge bases should return a paginated page',
    );
    if (knowledgeBases.items[0]?.id) {
      const indexVersions = await (
        await request(
          adminOrigin,
          `/admin/v1/knowledge-bases/${knowledgeBases.items[0].id}/index-versions?page=1&pageSize=5`,
          options,
        )
      ).json();
      assert.ok(
        Array.isArray(indexVersions.items),
        'Knowledge index versions should return a paginated ledger',
      );
      assert.equal(
        typeof indexVersions.hasMore,
        'boolean',
        'Knowledge index versions should expose hasMore',
      );
      assert.ok(
        Object.hasOwn(indexVersions, 'latest') &&
          Object.hasOwn(indexVersions, 'lastSucceeded'),
        'Knowledge index versions should expose latest pointers',
      );
    }
    const ragDebug = await (
      await request(adminOrigin, '/admin/v1/ai/rag/debug-query', {
        method: 'POST',
        headers: {
          ...contextHeaders,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ query: 'deployment smoke citation contract' }),
      })
    ).json();
    assert.ok(
      Array.isArray(ragDebug.citations),
      'RAG debug queries should return stable citations',
    );
    assert.ok(
      Array.isArray(ragDebug.sources),
      'RAG debug queries should retain compatibility sources',
    );
    await request(adminOrigin, '/admin/v1/ai/knowledge-usage', options);
    const knowledgeFiles = await (
      await request(
        adminOrigin,
        '/admin/v1/knowledge-files?page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(Array.isArray(knowledgeFiles.items));
    const knowledgeChunks = await (
      await request(
        adminOrigin,
        '/admin/v1/knowledge-chunks?page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(Array.isArray(knowledgeChunks.items));
    const publicBases = await (
      await request(adminOrigin, '/admin/v1/knowledge/public-bases', options)
    ).json();
    assert.ok(
      Array.isArray(publicBases),
      'Public knowledge bases should return a list',
    );
    if (publicBases[0]?.id) {
      const publicDocuments = await (
        await request(
          adminOrigin,
          `/admin/v1/knowledge/public-bases/${publicBases[0].id}/documents?page=1&pageSize=5`,
          options,
        )
      ).json();
      assert.ok(
        Array.isArray(publicDocuments.items),
        'Public knowledge documents should return a paginated page',
      );
      assert.equal(
        typeof publicDocuments.hasMore,
        'boolean',
        'Public knowledge documents should expose hasMore',
      );
      const publicUsage = await (
        await request(
          adminOrigin,
          `/admin/v1/knowledge/public-bases/${publicBases[0].id}/documents/usage`,
          options,
        )
      ).json();
      assert.ok(
        Number.isSafeInteger(publicUsage.totalQueries),
        'Public knowledge usage should return query totals',
      );
      assert.ok(
        Array.isArray(publicUsage.topDocuments) &&
          Array.isArray(publicUsage.recentHits),
        'Public knowledge usage should return document analytics',
      );
    }
    const integrity = await (
      await request(
        adminOrigin,
        '/admin/v1/knowledge/integrity?limit=50',
        options,
      )
    ).json();
    assert.equal(integrity.limit, 50);
    assert.equal(typeof integrity.scanned, 'number');
    assert.equal(typeof integrity.truncated, 'boolean');
    assert.ok(Array.isArray(integrity.items));
    const aiCalls = await (
      await request(
        adminOrigin,
        '/admin/v1/ai/calls?paginated=true&page=1&pageSize=5',
        options,
      )
    ).json();
    assert.ok(Array.isArray(aiCalls.items));
  }
  const finance = await (
    await request(adminOrigin, '/admin/v1/billing/summary', options)
  ).json();
  assert.ok(
    Array.isArray(finance.cash?.byCurrency),
    'Finance should return cash totals',
  );
  assert.ok(
    Array.isArray(finance.dailyTrend),
    'Finance should return a daily trend',
  );
  assert.ok(
    typeof finance.usage?.costAmount === 'number',
    'Finance should return usage cost totals',
  );
  const providerCosts = await (
    await request(
      adminOrigin,
      '/admin/v1/finance/provider-costs/summary',
      options,
    )
  ).json();
  assert.ok(
    Number.isFinite(providerCosts.metrics?.totalCost),
    'FinOps should return provider cost totals',
  );
  assert.equal(
    providerCosts.currencyMode,
    'unspecified',
    'FinOps should not relabel unlabeled historical costs as a fixed currency',
  );
  assert.equal(
    providerCosts.currency,
    'UNSPECIFIED',
    'FinOps should expose the explicit unspecified currency sentinel',
  );
  assert.ok(
    Array.isArray(providerCosts.byWorkflow) &&
      Array.isArray(providerCosts.byRoutePrompt),
    'FinOps should return workflow and route/prompt attribution rows',
  );
  assert.equal(
    providerCosts.workflowAttribution?.exactScenarioAttribution,
    false,
    'FinOps should not claim exact scenario attribution without persisted IDs',
  );
  const orderExport = await request(
    adminOrigin,
    '/admin/v1/orders/export?limit=5',
    options,
  );
  assert.match(
    orderExport.headers.get('content-type') ?? '',
    /text\/csv/i,
    'Order export should return CSV',
  );
  assert.match(
    orderExport.headers.get('content-disposition') ?? '',
    /attachment/i,
    'Order export should be downloadable',
  );
  await orderExport.arrayBuffer();
  const summary = await (
    await request(adminOrigin, '/admin/v1/dashboard/summary', options)
  ).json();
  assert.ok(
    Number.isSafeInteger(summary.tenants),
    'Dashboard should return the tenant count',
  );
  assert.ok(
    Number.isSafeInteger(summary.todayRevenueCents),
    'Dashboard should return today revenue in cents',
  );
  assert.ok(
    Number.isFinite(summary.todayAiCostAmount),
    'Dashboard should return today AI cost',
  );
  assert.ok(
    summary.workflowSuccessRate24h === null ||
      Number.isFinite(summary.workflowSuccessRate24h),
    'Dashboard should return the workflow success rate',
  );
  assert.equal(
    Array.isArray(summary.trends7d) && summary.trends7d.length,
    7,
    'Dashboard should return seven daily trend points',
  );
  assert.equal(
    Array.isArray(summary.trends30d) && summary.trends30d.length,
    30,
    'Dashboard should return thirty daily trend points',
  );
  for (const key of [
    'lowBalanceTenants',
    'expiringTenants7d',
    'disabledWorkflows',
    'workflowFailures24h',
    'highFailureProviders',
    'pendingVerifications',
    'openSupportTickets',
  ]) {
    assert.ok(
      Number.isSafeInteger(summary.todos?.[key]),
      `Dashboard todos should return ${key}`,
    );
  }
  const authPolicy = await (
    await request(adminOrigin, '/admin/v1/system/auth-policy', options)
  ).json();
  assert.equal(typeof authPolicy.emailPasswordEnabled, 'boolean');
  assert.equal(typeof authPolicy.passwordMinLength, 'number');
  assert.ok(Array.isArray(authPolicy.oauthProviders));
  assertNoSensitiveKeys(authPolicy, 'Auth policy');
  const sessions = await (
    await request(
      adminOrigin,
      '/admin/v1/system/sessions?page=1&pageSize=5',
      options,
    )
  ).json();
  assert.ok(
    Array.isArray(sessions.items),
    'Sessions should return a paginated page',
  );
  assert.ok(
    typeof sessions.currentSessionId === 'string',
    'Session list should identify the current session',
  );
  assert.ok(
    Number.isSafeInteger(sessions.counts?.stale),
    'Session counts should expose stale sessions separately',
  );
  assertNoSensitiveKeys(sessions, 'Session list');
  const loginConfig = await (await request(adminOrigin, '/auth/config')).json();
  assert.equal(typeof loginConfig.emailPasswordEnabled, 'boolean');
  assertNoSensitiveKeys(loginConfig, 'Public login configuration');
  const logout = await request(adminOrigin, '/auth/refresh/logout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  await logout.arrayBuffer();
  const reusedRefresh = await fetch(new URL('/auth/refresh', adminOrigin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: originalRefreshToken }),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(
    reusedRefresh.status,
    401,
    'A refresh token invalidated by logout must not be reusable',
  );
}

async function main() {
  const {
    DEFAULT_SUPER_ADMIN_EMAIL: email,
    DEFAULT_SUPER_ADMIN_PASSWORD: password,
  } = process.env;
  assert.ok(
    email && password,
    'Set DEFAULT_SUPER_ADMIN_EMAIL and DEFAULT_SUPER_ADMIN_PASSWORD for the seeded administrator',
  );
  await assertHealth(apiOrigin);
  await assertHealth(adminOrigin);
  await assertAdminAssets();
  await assertAdminSession(email, password);
  console.log('Deployment smoke test passed');
}

main().catch((error) => {
  console.error(`Deployment smoke test failed: ${error.message}`);
  process.exitCode = 1;
});
