import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import {
  assertSafeArchiveEntries,
  redactBackupError,
} from './backup-command.runner';
import { BackupService } from './backup.service';

const superAdminContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'super-admin',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: true,
  roleIds: ['role-super'],
};

function serviceWith(
  prisma: Record<string, unknown>,
  audits: unknown[] = [],
  commands: Record<string, unknown> = {},
  configValues: Record<string, string | undefined> = {},
  remoteBackups: Record<string, unknown> = {},
) {
  const audit = {
    write: async (entry: unknown) => {
      audits.push(entry);
      return entry;
    },
  };
  const remote = {
    resolveTarget: async () => ({
      snapshot: {
        provider: 's3',
        displayName: 'Backup storage',
        endpoint: 's3.example.com',
        region: 'us-east-1',
        bucket: 'openmole-backups',
        prefix: 'production',
        useSsl: true,
        pathStyle: true,
        accessKeyRef: 'S3_ACCESS_KEY',
        secretKeyRef: 'S3_SECRET_KEY',
        allowPrivateNetwork: false,
      },
      config: {
        endpoint: 's3.example.com',
        region: 'us-east-1',
        bucket: 'openmole-backups',
        useSsl: true,
        pathStyle: true,
        accessKey: 'test-access',
        secretKey: 'test-secret',
        allowPrivateNetwork: false,
        allowedPrivateHosts: [],
      },
    }),
    upload: async () => ({ etag: '"etag"' }),
    download: async () => ({ sizeBytes: 1 }),
    delete: async () => undefined,
    ...remoteBackups,
  };
  return new BackupService(
    prisma as never,
    {
      get: (key: string) => configValues[key],
    } as never,
    commands as never,
    remote as never,
    audit as never,
  );
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

test('backup command errors redact connection strings, passwords, and bearer tokens', () => {
  const message = redactBackupError(
    'failed postgresql://admin:topsecret@postgres:5432/app password=abc123 Authorization: Bearer ey.secret.token',
  );
  assert.doesNotMatch(message, /topsecret|abc123|ey\.secret\.token/);
  assert.match(message, /postgresql:\/\/\[REDACTED\]@/);
  assert.match(message, /password=\[REDACTED\]/);
  assert.match(message, /Authorization: \[REDACTED\]/);
});

test('backup archive validation rejects traversal, absolute paths, and links', () => {
  assert.doesNotThrow(() =>
    assertSafeArchiveEntries(
      ['manifest.json', 'database.dump', 'objects/bucket/file.txt'],
      [
        '-rw-r--r-- 0/0 10 Jan 1 00:00 manifest.json',
        '-rw-r--r-- 0/0 10 Jan 1 00:00 database.dump',
        '-rw-r--r-- 0/0 10 Jan 1 00:00 objects/bucket/file.txt',
      ],
    ),
  );
  assert.throws(
    () => assertSafeArchiveEntries(['../outside.txt'], ['-rw-r--r--']),
    /unsafe path/,
  );
  assert.throws(
    () => assertSafeArchiveEntries(['/etc/passwd'], ['-rw-r--r--']),
    /unsafe path/,
  );
  assert.throws(
    () =>
      assertSafeArchiveEntries(
        ['manifest.json'],
        ['lrwxrwxrwx manifest.json -> /etc/passwd'],
      ),
    /links or unsupported/,
  );
});

test('non-super-admins cannot trigger a backup', async () => {
  const service = serviceWith({});
  await assert.rejects(
    () =>
      service.trigger(
        {},
        {
          ...superAdminContext,
          isSuperAdmin: false,
          userId: 'operator',
        },
      ),
    ForbiddenException,
  );
});

test('non-super-admins cannot update policy or record restore drills', async () => {
  const service = serviceWith({});
  const operator = {
    ...superAdminContext,
    isSuperAdmin: false,
    userId: 'operator',
  };
  await assert.rejects(
    () => service.updatePolicy({ enabled: true }, operator),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.recordDrill(
        'run-a',
        {
          status: 'failed',
          target: 'isolated-postgres-minio',
          reportSha256: 'a'.repeat(64),
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          stages: [
            {
              key: 'temporary_write',
              status: 'failed',
              message: 'not executed',
            },
          ],
        },
        operator,
      ),
    ForbiddenException,
  );
});

test('policy update merges partial fields, schedules the next run, and audits it', async () => {
  const audits: unknown[] = [];
  const current = {
    id: 'policy-a',
    singletonKey: 'global',
    enabled: false,
    intervalHours: 24,
    retentionCount: 7,
    includeDatabase: true,
    includeObjects: false,
    objectPrefix: null,
    lastScheduledAt: null,
    nextRunAt: null,
  };
  let upsertArgs: Record<string, unknown> | undefined;
  const prisma = {
    backupPolicy: {
      findUnique: async () => current,
      upsert: async (args: Record<string, unknown>) => {
        upsertArgs = args;
        return {
          ...current,
          ...(args.create as Record<string, unknown>),
          id: 'policy-a',
        };
      },
    },
  };
  const service = serviceWith(prisma, audits);
  const result = await service.updatePolicy(
    { enabled: true, intervalHours: 12, includeDatabase: true },
    superAdminContext,
  );
  assert.equal(result.enabled, true);
  assert.equal(result.includeObjects, false);
  assert.equal(
    (upsertArgs?.create as Record<string, unknown>).includeObjects,
    false,
  );
  assert.ok(result.nextRunAt instanceof Date);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.policy.update',
  );
});

