import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMockSession,
  isMockModeEnabled,
  isMockToken,
  resolveMockRequest,
} from './mockApi';

function bodyOf(response: ReturnType<typeof resolveMockRequest>) {
  return response.body as Record<string, unknown>;
}

test('mock mode is development-only and requires an explicit true flag', () => {
  assert.equal(isMockModeEnabled(true, false, 'true'), true);
  assert.equal(isMockModeEnabled(true, false, 'TRUE'), true);
  assert.equal(isMockModeEnabled(true, false, 'false'), false);
  assert.equal(isMockModeEnabled(true, false, undefined), false);
  assert.equal(isMockModeEnabled(false, true, 'true'), false);
  assert.equal(isMockModeEnabled(true, true, 'true'), false);
});

test('mock tokens are visibly isolated from real API tokens', () => {
  const session = createMockSession('platform_operator');
  assert.equal(isMockToken(session.accessToken), true);
  assert.match(session.refreshToken, /^mock-refresh:/);
  assert.equal(isMockToken('eyJhbGciOiJIUzI1NiJ9.real'), false);
  assert.equal(session.user.email, 'operator@openmole.demo');
  assert.equal(session.roles[0]?.roleKey, 'platform_operator');
});

test('mock refresh exchanges a refresh token without an access token', () => {
  const initial = createMockSession('platform_operator', {
    appId: 'app-nova',
    tenantId: 'tenant-nova',
  });
  const response = resolveMockRequest('/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refreshToken: initial.refreshToken }),
    token: '',
  });
  assert.equal(response.status, 200);
  const refreshed = bodyOf(response);
  assert.equal(isMockToken(String(refreshed.accessToken)), true);
  assert.match(String(refreshed.refreshToken), /^mock-refresh:/);
  assert.deepEqual(refreshed.activeContext, {
    appId: 'app-nova',
    tenantId: 'tenant-nova',
  });
});

test('login selects deterministic demo roles from the email', () => {
  const finance = resolveMockRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'finance@openmole.demo',
      password: 'demo-password',
    }),
  });
  const operator = resolveMockRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'operator@openmole.demo',
      password: 'demo-password',
    }),
  });
  const superAdmin = resolveMockRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'super@openmole.demo',
      password: 'demo-password',
    }),
  });

  assert.equal(finance.status, 201);
  assert.equal(
    (bodyOf(finance).roles as Array<Record<string, unknown>>)[0]?.roleKey,
    'platform_finance',
  );
  assert.equal(
    (bodyOf(operator).roles as Array<Record<string, unknown>>)[0]?.roleKey,
    'platform_operator',
  );
  assert.equal(
    (bodyOf(superAdmin).roles as Array<Record<string, unknown>>)[0]?.roleKey,
    'platform_super_admin',
  );
});

test('self-registration mock returns a generic verification response', () => {
  const response = resolveMockRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: 'new-user@example.com',
      password: 'demo-password',
      workspaceName: 'Demo Workspace',
    }),
  });
  assert.equal(response.status, 202);
  assert.deepEqual(response.body, {
    ok: true,
    verificationRequired: true,
  });
});

test('dynamic menus follow the selected platform role', () => {
  const financeSession = createMockSession('platform_finance');
  const financeMenus = resolveMockRequest('/auth/menus', {
    token: financeSession.accessToken,
  });
  const financeKeys = (financeMenus.body as Array<Record<string, unknown>>).map(
    (item) => item.menuKey,
  );

  assert.ok(financeKeys.includes('billing.wallets'));
  assert.ok(financeKeys.includes('billing.orders'));
  assert.equal(financeKeys.includes('platform.members'), false);
  assert.equal(financeKeys.includes('system.storage'), false);

  const superSession = createMockSession('platform_super_admin');
  const superMenus = resolveMockRequest('/auth/menus', {
    token: superSession.accessToken,
  });
  const superKeys = (superMenus.body as Array<Record<string, unknown>>).map(
    (item) => item.menuKey,
  );
  assert.ok(superKeys.includes('platform.members'));
  assert.ok(superKeys.includes('system.storage'));
  assert.ok(superKeys.includes('system.backups'));
  const walletMenu = (
    financeMenus.body as Array<Record<string, unknown>>
  ).find((item) => item.menuKey === 'billing.wallets');
  assert.equal(walletMenu?.componentKey, 'wallets');
  assert.equal(walletMenu?.moduleId, 'billing');
});

