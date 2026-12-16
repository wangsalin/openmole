const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

const project = process.env.COMPOSE_PROJECT_NAME;
if (!process.env.E2E_BASE_URL) {
  assert.match(project ?? '', /^openmole-(?:ci|workspace-test-[a-z0-9]+)$/,
    'Use an isolated Compose project or set E2E_BASE_URL for an isolated API');
}

const baseUrl =
  process.env.E2E_BASE_URL ?? `http://127.0.0.1:${process.env.ADMIN_PORT ?? 18080}`;
const suffix = randomBytes(6).toString('hex');
const password = randomBytes(18).toString('hex');
const email = (name) => `${name}-${suffix}@example.test`;
const knowledgeEnabled = process.env.OPENMOLE_PROFILE !== 'core';
let loginSequence = 0;

async function request(path, {
  token,
  method = 'GET',
  body,
  headers,
  status = method === 'POST' ? 201 : 200,
  retryRateLimit = false,
} = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  if (retryRateLimit && response.status === 429) {
    await response.body?.cancel();
    const retryAfterSec = Number(response.headers.get('retry-after') ?? 60);
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(1, retryAfterSec) * 1000),
    );
    return request(path, {
      token,
      method,
      body,
      headers,
      status,
      retryRateLimit: false,
    });
  }
  assert.equal(response.status, status, `${method} ${path} status`);
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${method} ${path} did not return a JSON response`);
  }
}

function login(userEmail, userPassword = password) {
  const forwardedFor = process.env.E2E_BASE_URL
    ? `198.51.100.${(loginSequence++ % 200) + 1}`
    : undefined;
  return request('/auth/login', {
    method: 'POST',
    body: { email: userEmail, password: userPassword },
    headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : undefined,
    retryRateLimit: true,
  });
}

function menuKeys(items) {
  return items.flatMap((item) => [item.menuKey, ...menuKeys(item.children ?? [])]);
}

function assertNoSensitiveKeys(value, label) {
  const forbidden = new Set([
    'passwordhash',
    'authversion',
    'clientsecret',
    'clientsecretciphertext',
    'refreshtoken',
    'accesstoken',
    'secretref',
    'rawpayload',
    'objectkey',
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

async function listAllPermissions(token) {
  const permissions = [];
  for (let page = 1; ; page += 1) {
    const batch = await request(
      `/admin/v1/permission/permissions?page=${page}&pageSize=100`,
      { token },
    );
    permissions.push(...batch.items);
    if (!batch.hasMore) return permissions;
  }
}

async function main() {
  assert.ok(process.env.DEFAULT_SUPER_ADMIN_EMAIL && process.env.DEFAULT_SUPER_ADMIN_PASSWORD,
    'Provide the temporary test administrator credentials');
  const platform = (await login(process.env.DEFAULT_SUPER_ADMIN_EMAIL, process.env.DEFAULT_SUPER_ADMIN_PASSWORD)).accessToken;
  const platformPermissions = await request('/auth/permissions', { token: platform });
  assert.equal(platformPermissions.isSuperAdmin, true);
  assert.ok(Array.isArray(platformPermissions.permissions));
  const createApp = (name) => request('/admin/v1/apps', { token: platform, method: 'POST', body: {
    appKey: `${name}-${suffix}`, name, appType: 'saas',
  } });
  const appA = await createApp('workspace-a');
  const appB = await createApp('workspace-b');
  const newTenant = (token, body, status = 201) => request('/admin/v1/tenants', { token, method: 'POST', body, status });
  const listTenants = (token, appId) => request(`/admin/v1/tenants?appId=${appId}&pageSize=100`, { token });

  const rejectedName = `incomplete-${suffix}`;
  await newTenant(platform, { appId: appA.id, name: rejectedName, owner: { email: email('incomplete') } }, 400);
  assert.ok(!(await listTenants(platform, appA.id)).some((tenant) => tenant.name === rejectedName),
    'failed owner setup rolled back tenant creation');

  const linkedOwner = await request('/admin/v1/users', { token: platform, method: 'POST', body: {
    email: email('linked-owner'), password,
  } });
  const first = await newTenant(platform, { appId: appA.id, name: `First ${suffix}`, status: 'active',
    owner: { userId: linkedOwner.id } });
  const second = await newTenant(platform, { appId: appA.id, name: `Second ${suffix}`, status: 'active',
    owner: { email: email('new-owner'), password } });
  const other = await newTenant(platform, { appId: appB.id, name: `Other ${suffix}`, status: 'active' });
  assert.equal(first.ownerMembership.userId, linkedOwner.id);
  assert.equal(first.roles.length, 4);
  assert.ok(second.ownerMembership);

  const firstOwner = await login(email('linked-owner'));
  const secondOwner = await login(email('new-owner'));
  for (const [session, expected] of [[firstOwner, first.tenant], [secondOwner, second.tenant]]) {
    assert.equal(session.activeContext.tenantId, expected.id);
    const visible = await listTenants(session.accessToken, appA.id);
    assert.deepEqual(visible.map(({ id }) => id), [expected.id]);
    const menus = menuKeys(await request('/auth/menus', { token: session.accessToken }));
    assert.ok(menus.includes('dashboard') && menus.includes('system.audit'));
    assert.ok(!menus.includes('app-center'));
    const operationPermissions = await request('/auth/permissions', { token: session.accessToken });
    assert.equal(operationPermissions.isSuperAdmin, false);
    assert.ok(operationPermissions.permissions.includes('tenant.verification.submit'));
    await request('/admin/v1/dashboard/summary', { token: session.accessToken });
    await request('/admin/v1/audit-logs', { token: session.accessToken });
  }

  const verificationPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const verificationForm = new FormData();
  verificationForm.append(
    'file',
    new Blob([verificationPng], { type: 'image/png' }),
    'business-license.png',
  );
  const verificationUploadResponse = await fetch(
    new URL('/admin/v1/verifications/materials', baseUrl),
    {
      method: 'POST',
      headers: { authorization: `Bearer ${firstOwner.accessToken}` },
      body: verificationForm,
      signal: AbortSignal.timeout(15_000),
    },
  );
  assert.equal(
    verificationUploadResponse.status,
    201,
    'POST verification material upload status',
  );
  const verificationMaterial = await verificationUploadResponse.json();
  assert.ok(
    verificationMaterial.objectKey.includes(
      `/verification/${appA.id}/${first.tenant.id}/`,
    ),
    'Verification uploads should use an App/Tenant-scoped object key',
  );
  assert.equal(verificationMaterial.contentType, 'image/png');
  const verification = await request('/admin/v1/verifications', {
    token: firstOwner.accessToken,
    method: 'POST',
    body: {
      verificationType: 'company',
      legalName: `Workspace Verification ${suffix}`,
      materials: [verificationMaterial],
    },
  });
  assert.equal(verification.status, 'pending');
  assert.equal(verification.materials.length, 1);
  await request(`/admin/v1/verifications/${verification.id}`, {
    token: firstOwner.accessToken,
    method: 'PATCH',
    status: 400,
    body: {
      materials: [
        {
          ...verificationMaterial,
          objectKey: 'knowledge/not-a-verification-object.png',
        },
      ],
    },
  });
  const verificationContentResponse = await fetch(
    new URL(
      `/admin/v1/verifications/${verification.id}/materials/0/content`,
      baseUrl,
    ),
    {
      headers: { authorization: `Bearer ${firstOwner.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  assert.equal(
    verificationContentResponse.status,
    200,
    'GET verification material content status',
  );
  assert.match(
    verificationContentResponse.headers.get('content-type') ?? '',
    /^image\/png/i,
  );
  assert.equal(
    verificationContentResponse.headers.get('x-content-type-options'),
    'nosniff',
  );
  assert.equal(
    verificationContentResponse.headers.get('cache-control'),
    'private, no-store',
  );
  assert.deepEqual(
    Buffer.from(await verificationContentResponse.arrayBuffer()),
    verificationPng,
  );

  const tenantExportResponse = await fetch(
    new URL(`/admin/v1/tenants/${first.tenant.id}/export?limit=5`, baseUrl),
    {
      headers: { authorization: `Bearer ${firstOwner.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  assert.equal(tenantExportResponse.status, 200, 'GET tenant export status');
  assert.match(
    tenantExportResponse.headers.get('content-type') ?? '',
    /application\/json/i,
  );
  assert.match(
    tenantExportResponse.headers.get('content-disposition') ?? '',
    /attachment/i,
  );
  assert.match(
    tenantExportResponse.headers.get('cache-control') ?? '',
    /no-store/i,
  );
  assert.equal(
    tenantExportResponse.headers.get('x-export-schema-version'),
    '1.0',
  );
  const tenantExport = await tenantExportResponse.json();
  assert.equal(tenantExport.schemaVersion, '1.0');
  assert.equal(tenantExport.scope.tenantId, first.tenant.id);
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
      Array.isArray(tenantExport.sections?.[section]?.items),
      `tenant export includes ${section}`,
    );
  }
  assertNoSensitiveKeys(tenantExport, 'Tenant export');
  await request(`/admin/v1/tenants/${first.tenant.id}/export`, {
    token: secondOwner.accessToken,
    status: 403,
  });

  if (knowledgeEnabled) {
    const ragBase = await request('/admin/v1/knowledge-bases', {
      token: firstOwner.accessToken,
      method: 'POST',
      body: { appId: appA.id, name: `Workspace RAG ${suffix}` },
    });
    const indexVersions = await request(
      `/admin/v1/knowledge-bases/${ragBase.id}/index-versions?page=1&pageSize=5`,
      { token: firstOwner.accessToken },
    );
    assert.ok(Array.isArray(indexVersions.items));
    assert.equal(typeof indexVersions.hasMore, 'boolean');
    assert.ok(Object.hasOwn(indexVersions, 'latest'));
    assert.ok(Object.hasOwn(indexVersions, 'lastSucceeded'));
    const ragDebug = await request('/admin/v1/ai/rag/debug-query', {
      token: firstOwner.accessToken,
      method: 'POST',
      body: {
        knowledgeBaseId: ragBase.id,
        query: 'workspace acceptance citation',
        topK: 1,
      },
    });
    assert.ok(Array.isArray(ragDebug.citations));
    assert.ok(Array.isArray(ragDebug.sources));
  }

  const role = await request('/admin/v1/permission/roles', { token: platform, method: 'POST', body: {
    appId: appA.id, roleKey: `app_admin_${suffix}`, name: 'Test App Admin', dataScope: 'app',
  } });
  const permissions = await listAllPermissions(platform);
  const needed = ['app.read', 'tenant.read', 'tenant.create'];
  const permissionIds = permissions.filter(({ permissionKey }) => needed.includes(permissionKey)).map(({ id }) => id);
  assert.equal(permissionIds.length, needed.length);
  await request(`/admin/v1/permission/roles/${role.id}/permissions`, { token: platform, method: 'PUT', body: { permissionIds } });
  const appUser = await request('/admin/v1/users', { token: platform, method: 'POST', body: {
    email: email('app-admin'), password,
  } });
  const appMembership = await request(`/admin/v1/apps/${appA.id}/members`, {
    token: platform,
    method: 'POST',
    body: { email: email('app-admin'), roleId: role.id },
  });
  assert.equal(appMembership.userId, appUser.id);
  assert.equal(appMembership.roleId, role.id);
  assert.equal(appMembership.status, 'active');
  const appMembers = await request(`/admin/v1/apps/${appA.id}/members?page=1&pageSize=20`, {
    token: platform,
  });
  assert.ok(appMembers.some(({ id }) => id === appMembership.id));
  const appMemberRoles = await request(`/admin/v1/apps/${appA.id}/member-roles`, {
    token: platform,
  });
  assert.deepEqual(appMemberRoles.map(({ id }) => id), [role.id]);

  const appAdmin = await login(email('app-admin'));
  const appToken = appAdmin.accessToken;
  await request(`/admin/v1/apps/${appA.id}/members`, { token: appToken, status: 403 });
  const apps = await request('/admin/v1/apps', { token: appToken });
  assert.deepEqual(apps.items.map(({ id }) => id), [appA.id]);
  const appTenants = await listTenants(appToken, appA.id);
  assert.deepEqual(new Set(appTenants.map(({ id }) => id)), new Set([first.tenant.id, second.tenant.id]));
  const created = await newTenant(appToken, { appId: appA.id, name: `App-created ${suffix}` });
  assert.equal(created.tenant.appId, appA.id);
  assert.equal(created.tenant.status, 'pending_review');
  const spoofedApp = await newTenant(appToken, {
    appId: appB.id,
    name: `Scoped-${suffix}`,
  });
  assert.equal(spoofedApp.tenant.appId, appA.id);
  await request('/admin/v1/tenants', {
    token: appToken,
    method: 'POST',
    headers: { 'x-app-id': appB.id },
    body: { appId: appB.id, name: `Cross-app-${suffix}` },
    status: 403,
  });

  const readRole = await request('/admin/v1/permission/roles', {
    token: platform,
    method: 'POST',
    body: {
      appId: appA.id,
      roleKey: `app_reader_${suffix}`,
      name: 'Test App Reader',
      dataScope: 'app',
    },
  });
  const readPermissionIds = permissions
    .filter(({ permissionKey }) => ['app.read', 'tenant.read'].includes(permissionKey))
    .map(({ id }) => id);
  assert.equal(readPermissionIds.length, 2);
  await request(`/admin/v1/permission/roles/${readRole.id}/permissions`, {
    token: platform,
    method: 'PUT',
    body: { permissionIds: readPermissionIds },
  });
  await request(`/admin/v1/apps/${appA.id}/members/${appMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { roleId: readRole.id },
  });
  await request('/auth/me', { token: appToken, status: 401 });
  const readOnlyAppAdmin = await login(email('app-admin'));
  await request('/admin/v1/tenants', {
    token: readOnlyAppAdmin.accessToken,
    method: 'POST',
    body: { appId: appA.id, name: `Read-only-${suffix}` },
    status: 403,
  });
  await request(`/admin/v1/apps/${appA.id}/members/${appMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { status: 'inactive' },
  });
  await request('/auth/me', { token: readOnlyAppAdmin.accessToken, status: 401 });
  await request(`/admin/v1/apps/${appA.id}/members/${appMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { status: 'active' },
  });
  await request('/auth/me', { token: readOnlyAppAdmin.accessToken, status: 401 });
  const restoredAppAdmin = await login(email('app-admin'));
  assert.equal(restoredAppAdmin.activeContext.appId, appA.id);
  assert.equal(restoredAppAdmin.activeContext.tenantId, null);

  const platformRoles = await request('/admin/v1/platform/member-roles', { token: platform });
  const operatorRole = platformRoles.find(({ roleKey }) => roleKey === 'platform_operator');
  const financeRole = platformRoles.find(({ roleKey }) => roleKey === 'platform_finance');
  assert.ok(operatorRole && financeRole, 'Platform operator and finance roles are seeded');
  const operatorUser = await request('/admin/v1/users', {
    token: platform,
    method: 'POST',
    body: { email: email('platform-operator'), password },
  });
  const financeUser = await request('/admin/v1/users', {
    token: platform,
    method: 'POST',
    body: { email: email('platform-finance'), password },
  });
  const operatorMembership = await request('/admin/v1/platform/members', {
    token: platform,
    method: 'POST',
    body: { email: email('platform-operator'), roleId: operatorRole.id },
  });
  const financeMembership = await request('/admin/v1/platform/members', {
    token: platform,
    method: 'POST',
    body: { email: email('platform-finance'), roleId: financeRole.id },
  });
  assert.equal(operatorMembership.userId, operatorUser.id);
  assert.equal(financeMembership.userId, financeUser.id);
  const platformMembers = await request('/admin/v1/platform/members?page=1&pageSize=20', {
    token: platform,
  });
  assert.ok(platformMembers.items.some(({ id }) => id === operatorMembership.id));
  assert.ok(platformMembers.items.some(({ id }) => id === financeMembership.id));

  const operatorLogin = await login(email('platform-operator'));
  const operatorContexts = await request('/auth/contexts', { token: operatorLogin.accessToken });
  assert.ok(operatorContexts.some(({ app }) => app?.id === appA.id));
  assert.ok(operatorContexts.some(({ app }) => app?.id === appB.id));
  const operatorMenus = menuKeys(await request('/auth/menus', { token: operatorLogin.accessToken }));
  assert.ok(operatorMenus.includes('tenancy'));
  assert.ok(operatorMenus.includes('identity.users'));
  assert.ok(!operatorMenus.includes('platform.members'));
  await request('/admin/v1/platform/members', { token: operatorLogin.accessToken, status: 403 });
  const operatorAppA = await request('/auth/switch-context', {
    token: operatorLogin.accessToken,
    method: 'POST',
    body: { appId: appA.id },
  });
  assert.equal(operatorAppA.activeContext.appId, appA.id);
  assert.equal(operatorAppA.activeContext.tenantId, null);
  const operatorTenants = await listTenants(operatorAppA.accessToken, appA.id);
  assert.ok(operatorTenants.some(({ id }) => id === first.tenant.id));
  assert.ok(!operatorTenants.some(({ id }) => id === other.tenant.id));
  const operatorCreated = await newTenant(operatorAppA.accessToken, {
    appId: appA.id,
    name: `Operator-created ${suffix}`,
  });
  assert.equal(operatorCreated.tenant.appId, appA.id);
  await request('/admin/v1/users', {
    token: operatorAppA.accessToken,
    method: 'POST',
    body: { email: email('operator-created-user'), password },
  });
  await request('/admin/v1/apps', {
    token: operatorAppA.accessToken,
    method: 'POST',
    body: { name: 'Forbidden app', appKey: `forbidden-${suffix}`, appType: 'saas' },
    status: 403,
  });
  const operatorAppB = await request('/auth/switch-context', {
    token: operatorAppA.accessToken,
    method: 'POST',
    body: { appId: appB.id },
  });
  assert.equal(operatorAppB.activeContext.appId, appB.id);
  const operatorAppBTenants = await listTenants(operatorAppB.accessToken, appB.id);
  assert.ok(operatorAppBTenants.some(({ id }) => id === other.tenant.id));

  const financeLogin = await login(email('platform-finance'));
  await request('/admin/v1/orders?page=1&pageSize=5', {
    token: financeLogin.accessToken,
  });
  await request('/admin/v1/system/settings', { token: financeLogin.accessToken, status: 403 });

  await request(`/admin/v1/platform/members/${operatorMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { roleId: financeRole.id },
  });
  await request('/auth/me', { token: operatorLogin.accessToken, status: 401 });
  const roleChangedOperator = await login(email('platform-operator'));
  await request(`/admin/v1/platform/members/${operatorMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { status: 'inactive' },
  });
  await request('/auth/me', { token: roleChangedOperator.accessToken, status: 401 });
  await request(`/admin/v1/platform/members/${operatorMembership.id}`, {
    token: platform,
    method: 'PATCH',
    body: { status: 'active' },
  });
  await request('/auth/me', { token: roleChangedOperator.accessToken, status: 401 });
  const restoredOperator = await login(email('platform-operator'));
  assert.equal(restoredOperator.activeContext.tenantId, null);

  const finops = await request('/admin/v1/finance/provider-costs/summary', {
    token: platform,
  });
  assert.equal(finops.currencyMode, 'unspecified');
  assert.equal(finops.currency, 'UNSPECIFIED');
  assert.ok(Array.isArray(finops.byWorkflow));
  assert.ok(Array.isArray(finops.byRoutePrompt));
  assert.equal(finops.workflowAttribution.exactScenarioAttribution, false);

  const platformSwitch = await request('/auth/switch-context', { token: platform, method: 'POST',
    body: { appId: appB.id, tenantId: other.tenant.id } });
  assert.equal(platformSwitch.activeContext.tenantId, other.tenant.id);
  const workspaces = await request('/auth/contexts', { token: platformSwitch.accessToken });
  assert.equal(workspaces.filter((item) => item.membership.tenantId === other.tenant.id).length, 1);

  const secondTenantPlatform = await request('/auth/switch-context', {
    token: platformSwitch.accessToken,
    method: 'POST',
    body: { appId: appA.id, tenantId: second.tenant.id },
  });
  await request(`/admin/v1/tenants/${second.tenant.id}/members/${second.ownerMembership.id}/disable`, {
    token: secondTenantPlatform.accessToken, method: 'POST',
  });
  await request('/auth/me', { token: secondOwner.accessToken, status: 401 });
  await request(`/admin/v1/tenants/${second.tenant.id}/members/${second.ownerMembership.id}`, {
    token: secondTenantPlatform.accessToken, method: 'PATCH', body: { status: 'active' },
  });
  await request('/auth/me', { token: secondOwner.accessToken, status: 401 });
  const restored = await login(email('new-owner'));
  assert.equal(restored.activeContext.tenantId, second.tenant.id);

  const publicPlatform = await request('/auth/switch-context', {
    token: secondTenantPlatform.accessToken,
    method: 'POST',
    body: { appId: appA.id, tenantId: null },
  });
  assert.equal(publicPlatform.activeContext.appId, appA.id);
  assert.equal(publicPlatform.activeContext.tenantId, null);
  if (knowledgeEnabled) {
    const publicBase = await request('/admin/v1/knowledge/public-bases', {
      token: publicPlatform.accessToken,
      method: 'POST',
      body: {
        name: `Public base ${suffix}`,
        description: 'Workspace acceptance public knowledge base',
      },
    });
    const publicDocument = await request(
      `/admin/v1/knowledge/public-bases/${publicBase.id}/documents`,
      {
        token: publicPlatform.accessToken,
        method: 'POST',
        body: {
          title: 'Refund policy',
          slug: `refund-policy-${suffix}`,
          content: 'Refunds require an order number and are reviewed by finance.',
        },
      },
    );
    assert.equal(publicDocument.status, 'draft');
    const publishedDocument = await request(
      `/admin/v1/knowledge/public-documents/${publicDocument.id}/publish`,
      {
        token: publicPlatform.accessToken,
        method: 'POST',
      },
    );
    assert.equal(publishedDocument.status, 'published');
    assert.equal(publishedDocument.version, 1);
    const publicVersions = await request(
      `/admin/v1/knowledge/public-documents/${publicDocument.id}/versions`,
      { token: publicPlatform.accessToken },
    );
    assert.ok(
      Array.isArray(publicVersions) &&
        publicVersions.some((version) => version.version === 1),
      'Publishing creates a restorable public document version',
    );
    const publicUsage = await request(
      `/admin/v1/knowledge/public-bases/${publicBase.id}/documents/usage`,
      { token: publicPlatform.accessToken },
    );
    assert.ok(
      Number.isSafeInteger(publicUsage.totalQueries) &&
        publicUsage.totalQueries >= 0,
    );
    assert.ok(Array.isArray(publicUsage.recentHits));
  }

  const auditExportResponse = await fetch(
    new URL('/admin/v1/audit-logs/export?limit=5', baseUrl),
    {
      headers: { authorization: `Bearer ${publicPlatform.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  assert.equal(auditExportResponse.status, 200, 'GET audit export status');
  assert.match(
    auditExportResponse.headers.get('content-type') ?? '',
    /text\/csv/i,
  );
  assert.match(
    auditExportResponse.headers.get('x-export-row-count') ?? '',
    /^\d+$/,
  );
  await auditExportResponse.text();

  console.log('Workspace acceptance passed: tenant enrollment, app/platform staff roles, scoped lists and session lifecycle.');
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