test('policy update rejects disabling both database and object sources', async () => {
  const service = serviceWith({
    backupPolicy: {
      findUnique: async () => ({
        id: 'policy-a',
        enabled: true,
        intervalHours: 24,
        retentionCount: 7,
        includeDatabase: true,
        includeObjects: false,
        objectPrefix: null,
        nextRunAt: new Date(),
      }),
    },
  });
  await assert.rejects(
    () => service.updatePolicy({ includeDatabase: false }, superAdminContext),
    /At least one backup source must be enabled/,
  );
});

test('manual backup creates one queued run and records the requested sources', async () => {
  const audits: unknown[] = [];
  let created: Record<string, unknown> | undefined;
  const prisma = {
    backupPolicy: {
      findUnique: async () => null,
    },
    backupRun: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => {
        created = args.data;
        return {
          id: 'run-a',
          ...args.data,
          archivePath: null,
          archiveDeletedAt: null,
          sizeBytes: null,
        };
      },
      updateMany: async () => ({ count: 0 }),
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
    $queryRaw: async () => [],
  };
  const service = serviceWith(prisma, audits);
  const result = await service.trigger(
    { includeDatabase: true, includeObjects: false },
    superAdminContext,
  );
  assert.equal(result.id, 'run-a');
  assert.equal(created?.status, 'queued');
  assert.equal(created?.includeDatabase, true);
  assert.equal(created?.includeObjects, false);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.run.request',
  );
});

test('backup state machine claims queued work and records a successful archive', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  let completed:
    | {
        status?: string;
        target?: string;
        sha256?: string;
        sizeBytes?: bigint;
      }
    | undefined;
  const run = {
    id: 'run-success',
    trigger: 'manual',
    status: 'queued',
    target: 'local-volume',
    includeDatabase: true,
    includeObjects: false,
    objectPrefix: null,
    requestedBy: 'super-admin',
    archivePath: null,
    archiveDeletedAt: null,
    sizeBytes: null,
  };
  const prisma = {
    backupRun: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => run,
      update: async (args: { data: Record<string, unknown> }) => {
        completed = args.data;
        return { ...run, ...args.data };
      },
      findMany: async () => [],
    },
    backupPolicy: {
      findUnique: async () => ({ retentionCount: 7 }),
    },
  };
  const commands = {
    createDatabaseDump: async (destination: string) => {
      await writeFile(destination, 'database dump');
    },
    sha256File: async (filePath: string) =>
      filePath.endsWith('.tar.gz') ? 'archive-sha256' : 'database-sha256',
    createArchive: async (_source: string, archivePath: string) => {
      await writeFile(archivePath, 'archive');
    },
  };
  const service = serviceWith(prisma, audits, commands, {
    BACKUP_DIR: directory,
  });
  await (
    service as unknown as {
      processQueuedRun(id: string): Promise<void>;
    }
  ).processQueuedRun(run.id);
  assert.equal(completed?.status, 'succeeded');
  assert.equal(completed?.target, undefined);
  assert.equal(completed?.sha256, 'archive-sha256');
  assert.ok((completed?.sizeBytes ?? 0n) > 0n);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.run.succeed',
  );
});