test('permission endpoint exposes role-scoped operation grants', () => {
  const financeSession = createMockSession('platform_finance');
  const finance = bodyOf(
    resolveMockRequest('/auth/permissions', {
      token: financeSession.accessToken,
    }),
  );
  assert.equal(finance.isSuperAdmin, false);
  assert.ok(
    (finance.permissions as string[]).includes('billing.payment.update'),
  );
  assert.equal(
    (finance.permissions as string[]).includes('system.backup.run'),
    false,
  );

  const superSession = createMockSession('platform_super_admin');
  const superAdmin = bodyOf(
    resolveMockRequest('/auth/permissions', {
      token: superSession.accessToken,
    }),
  );
  assert.equal(superAdmin.isSuperAdmin, true);
  assert.deepEqual(superAdmin.permissions, []);
});

test('context switching preserves the selected demo role', () => {
  const session = createMockSession('platform_operator');
  const switched = resolveMockRequest('/auth/switch-context', {
    method: 'POST',
    token: session.accessToken,
    body: JSON.stringify({
      appId: 'app-nova',
      tenantId: 'tenant-northstar',
    }),
  });
  const body = bodyOf(switched);

  assert.equal(switched.status, 200);
  assert.deepEqual(body.activeContext, {
    appId: 'app-nova',
    tenantId: 'tenant-northstar',
  });
  assert.equal(
    (body.roles as Array<Record<string, unknown>>)[0]?.roleKey,
    'platform_operator',
  );
});

test('core read endpoints return deterministic demo contracts', () => {
  const session = createMockSession('platform_super_admin');
  const token = session.accessToken;
  const dashboard = bodyOf(
    resolveMockRequest('/admin/v1/dashboard/summary', { token }),
  );
  const wallets = bodyOf(
    resolveMockRequest('/admin/v1/wallets?page=1&pageSize=20', { token }),
  );
  const workflows = bodyOf(
    resolveMockRequest('/admin/v1/ai/workflows?page=1&pageSize=20', {
      token,
    }),
  );
  const backups = bodyOf(
    resolveMockRequest('/admin/v1/system/backups?page=1&pageSize=20', {
      token,
    }),
  );

  assert.equal(dashboard.tenants, 8);
  assert.ok(Array.isArray(dashboard.trends7d));
  assert.ok(Array.isArray(wallets.items));
  assert.ok(Array.isArray(workflows.items));
  assert.ok(Array.isArray(backups.items));
});

test('mock list endpoints apply the same whitelisted server sorting', () => {
  const session = createMockSession('platform_super_admin');
  const token = session.accessToken;
  const usersAsc = bodyOf(
    resolveMockRequest(
      '/admin/v1/users?page=1&pageSize=20&sortBy=email&sortOrder=asc',
      { token },
    ),
  );
  const usersDefault = bodyOf(
    resolveMockRequest('/admin/v1/users?page=1&pageSize=20', { token }),
  );
  const usersUnknown = bodyOf(
    resolveMockRequest(
      '/admin/v1/users?page=1&pageSize=20&sortBy=passwordHash&sortOrder=asc',
      { token },
    ),
  );
  const emails = (usersAsc.items as Array<Record<string, unknown>>).map(
    (item) => String(item.email ?? ''),
  );
  assert.deepEqual(
    emails,
    [...emails].sort((left, right) =>
      left.localeCompare(right, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      }),
    ),
  );
  assert.deepEqual(usersUnknown.items, usersDefault.items);

  const ordersAsc = bodyOf(
    resolveMockRequest(
      '/admin/v1/orders?page=1&pageSize=20&sortBy=amount&sortOrder=asc',
      { token },
    ),
  );
  const amounts = (ordersAsc.items as Array<Record<string, unknown>>).map(
    (item) => Number(item.amount ?? 0),
  );
  assert.deepEqual(amounts, [...amounts].sort((left, right) => left - right));
});

