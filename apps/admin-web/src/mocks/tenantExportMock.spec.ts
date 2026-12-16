import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMockSession,
  resolveMockDownload,
  resolveMockRequest,
} from './mockApi';

test('tenant export mock exposes the permission and a safe JSON bundle', async () => {
  const session = createMockSession('platform_operator');
  const permissions = resolveMockRequest('/auth/permissions', {
    method: 'GET',
    token: session.accessToken,
  });
  const permissionBody = permissions.body as { permissions?: string[] };
  assert.equal(permissionBody.permissions?.includes('tenant.export'), true);

  const download = resolveMockDownload(
    '/admin/v1/tenants/tenant-acme/export?limit=200',
  );
  assert.ok(download);
  assert.match(download.filename, /^tenant-export-tenant-acme\.json$/);
  const text = await download.blob.text();
  const bundle = JSON.parse(text) as {
    schemaVersion?: string;
    scope?: { tenantId?: string };
    sections?: Record<string, unknown>;
  };
  assert.equal(bundle.schemaVersion, '1.0');
  assert.equal(bundle.scope?.tenantId, 'tenant-acme');
  assert.ok(bundle.sections?.members);
  assert.equal(text.includes('passwordHash'), false);
  assert.equal(text.includes('secretRef'), false);
});