test('object-storage backups upload the archive and persist remote verification state', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  let completed: Record<string, unknown> | undefined;
  let uploaded:
    | {
        key?: string;
        sizeBytes?: number;
        sha256?: string;
      }
    | undefined;
  const run = {
    id: 'run-remote-success',
    trigger: 'manual',
    status: 'queued',
    target: 'object-storage',
    includeDatabase: true,
    includeObjects: false,
    objectPrefix: null,
    requestedBy: 'super-admin',
    archivePath: null,
    archiveDeletedAt: null,
    remoteStorageSnapshot: null,
    remoteObjectKey: null,
    remoteUploadStatus: 'pending',
    remoteUploadedAt: null,
    remoteUploadError: null,
    remoteDeletedAt: null,
    sizeBytes: null,
  };
  const prisma = {
    backupRun: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => run,
      update: async (args: { data: Record<string, unknown> }) => {
        completed = args.data;
        return { ...run, ...args.data };
      },
      findMany: async () => [],
    },
    backupPolicy: {
      findUnique: async () => ({ retentionCount: 7 }),
    },
  };
  const commands = {
    createDatabaseDump: async (destination: string) => {
      await writeFile(destination, 'database dump');
    },
    sha256File: async (filePath: string) =>
      filePath.endsWith('.tar.gz') ? 'a'.repeat(64) : 'database-sha256',
    createArchive: async (_source: string, archivePath: string) => {
      await writeFile(archivePath, 'archive');
    },
  };
  const remote = {
    upload: async (
      _target: unknown,
      key: string,
      _filePath: string,
      sizeBytes: number,
      sha256: string,
    ) => {
      uploaded = { key, sizeBytes, sha256 };
      return { etag: '"etag"' };
    },
  };
  const service = serviceWith(
    prisma,
    audits,
    commands,
    { BACKUP_DIR: directory },
    remote,
  );
  await (
    service as unknown as {
      processQueuedRun(id: string): Promise<void>;
    }
  ).processQueuedRun(run.id);

  assert.equal(completed?.status, 'succeeded');
  assert.equal(completed?.remoteUploadStatus, 'succeeded');
  assert.match(String(completed?.remoteObjectKey), /^production\/backups\//);
  assert.ok(completed?.remoteUploadedAt instanceof Date);
  assert.equal(uploaded?.sha256, 'a'.repeat(64));
  assert.ok((uploaded?.sizeBytes ?? 0) > 0);
});

test('remote upload failure is surfaced while the local fallback archive is retained', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  let failed: Record<string, unknown> | undefined;
  const run = {
    id: 'run-remote-failure',
    trigger: 'manual',
    status: 'queued',
    target: 'object-storage',
    includeDatabase: true,
    includeObjects: false,
    objectPrefix: null,
    requestedBy: 'super-admin',
    archivePath: null,
    archiveDeletedAt: null,
    remoteStorageSnapshot: null,
    remoteObjectKey: null,
    remoteUploadStatus: 'pending',
    remoteUploadedAt: null,
    remoteUploadError: null,
    remoteDeletedAt: null,
    sizeBytes: null,
  };
  const prisma = {
    backupRun: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => run,
      update: async (args: { data: Record<string, unknown> }) => {
        failed = args.data;
        return { ...run, ...args.data };
      },
    },
    backupPolicy: {
      findUnique: async () => ({ retentionCount: 7 }),
    },
  };
  const commands = {
    createDatabaseDump: async (destination: string) => {
      await writeFile(destination, 'database dump');
    },
    sha256File: async (filePath: string) =>
      filePath.endsWith('.tar.gz') ? 'b'.repeat(64) : 'database-sha256',
    createArchive: async (_source: string, archivePath: string) => {
      await writeFile(archivePath, 'archive');
    },
  };
  const remote = {
    upload: async () => {
      throw new Error('remote upload failed with token=private-token');
    },
    delete: async () => undefined,
  };
  const service = serviceWith(
    prisma,
    audits,
    commands,
    { BACKUP_DIR: directory },
    remote,
  );
  await (
    service as unknown as {
      processQueuedRun(id: string): Promise<void>;
    }
  ).processQueuedRun(run.id);

  assert.equal(failed?.status, 'failed');
  assert.equal(failed?.remoteUploadStatus, 'failed');
  assert.match(String(failed?.errorMessage), /^Remote backup upload failed:/);
  assert.doesNotMatch(String(failed?.errorMessage), /private-token/);
  assert.ok(failed?.archivePath);
  await readFile(path.join(directory, String(failed?.archivePath)));
});