test('unknown read endpoints fall back to a safe empty list', () => {
  const session = createMockSession('platform_super_admin');
  const response = resolveMockRequest('/admin/v1/unimplemented-demo-view', {
    token: session.accessToken,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, []);
});

test('unimplemented writes are explicitly disabled', () => {
  const session = createMockSession('platform_super_admin');
  const response = resolveMockRequest('/admin/v1/tenants', {
    method: 'POST',
    token: session.accessToken,
    body: JSON.stringify({ name: 'Demo tenant' }),
  });
  const body = bodyOf(response);

  assert.equal(response.status, 403);
  assert.equal(body.code, 'MOCK_WRITE_DISABLED');
  assert.match(String(body.message), /写操作已禁用/);
});

test('RAG configuration writes remain in memory during the session', () => {
  const session = createMockSession('platform_super_admin');
  const saved = resolveMockRequest('/admin/v1/ai/rag/config', {
    method: 'PATCH',
    token: session.accessToken,
    body: JSON.stringify({
      scope: 'platform',
      topK: 9,
      minScore: 0.27,
      rerank: false,
    }),
  });
  const loaded = resolveMockRequest('/admin/v1/ai/rag/config', {
    token: session.accessToken,
  });

  assert.equal(saved.status, 200);
  assert.equal(
    (bodyOf(loaded).effective as Record<string, unknown>).topK,
    9,
  );
  assert.equal(
    (bodyOf(loaded).effective as Record<string, unknown>).minScore,
    0.27,
  );
});

test('RAG debug results expose stable citations without private storage paths', () => {
  const session = createMockSession('platform_super_admin');
  const response = resolveMockRequest('/admin/v1/ai/rag/debug-query', {
    method: 'POST',
    token: session.accessToken,
    body: JSON.stringify({
      knowledgeBaseId: 'kb-support',
      query: '企业版退款',
    }),
  });
  const result = bodyOf(response);
  const sources = result.sources as Array<Record<string, unknown>>;
  const citations = result.citations as Array<Record<string, unknown>>;

  assert.equal(response.status, 200);
  assert.equal(sources[0].citationId, 'c1');
  assert.equal(sources[0].sourceType, 'knowledge_file');
  assert.equal(sources[0].title, '退款政策-2026.pdf');
  assert.equal(citations.length, sources.length);
  assert.equal(citations[0].citationId, 'c1');
  assert.equal(citations[0].chunkIndex, 0);
  assert.equal(JSON.stringify(result).includes('objectKey'), false);
});

test('knowledge index versions are listed and concurrent rebuilds are rejected', () => {
  const session = createMockSession('platform_super_admin');
  const listed = bodyOf(
    resolveMockRequest(
      '/admin/v1/knowledge-bases/kb-support/index-versions?page=1&pageSize=10',
      { token: session.accessToken },
    ),
  );
  const items = listed.items as Array<Record<string, unknown>>;
  assert.equal(items[0].version, 3);
  assert.equal(items[0].status, 'failed');
  assert.equal(
    (listed.lastSucceeded as Record<string, unknown>).version,
    2,
  );

  const created = resolveMockRequest(
    '/admin/v1/knowledge-bases/kb-support/rebuild-index',
    { method: 'POST', token: session.accessToken },
  );
  assert.equal(created.status, 200);
  assert.equal(
    (bodyOf(created).indexVersion as Record<string, unknown>).status,
    'pending',
  );

  const conflict = resolveMockRequest(
    '/admin/v1/knowledge-bases/kb-support/rebuild-index',
    { method: 'POST', token: session.accessToken },
  );
  assert.equal(conflict.status, 409);
  assert.equal(bodyOf(conflict).code, 'KNOWLEDGE_INDEX_REBUILD_IN_PROGRESS');
});

test('knowledge upload, retry, and delete stay in memory during the session', () => {
  const session = createMockSession('platform_super_admin');
  const uploadBody = new FormData();
  uploadBody.set(
    'file',
    new File(['hello knowledge'], 'guide.txt', { type: 'text/plain' }),
  );
  uploadBody.set('notes', 'mock upload');
  const uploaded = resolveMockRequest(
    '/admin/v1/knowledge-bases/kb-support/files/upload',
    {
      method: 'POST',
      token: session.accessToken,
      body: uploadBody,
    },
  );
  const uploadResult = bodyOf(uploaded);
  assert.equal(uploaded.status, 201);
  const knowledgeFile = uploadResult.knowledgeFile as Record<string, unknown>;
  assert.equal(knowledgeFile.parseStatus, 'pending');

  const listed = bodyOf(
    resolveMockRequest(
      '/admin/v1/knowledge-files?page=1&pageSize=20&knowledgeBaseId=kb-support',
      { token: session.accessToken },
    ),
  );
  assert.ok(
    (listed.items as Array<Record<string, unknown>>).some(
      (item) => item.id === knowledgeFile.id,
    ),
  );

  const retried = resolveMockRequest(
    `/admin/v1/knowledge-files/${knowledgeFile.id}/retry`,
    {
      method: 'POST',
      token: session.accessToken,
      body: JSON.stringify({ reason: 'mock retry' }),
    },
  );
  assert.equal(bodyOf(retried).parseStatus, 'pending');

  const deleted = resolveMockRequest(
    `/admin/v1/knowledge-files/${knowledgeFile.id}`,
    {
      method: 'DELETE',
      token: session.accessToken,
      body: JSON.stringify({ reason: 'mock delete' }),
    },
  );
  assert.equal(bodyOf(deleted).deleted, true);
  const afterDelete = bodyOf(
    resolveMockRequest(
      '/admin/v1/knowledge-files?page=1&pageSize=20&knowledgeBaseId=kb-support',
      { token: session.accessToken },
    ),
  );
  assert.equal(
    (afterDelete.items as Array<Record<string, unknown>>).some(
      (item) => item.id === knowledgeFile.id,
    ),
    false,
  );
});

test('knowledge batch upload reports created and rejected files separately', () => {
  const session = createMockSession('platform_super_admin');
  const batchBody = new FormData();
  batchBody.append(
    'files',
    new File(['same batch content'], 'batch-upload-spec.txt', {
      type: 'text/plain',
    }),
  );
  batchBody.append(
    'files',
    new File(['same batch content'], 'batch-upload-spec.txt', {
      type: 'text/plain',
    }),
  );
  batchBody.set('notes', 'batch mock upload');

  const response = resolveMockRequest(
    '/admin/v1/knowledge-bases/kb-support/files/batch',
    {
      method: 'POST',
      token: session.accessToken,
      body: batchBody,
    },
  );
  const result = bodyOf(response) as {
    items: Array<Record<string, unknown>>;
    totals: Record<string, number>;
  };
  assert.equal(response.status, 200);
  assert.deepEqual(result.totals, {
    accepted: 1,
    rejected: 1,
    failed: 0,
  });
  assert.equal(result.items[0]?.status, 'created');
  assert.equal(result.items[1]?.status, 'rejected');
  assert.equal(
    (result.items[1]?.reason as Record<string, unknown>)?.code,
    'KNOWLEDGE_FILE_DUPLICATE',
  );
});

test('developer center mock supports safe key and webhook operations', () => {
  const session = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const token = session.accessToken;
  const catalog = bodyOf(
    resolveMockRequest('/admin/v1/developer/catalog', { token }),
  );
  assert.ok(Array.isArray(catalog.events));
  assert.ok(Array.isArray(catalog.apiKeyScopes));

  const apiKeys = bodyOf(
    resolveMockRequest(
      '/admin/v1/developer/api-keys?page=1&pageSize=20',
      { token },
    ),
  );
  assert.ok(Array.isArray(apiKeys.items));

  const createdKey = bodyOf(
    resolveMockRequest('/admin/v1/developer/api-keys', {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'E2E server key',
        scopes: ['ai:chat'],
      }),
    }),
  );
  assert.match(String(createdKey.apiKey), /^sk_mock_/);
  assert.equal('keyHash' in createdKey, false);

  const rotated = bodyOf(
    resolveMockRequest(
      `/admin/v1/developer/api-keys/${String(createdKey.id)}/rotate`,
      {
        method: 'POST',
        token,
        body: JSON.stringify({ overlapSeconds: 300 }),
      },
    ),
  );
  assert.match(String(rotated.apiKey), /^sk_mock_/);
  assert.equal(
    (rotated.key as Record<string, unknown>).rotatedFromId,
    createdKey.id,
  );

  const unsafeWebhook = resolveMockRequest(
    '/admin/v1/developer/webhooks',
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'Unsafe',
        url: 'http://127.0.0.1/internal',
        events: ['subscription.opened'],
      }),
    },
  );
  assert.equal(unsafeWebhook.status, 400);

  const invalidEvent = resolveMockRequest(
    '/admin/v1/developer/webhooks',
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'Invalid event',
        url: 'https://hooks.example.com/invalid',
        events: ['custom.manual.event'],
      }),
    },
  );
  assert.equal(invalidEvent.status, 400);

  const createdWebhook = bodyOf(
    resolveMockRequest('/admin/v1/developer/webhooks', {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'E2E events',
        url: 'https://hooks.example.com/e2e',
        events: ['subscription.opened'],
        secretRef: 'WEBHOOK_E2E_SECRET',
      }),
    }),
  );
  assert.equal('secretRef' in createdWebhook, false);
  assert.equal(createdWebhook.secretConfigured, true);

  const testDelivery = bodyOf(
    resolveMockRequest(
      `/admin/v1/developer/webhooks/${String(createdWebhook.id)}/test`,
      {
        method: 'POST',
        token,
      },
    ),
  );
  assert.equal(testDelivery.status, 'succeeded');

  const deliveries = bodyOf(
    resolveMockRequest(
      `/admin/v1/developer/webhooks/${String(
        createdWebhook.id,
      )}/deliveries?page=1&pageSize=20`,
      { token },
    ),
  );
  assert.ok(
    (deliveries.items as Array<Record<string, unknown>>).some(
      (delivery) => delivery.id === testDelivery.id,
    ),
  );

  const rotatedSecret = bodyOf(
    resolveMockRequest(
      `/admin/v1/developer/webhooks/${String(
        createdWebhook.id,
      )}/rotate-secret`,
      {
        method: 'POST',
        token,
        body: JSON.stringify({
          secretRef: 'WEBHOOK_E2E_SECRET_V2',
          overlapSeconds: 300,
        }),
      },
    ),
  );
  assert.equal(rotatedSecret.previousSecretConfigured, true);
  assert.equal('secretRef' in rotatedSecret, false);
});

