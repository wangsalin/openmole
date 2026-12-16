import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { ObjectStorageService } from './object-storage.service';

const superAdmin = {
  userId: 'user-1',
  appId: 'app-1',
  tenantId: null,
  roleIds: ['role-1'],
  permissionKeys: [],
  isSuperAdmin: true,
} as never;

const record = {
  id: 'storage-1',
  purpose: 'media',
  provider: 's3',
  displayName: 'Business media',
  endpoint: 's3.example.com',
  region: 'us-east-1',
  bucket: 'media-prod',
  prefix: 'uploads',
  useSsl: true,
  pathStyle: true,
  accessKeyRef: 'S3_ACCESS_KEY',
  secretKeyRef: 'S3_SECRET_KEY',
  allowPrivateNetwork: false,
  enabled: true,
  lastCheckedAt: null,
  lastCheckStatus: null,
  lastCheckMessage: null,
  lastCheckLatencyMs: null,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: new Date('2026-12-14T08:00:00.000Z'),
  updatedAt: new Date('2026-12-14T08:00:00.000Z'),
};

function createService(
  auditRows: Array<Record<string, unknown>> = [],
  selectedRecord: Record<string, unknown> | null = null,
) {
  const prisma = {
    objectStorageConfiguration: {
      findMany: async () => [record],
      findUnique: async () => selectedRecord,
      upsert: async ({ create }: { create: Record<string, unknown> }) => ({
        ...record,
        ...create,
      }),
      update: async ({
        data,
      }: {
        data: Record<string, unknown>;
      }) => ({ ...record, ...data }),
    },
    auditLog: {
      findMany: async () => auditRows,
      count: async () => auditRows.length,
    },
  };
  const config = {
    get: (key: string) =>
      ({
        S3_ACCESS_KEY: 'plain-access-value',
        S3_SECRET_KEY: 'plain-secret-value',
        STORAGE_ALLOWED_PRIVATE_HOSTS: 'minio,localhost',
      })[key],
  };
  const audit = { write: async () => undefined };
  return {
    service: new ObjectStorageService(
      prisma as never,
      config as never,
      audit as never,
    ),
    prisma,
  };
}

test('remote backup targets keep secrets in the transfer config and a redacted snapshot', async () => {
  const { service } = createService([], {
    ...record,
    purpose: 'backup',
  });
  const target = await service.resolveTransferTarget('backup');
  assert.equal(target.config.accessKey, 'plain-access-value');
  assert.equal(target.config.secretKey, 'plain-secret-value');
  assert.equal(target.snapshot.bucket, 'media-prod');
  assert.doesNotMatch(JSON.stringify(target.snapshot), /plain-access-value/);
  assert.doesNotMatch(JSON.stringify(target.snapshot), /plain-secret-value/);
});

test('disabled backup storage cannot be selected as a new transfer target', async () => {
  const { service } = createService([], {
    ...record,
    purpose: 'backup',
    enabled: false,
  });
  await assert.rejects(
    () => service.resolveTransferTarget('backup'),
    /is not enabled/,
  );
});

test('object-storage configuration is super-admin only', async () => {
  const { service } = createService();
  await assert.rejects(
    service.list({
      ...(superAdmin as object),
      isSuperAdmin: false,
    } as never),
    ForbiddenException,
  );
});

test('list exposes credential presence but never returns credential values', async () => {
  const { service } = createService();
  const result = await service.list(superAdmin);
  assert.equal(result.items[0].accessKeyConfigured, true);
  assert.equal(result.items[0].secretKeyConfigured, true);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('plain-access-value'), false);
  assert.equal(serialized.includes('plain-secret-value'), false);
  assert.deepEqual(result.allowedPrivateHosts, ['minio', 'localhost']);
});

test('configuration upsert requires distinct credential references', async () => {
  const { service } = createService();
  await assert.rejects(
    service.upsert(
      'media',
      {
        displayName: 'Media',
        endpoint: 's3.example.com',
        region: 'us-east-1',
        bucket: 'media-prod',
        useSsl: true,
        pathStyle: true,
        accessKeyRef: 'S3_ACCESS_KEY',
        secretKeyRef: 'S3_ACCESS_KEY',
        allowPrivateNetwork: false,
        enabled: false,
      },
      superAdmin,
    ),
    /must be different/,
  );
});

test('object-storage history recursively sanitizes audit snapshots', async () => {
  const { service } = createService([
    {
      id: 'audit-1',
      action: 'system.storage.config.update',
      userId: 'user-1',
      before: {
        displayName: 'Previous storage',
        password: 'plain-password',
        nested: {
          rawPayload: { private: true },
        },
      },
      after: {
        displayName: 'Current storage',
        response: { body: 'private response' },
        items: [{ authorization: 'Bearer plain-token', enabled: true }],
      },
      createdAt: new Date('2026-12-14T08:00:00.000Z'),
    },
  ]);

  const result = await service.history({}, superAdmin);
  assert.equal(result.total, 1);
  assert.equal(
    (result.items[0].before as Record<string, unknown>).displayName,
    'Previous storage',
  );
  assert.deepEqual(
    (
      (result.items[0].after as Record<string, unknown>).items as Array<
        Record<string, unknown>
      >
    )[0],
    { enabled: true },
  );
  const serialized = JSON.stringify(result.items);
  assert.doesNotMatch(serialized, /plain-password|private|plain-token/);
});