test('backup failure state redacts command secrets and is audited', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  let failed:
    | {
        status?: string;
        errorMessage?: string;
      }
    | undefined;
  const run = {
    id: 'run-failure',
    trigger: 'manual',
    status: 'queued',
    target: 'local-volume',
    includeDatabase: true,
    includeObjects: false,
    objectPrefix: null,
    requestedBy: 'super-admin',
    archivePath: null,
    archiveDeletedAt: null,
    sizeBytes: null,
  };
  const prisma = {
    backupRun: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => run,
      update: async (args: { data: Record<string, unknown> }) => {
        failed = args.data;
        return { ...run, ...args.data };
      },
    },
  };
  const commands = {
    createDatabaseDump: async () => {
      throw new Error(
        'pg_dump failed postgresql://admin:topsecret@postgres:5432/app password=abc123',
      );
    },
  };
  const service = serviceWith(prisma, audits, commands, {
    BACKUP_DIR: directory,
  });
  await (
    service as unknown as {
      processQueuedRun(id: string): Promise<void>;
    }
  ).processQueuedRun(run.id);
  assert.equal(failed?.status, 'failed');
  assert.doesNotMatch(failed?.errorMessage ?? '', /topsecret|abc123/);
  assert.match(failed?.errorMessage ?? '', /postgresql:\/\/\[REDACTED\]@/);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.run.fail',
  );
});

test('read-only verification checks archive, database, and object checksums', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  const archiveContent = 'archive-content';
  const databaseContent = 'database-content';
  const objectContent = 'object-content';
  const archivePath = path.join(directory, 'backup.tar.gz');
  await writeFile(archivePath, archiveContent);
  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    includeDatabase: true,
    includeObjects: true,
    database: {
      file: 'database.dump',
      sha256: sha256(databaseContent),
    },
    objects: [
      {
        path: 'objects/bucket/file.txt',
        sizeBytes: Buffer.byteLength(objectContent),
        sha256: sha256(objectContent),
      },
    ],
  };
  let verified:
    | {
        verificationStatus?: string;
        verificationDetails?: Record<string, unknown>;
      }
    | undefined;
  const run = {
    id: 'run-verify',
    status: 'succeeded',
    target: 'local-volume',
    archivePath: 'backup.tar.gz',
    archiveDeletedAt: null,
    sizeBytes: null,
    sha256: sha256(archiveContent),
  };
  const prisma = {
    backupRun: {
      findUnique: async () => run,
      update: async (args: { data: Record<string, unknown> }) => {
        verified = args.data;
        return { ...run, ...args.data };
      },
    },
  };
  const commands = {
    sha256File: async (filePath: string) =>
      sha256((await readFile(filePath)).toString()),
    extractArchive: async (_archivePath: string, destination: string) => {
      await mkdir(path.join(destination, 'objects', 'bucket'), {
        recursive: true,
      });
      await writeFile(
        path.join(destination, 'manifest.json'),
        JSON.stringify(manifest),
      );
      await writeFile(path.join(destination, 'database.dump'), databaseContent);
      await writeFile(
        path.join(destination, 'objects', 'bucket', 'file.txt'),
        objectContent,
      );
    },
    verifyDatabaseDump: async () => undefined,
  };
  const service = serviceWith(prisma, audits, commands, {
    BACKUP_DIR: directory,
  });
  const result = await service.verify(run.id, superAdminContext);
  assert.equal(result.verificationStatus, 'passed');
  assert.equal(verified?.verificationStatus, 'passed');
  assert.deepEqual(verified?.verificationDetails, {
    archiveSha256: sha256(archiveContent),
    databaseVerified: true,
    verifiedObjects: 1,
  });
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.verify',
  );
});