test('AI operations mock exposes queue health and audited call remediation', () => {
  const session = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const token = session.accessToken;

  const health = bodyOf(
    resolveMockRequest('/admin/v1/ai/ops/queue-health', { token }),
  );
  assert.equal(health.status, 'ok');
  assert.equal(
    (health.queue as Record<string, unknown>).name,
    'workflow-runs',
  );

  const initial = bodyOf(
    resolveMockRequest('/admin/v1/ai/ops/calls/ai-call-demo-8840', {
      token,
    }),
  );
  assert.equal(initial.retryable, true);
  assert.equal(
    (initial.disposition as Record<string, unknown>).status,
    'open',
  );

  const operation = bodyOf(
    resolveMockRequest('/admin/v1/ai/ops/calls/ai-call-demo-8840/write-off', {
      method: 'POST',
      token,
      body: JSON.stringify({
        idempotencyKey: 'mock-ai-call-writeoff-001',
        note: '已知供应商短时故障',
      }),
    }),
  );
  assert.equal(operation.type, 'write_off');
  assert.equal(operation.reviewStatus, 'resolved');

  const updated = bodyOf(
    resolveMockRequest('/admin/v1/ai/ops/calls/ai-call-demo-8840', {
      token,
    }),
  );
  assert.equal(
    (updated.disposition as Record<string, unknown>).status,
    'resolved',
  );
  assert.equal(
    (updated.items as Array<Record<string, unknown>>)[0]?.id,
    operation.id,
  );
});

