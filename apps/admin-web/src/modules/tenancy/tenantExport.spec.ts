import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveTenantExportFilename } from './tenantExport';

test('tenant export filename resolves content-disposition safely', () => {
  assert.equal(
    resolveTenantExportFilename(
      'attachment; filename="tenant-export-tenant-1-20261216T0800Z.json"',
      'tenant-1',
    ),
    'tenant-export-tenant-1-20261216T0800Z.json',
  );
  assert.equal(
    resolveTenantExportFilename(
      "attachment; filename*=UTF-8''..%2F..%2Ftenant%22name.json",
      'tenant-1',
    ),
    'tenant-name.json',
  );
  const fallback = resolveTenantExportFilename(
    undefined,
    '../tenant?name',
    new Date('2026-12-16T08:00:00.000Z'),
  );
  assert.equal(fallback, 'tenant-export-tenant-name-20261216T0800.json');
  assert.equal(fallback.includes('/'), false);
  assert.equal(fallback.includes('?'), false);
});