test('remote archives can be downloaded through the protected backup endpoint', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmole-backup-test-'));
  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    }),
  );
  const audits: unknown[] = [];
  const content = 'remote archive bytes';
  const run = {
    id: 'run-remote-download',
    status: 'succeeded',
    target: 'object-storage',
    archivePath: null,
    archiveFileName: 'remote.tar.gz',
    archiveDeletedAt: new Date(),
    remoteStorageSnapshot: {
      provider: 's3',
      displayName: 'Backup storage',
      endpoint: 's3.example.com',
      region: 'us-east-1',
      bucket: 'openmole-backups',
      prefix: 'production',
      useSsl: true,
      pathStyle: true,
      accessKeyRef: 'S3_ACCESS_KEY',
      secretKeyRef: 'S3_SECRET_KEY',
      allowPrivateNetwork: false,
    },
    remoteObjectKey: 'production/backups/remote.tar.gz',
    remoteUploadStatus: 'succeeded',
    remoteUploadedAt: new Date(),
    remoteUploadError: null,
    remoteDeletedAt: null,
    sha256: sha256(content),
    sizeBytes: BigInt(Buffer.byteLength(content)),
  };
  const prisma = {
    backupRun: {
      findUnique: async () => run,
    },
  };
  const commands = {
    sha256File: async (filePath: string) =>
      sha256((await readFile(filePath)).toString()),
  };
  const remote = {
    download: async (
      _target: unknown,
      _key: string,
      destination: string,
    ) => {
      await writeFile(destination, content);
      return { sizeBytes: Buffer.byteLength(content) };
    },
  };
  const service = serviceWith(
    prisma,
    audits,
    commands,
    { BACKUP_DIR: directory },
    remote,
  );
  const result = await service.download(run.id, superAdminContext);
  const chunks: Buffer[] = [];
  for await (const chunk of result.stream) {
    chunks.push(Buffer.from(chunk));
  }
  assert.equal(Buffer.concat(chunks).toString(), content);
  assert.equal(result.fileName, 'remote.tar.gz');
  assert.equal(result.sizeBytes, Buffer.byteLength(content));
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.download',
  );
});

test('retention removes the recorded remote object before local fallback data', async () => {
  const audits: unknown[] = [];
  let update: Record<string, unknown> | undefined;
  let deletedKey: string | undefined;
  const prisma = {
    backupRun: {
      findMany: async () => [
        {
          id: 'run-expired',
          status: 'succeeded',
          archivePath: null,
          archiveFileName: 'expired.tar.gz',
          archiveDeletedAt: null,
          remoteObjectKey: 'production/backups/expired.tar.gz',
          remoteUploadStatus: 'succeeded',
          remoteDeletedAt: null,
          remoteStorageSnapshot: {
            provider: 's3',
            displayName: 'Backup storage',
            endpoint: 's3.example.com',
            region: 'us-east-1',
            bucket: 'openmole-backups',
            prefix: 'production',
            useSsl: true,
            pathStyle: true,
            accessKeyRef: 'S3_ACCESS_KEY',
            secretKeyRef: 'S3_SECRET_KEY',
            allowPrivateNetwork: false,
          },
          requestedBy: 'super-admin',
        },
      ],
      update: async (args: { data: Record<string, unknown> }) => {
        update = args.data;
        return args.data;
      },
    },
  };
  const remote = {
    delete: async (_target: unknown, key: string) => {
      deletedKey = key;
    },
  };
  const service = serviceWith(prisma, audits, {}, {}, remote);
  await (
    service as unknown as {
      applyRetention(count: number): Promise<void>;
    }
  ).applyRetention(7);
  assert.equal(deletedKey, 'production/backups/expired.tar.gz');
  assert.ok(update?.remoteDeletedAt instanceof Date);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.retention.delete',
  );
});

test('restore drill records require all recovery stages and are audited', async () => {
  const audits: unknown[] = [];
  let created: Record<string, unknown> | undefined;
  const prisma = {
    backupRun: {
      findUnique: async () => ({
        id: 'run-a',
        status: 'succeeded',
      }),
    },
    backupDrill: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => {
        created = args.data;
        return { id: 'drill-a', ...args.data };
      },
    },
  };
  const service = serviceWith(prisma, audits);
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  const finishedAt = new Date().toISOString();
  const reportSha256 = 'b'.repeat(64);
  const result = await service.recordDrill(
    'run-a',
    {
      status: 'passed',
      target: 'isolated-postgres-minio',
      reportSha256,
      startedAt,
      finishedAt,
      stages: [
        { key: 'temporary_write', status: 'passed' },
        { key: 'read_back', status: 'passed' },
        { key: 'checksum', status: 'passed' },
        { key: 'target_database', status: 'passed' },
        { key: 'restore_data', status: 'passed' },
      ],
    },
    superAdminContext,
  );
  assert.equal(result.id, 'drill-a');
  assert.equal(created?.reportSha256, reportSha256);
  assert.ok((created?.durationMs as number) >= 59_000);
  assert.equal(
    (audits.at(-1) as { action?: string }).action,
    'system.backup.drill.record',
  );
});

test('policy rejects object prefixes that can escape the configured source', async () => {
  const service = serviceWith({
    backupPolicy: {
      findUnique: async () => null,
    },
  });
  await assert.rejects(
    () =>
      service.updatePolicy(
        { objectPrefix: 'backup/../private' },
        superAdminContext,
      ),
    /Backup object prefix is invalid/,
  );
});