test('notification delivery center mock supports templates, preview, and retry', () => {
  const session = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const token = session.accessToken;
  const templates = bodyOf(
    resolveMockRequest(
      '/admin/v1/notification-templates?page=1&pageSize=20&status=active',
      { token },
    ),
  );
  assert.ok((templates.items as Array<Record<string, unknown>>).length >= 1);

  const created = bodyOf(
    resolveMockRequest('/admin/v1/notification-templates', {
      method: 'POST',
      token,
      body: JSON.stringify({
        templateKey: 'announcement.e2e',
        name: 'E2E template',
        subject: '{{title}}',
        body: 'Hello {{userName}}\n{{content}}',
        scope: 'tenant',
      }),
    }),
  );
  assert.equal(created.scope, 'tenant');
  assert.equal(created.status, 'active');

  const preview = bodyOf(
    resolveMockRequest(
      `/admin/v1/notification-templates/${String(created.id)}/preview`,
      {
        method: 'POST',
        token,
        body: JSON.stringify({
          variables: { title: 'Preview title' },
        }),
      },
    ),
  );
  assert.equal(preview.subject, 'Preview title');
  assert.match(String(preview.text), /示例用户/);

  const deliveries = bodyOf(
    resolveMockRequest(
      '/admin/v1/notification-deliveries?page=1&pageSize=20&status=failed',
      { token },
    ),
  );
  const failed = (
    deliveries.items as Array<Record<string, unknown>>
  )[0];
  assert.ok(failed);

  const retried = bodyOf(
    resolveMockRequest(
      `/admin/v1/notification-deliveries/${String(failed.id)}/retry`,
      { method: 'POST', token },
    ),
  );
  assert.equal(retried.status, 'pending');
  assert.deepEqual(retried.dispatch, { queued: 1, failed: 0 });
});

test('AI monitor mock filters calls and computes summary from the same rows', () => {
  const session = createMockSession('platform_super_admin');
  const token = session.accessToken;
  const byProvider = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls?providerKey=deepseek', { token }),
  );
  assert.equal((byProvider.items as Array<Record<string, unknown>>).length, 1);
  assert.equal(
    (byProvider.items as Array<Record<string, unknown>>)[0]?.id,
    'ai-call-demo-8840',
  );

  const summary = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/monitor/summary?providerKey=deepseek',
      { token },
    ),
  );
  const metrics = summary.metrics as Record<string, unknown>;
  assert.equal(metrics.total, 1);
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.successRate, 0);
  assert.equal(summary.failures, 1);
  assert.equal(summary.cost, 0.00061);

  const byTenant = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls?tenantId=tenant-byteflow', {
      token,
    }),
  );
  const tenantRows = byTenant.items as Array<Record<string, unknown>>;
  assert.equal(tenantRows.length, 1);
  assert.equal(tenantRows[0]?.id, 'ai-call-demo-8839');

  const bySource = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/calls?sourceType=workflow_test_run&sourceId=workflow-run-mock-failed',
      { token },
    ),
  );
  assert.equal(
    (bySource.items as Array<Record<string, unknown>>)[0]?.id,
    'ai-call-demo-8840',
  );

  const byModel = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/calls?modelKey=gpt-4.1&promptKey=document.extract',
      { token },
    ),
  );
  assert.equal(
    (byModel.items as Array<Record<string, unknown>>)[0]?.id,
    'ai-call-demo-8838',
  );

  const future = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls?from=2099-01-01', { token }),
  );
  assert.equal((future.items as Array<Record<string, unknown>>).length, 0);

  const boundOperator = createMockSession('platform_operator', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const scoped = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls', {
      token: boundOperator.accessToken,
    }),
  );
  const scopedRows = scoped.items as Array<Record<string, unknown>>;
  assert.ok(scopedRows.length >= 2);
  assert.ok(scopedRows.every((row) => row.tenantId === 'tenant-acme'));

  const escaped = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls?tenantId=tenant-byteflow', {
      token: boundOperator.accessToken,
    }),
  );
  assert.equal((escaped.items as Array<Record<string, unknown>>).length, 0);

  const superAdminInTenant = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const override = bodyOf(
    resolveMockRequest('/admin/v1/ai/calls?tenantId=tenant-byteflow', {
      token: superAdminInTenant.accessToken,
    }),
  );
  assert.equal(
    (override.items as Array<Record<string, unknown>>)[0]?.id,
    'ai-call-demo-8839',
  );
});

test('prompt mock supports status filtering and multi-version workbench data', () => {
  const session = createMockSession('platform_super_admin');
  const token = session.accessToken;
  const inactive = bodyOf(
    resolveMockRequest('/admin/v1/prompts?status=inactive', { token }),
  );
  const inactiveRows = inactive.items as Array<Record<string, unknown>>;
  assert.equal(inactiveRows.length, 1);
  assert.equal(inactiveRows[0]?.id, 'prompt-document-extract');

  const versions = resolveMockRequest(
    '/admin/v1/prompts/prompt-support-answer/versions',
    { token },
  ).body as Array<Record<string, unknown>>;
  assert.deepEqual(
    versions.map((version) => version.version),
    [4, 3],
  );
  assert.notEqual(versions[0]?.content, versions[1]?.content);

  const detail = bodyOf(
    resolveMockRequest('/admin/v1/prompts/prompt-support-answer', { token }),
  );
  assert.equal(
    (detail.versions as Array<Record<string, unknown>>).length,
    2,
  );

  const dryRun = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/prompts/prompt-support-answer/test-run',
      {
        method: 'POST',
        token,
        body: JSON.stringify({
          content: 'Hello {{name}}',
          variables: { name: 'Ada' },
          dryRun: true,
        }),
      },
    ),
  );
  assert.equal(dryRun.mode, 'dry_run');
  assert.equal(dryRun.renderedPrompt, 'Hello Ada');
  assert.deepEqual(dryRun.missingVariables, []);

  const live = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/prompts/prompt-support-answer/test-run',
      {
        method: 'POST',
        token,
        body: JSON.stringify({
          content: 'Hello {{name}}',
          variables: { name: 'Ada' },
          dryRun: false,
          routeKey: 'support-chat',
        }),
      },
    ),
  );
  assert.equal(live.mode, 'live');
  assert.match(String(live.output), /确定性回答/);

  const missing = bodyOf(
    resolveMockRequest(
      '/admin/v1/ai/prompts/prompt-support-answer/test-run',
      {
        method: 'POST',
        token,
        body: JSON.stringify({
          content: 'Question: {{question}}',
          variables: {},
          dryRun: true,
        }),
      },
    ),
  );
  assert.deepEqual(missing.missingVariables, ['question']);
});

test('prompt mock filters metadata and accepts safe metadata patches', () => {
  const session = createMockSession('platform_super_admin');
  const token = session.accessToken;

  const byCategory = bodyOf(
    resolveMockRequest('/admin/v1/prompts?category=customer_service', { token }),
  );
  assert.deepEqual(
    (byCategory.items as Array<Record<string, unknown>>).map((item) => item.id),
    ['prompt-support-answer'],
  );
  const byTag = bodyOf(
    resolveMockRequest('/admin/v1/prompts?tag=RAG', { token }),
  );
  assert.deepEqual(
    (byTag.items as Array<Record<string, unknown>>).map((item) => item.id),
    ['prompt-support-answer'],
  );
  const byScenario = bodyOf(
    resolveMockRequest(
      '/admin/v1/prompts?scenarioKey=contract-review',
      { token },
    ),
  );
  assert.deepEqual(
    (byScenario.items as Array<Record<string, unknown>>).map(
      (item) => item.id,
    ),
    ['prompt-document-extract'],
  );

  const original = {
    category: 'customer_service',
    tags: ['客服', 'rag', '高频'],
    applicableScenarioKeys: ['support.answer', 'customer-service'],
    contextPolicy: {
      privateKnowledge: true,
      publicKnowledge: true,
      structuredAssets: false,
      runtimeParameters: true,
      maxContextTokens: 4096,
      strategy: 'balanced',
    },
  };
  try {
    const patched = resolveMockRequest(
      '/admin/v1/prompts/prompt-support-answer/metadata',
      {
        method: 'PATCH',
        token,
        body: JSON.stringify({
          category: 'knowledge_qa',
          tags: ['RAG', 'rag', 'FAQ'],
          applicableScenarioKeys: ['support.answer', 'knowledge.qa'],
          contextPolicy: {
            privateKnowledge: true,
            publicKnowledge: false,
            structuredAssets: true,
            runtimeParameters: true,
            maxContextTokens: 6144,
            strategy: 'compact',
          },
        }),
      },
    );
    assert.equal(patched.status, 200);
    const updated = bodyOf(patched);
    assert.equal(updated.category, 'knowledge_qa');
    assert.deepEqual(updated.tags, ['rag', 'faq']);
    assert.deepEqual(updated.applicableScenarioKeys, [
      'support.answer',
      'knowledge.qa',
    ]);
    assert.deepEqual(updated.contextPolicy, {
      privateKnowledge: true,
      publicKnowledge: false,
      structuredAssets: true,
      runtimeParameters: true,
      maxContextTokens: 6144,
      strategy: 'compact',
    });

    const invalid = resolveMockRequest(
      '/admin/v1/prompts/prompt-support-answer/metadata',
      {
        method: 'PATCH',
        token,
        body: JSON.stringify({
          contextPolicy: { privateKnowledge: 'yes' },
        }),
      },
    );
    assert.equal(invalid.status, 400);
  } finally {
    resolveMockRequest('/admin/v1/prompts/prompt-support-answer/metadata', {
      method: 'PATCH',
      token,
      body: JSON.stringify(original),
    });
  }
});

test('mock operator permissions include prompt metadata updates', () => {
  const session = createMockSession('platform_operator');
  const response = resolveMockRequest('/auth/permissions', {
    token: session.accessToken,
  });
  const permissions = bodyOf(response).permissions as string[];
  assert.ok(permissions.includes('ai.prompt.update'));
});

test('workflow template mock lists templates and creates scoped workflows with unique keys', () => {
  const session = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const token = session.accessToken;
  const templatesResponse = resolveMockRequest(
    '/admin/v1/ai/workflows/templates',
    { token },
  );
  assert.equal(templatesResponse.status, 200);
  const templates = templatesResponse.body as Array<
    Record<string, unknown>
  >;
  assert.ok(templates.length >= 3);
  assert.ok(templates.some((item) => item.key === 'prompt-sequence'));
  assert.ok(templates.some((item) => item.key === 'rag-qa'));
  assert.ok(
    templates.some((item) => item.key === 'classification-branch'),
  );

  const first = resolveMockRequest('/admin/v1/ai/workflows', {
    method: 'POST',
    token,
    body: JSON.stringify({
      templateKey: 'classification-branch',
      name: 'Mock 分类分支',
    }),
  });
  const firstBody = bodyOf(first);
  assert.equal(first.status, 201);
  const firstWorkflow = firstBody.workflow as Record<string, unknown>;
  const firstDraft = firstBody.draft as Record<string, unknown>;
  assert.equal(firstWorkflow.appId, 'app-aurora');
  assert.equal(firstWorkflow.tenantId, 'tenant-acme');
  assert.match(String(firstWorkflow.workflowKey), /^classification-branch/);
  assert.equal(firstDraft.version, 1);
  assert.equal(firstDraft.status, 'draft');
  assert.equal(
    (firstDraft.graph as { nodes: unknown[] }).nodes.length,
    4,
  );

  const second = resolveMockRequest('/admin/v1/ai/workflows', {
    method: 'POST',
    token,
    body: JSON.stringify({
      templateKey: 'classification-branch',
      name: 'Mock 分类分支 2',
    }),
  });
  const secondWorkflow = bodyOf(second).workflow as Record<
    string,
    unknown
  >;
  assert.notEqual(
    secondWorkflow.workflowKey,
    firstWorkflow.workflowKey,
  );

  const conflict = resolveMockRequest('/admin/v1/ai/workflows', {
    method: 'POST',
    token,
    body: JSON.stringify({
      templateKey: 'classification-branch',
      graph: { nodes: [], edges: [] },
    }),
  });
  assert.equal(conflict.status, 400);
  assert.equal(bodyOf(conflict).code, 'WORKFLOW_TEMPLATE_GRAPH_CONFLICT');
});

test('workflow node test mock enforces upstream and live rules and returns node output', () => {
  const session = createMockSession('platform_super_admin', {
    appId: 'app-aurora',
    tenantId: 'tenant-acme',
  });
  const token = session.accessToken;
  const created = bodyOf(
    resolveMockRequest('/admin/v1/ai/workflows', {
      method: 'POST',
      token,
      body: JSON.stringify({ templateKey: 'classification-branch' }),
    }),
  );
  const workflowId = String(
    (created.workflow as Record<string, unknown>).id,
  );

  const condition = resolveMockRequest(
    `/admin/v1/ai/workflows/${workflowId}/test-node`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        nodeKey: 'condition-intent',
        input: {},
        mockContext: {
          upstream: { 'input-text': { text: '我要退款' } },
        },
      }),
    },
  );
  assert.equal(condition.status, 200);
  const conditionBody = bodyOf(condition);
  assert.equal(conditionBody.ok, true);
  assert.equal(conditionBody.mode, 'dry-run');
  assert.equal(
    (conditionBody.output as Record<string, unknown>).matched,
    true,
  );

  const missingUpstream = resolveMockRequest(
    `/admin/v1/ai/workflows/${workflowId}/test-node`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({ nodeKey: 'condition-intent', input: {} }),
    },
  );
  assert.equal(missingUpstream.status, 400);
  assert.equal(
    bodyOf(missingUpstream).code,
    'WORKFLOW_NODE_TEST_UPSTREAM_REQUIRED',
  );

  const ragCreated = bodyOf(
    resolveMockRequest('/admin/v1/ai/workflows', {
      method: 'POST',
      token,
      body: JSON.stringify({ templateKey: 'rag-qa' }),
    }),
  );
  const ragWorkflowId = String(
    (ragCreated.workflow as Record<string, unknown>).id,
  );
  const ragDryRun = resolveMockRequest(
    `/admin/v1/ai/workflows/${ragWorkflowId}/test-node`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        nodeKey: 'rag-retrieve',
        input: { query: '退款政策' },
        mockContext: {
          upstream: { 'input-query': { query: '退款政策' } },
        },
      }),
    },
  );
  assert.equal(ragDryRun.status, 400);
  assert.equal(
    bodyOf(ragDryRun).code,
    'WORKFLOW_NODE_TEST_LIVE_REQUIRED',
  );

  const ragLive = resolveMockRequest(
    `/admin/v1/ai/workflows/${ragWorkflowId}/test-node`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        nodeKey: 'rag-retrieve',
        mode: 'live',
        input: { query: '退款政策' },
        mockContext: {
          upstream: { 'input-query': { query: '退款政策' } },
        },
      }),
    },
  );
  assert.equal(ragLive.status, 200);
  assert.equal(bodyOf(ragLive).mode, 'live');
  assert.equal(
    (bodyOf(ragLive).output as Record<string, unknown>).hitCount,
    1,
  );

  const llmLive = resolveMockRequest(
    `/admin/v1/ai/workflows/${ragWorkflowId}/test-node`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({
        nodeKey: 'llm-answer',
        mode: 'live',
        input: { query: '退款政策' },
        mockContext: {
          upstream: {
            'prompt-answer': { text: '已渲染 Prompt' },
          },
        },
      }),
    },
  );
  assert.equal(llmLive.status, 200);
  const llmBody = bodyOf(llmLive);
  assert.equal(
    (llmBody.providerCalls as unknown[]).length,
    1,
  );
  assert.ok(Number(llmBody.totalCostAmount) > 0);
});
