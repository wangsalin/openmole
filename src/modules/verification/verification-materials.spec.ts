import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  StreamableFile,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { VerificationController } from './verification.controller';
import {
  VERIFICATION_MATERIAL_MAX_BYTES,
  assertSafeMaterialObjectKey,
  assertVerificationMaterialKeyScope,
  buildMaterialContentDisposition,
  buildVerificationMaterialDownloadName,
  buildVerificationMaterialObjectKey,
  detectVerificationMaterialContentType,
  normalizeVerificationMaterialUpload,
} from './verification-material';
import {
  VerificationMaterialStorageService,
  type VerificationStorageClient,
} from './verification-material-storage.service';
import { VerificationService } from './verification.service';

const pngBuffer = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const jpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const webpBuffer = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
]);
const pdfBuffer = Buffer.from('%PDF-1.7\n% verification material\n');

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'tenant-user',
  isPlatform: false,
  roleIds: ['tenant-role'],
};
const appScopeContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'app-admin',
  isPlatform: false,
  isAppScope: true,
  roleIds: ['app-role'],
};
const platformContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'platform-user',
  isPlatform: true,
  roleIds: ['platform-role'],
};
const superAdminContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'super-admin',
  isPlatform: true,
  isSuperAdmin: true,
  roleIds: ['platform-super-admin'],
};

function verificationRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'verification-1',
    appId: 'app-a',
    tenantId: 'tenant-a',
    verificationType: 'company',
    legalName: 'Example Company',
    registrationNo: '91310000TEST',
    contactName: 'Alice',
    contactPhone: null,
    contactEmail: 'alice@example.test',
    status: 'pending',
    materials: [],
    submittedBy: 'tenant-user',
    submittedAt: new Date('2026-12-14T08:00:00.000Z'),
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
    updatedAt: new Date('2026-12-14T08:00:00.000Z'),
    ...overrides,
  };
}

describe('verification material permissions and response headers', () => {
  it('requires submit permission for upload and read permission for material content', () => {
    assert.deepEqual(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        VerificationController.prototype.uploadMaterial,
      ),
      ['tenant.verification.submit'],
    );
    assert.deepEqual(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        VerificationController.prototype.materialContent,
      ),
      ['tenant.verification.read'],
    );
  });

  it('returns a protected streamable response with security headers', async () => {
    const controller = new VerificationController({
      getMaterialContent: async () => ({
        body: pngBuffer,
        contentType: 'image/png',
        sizeBytes: pngBuffer.byteLength,
        disposition: 'inline; filename="license.png"',
      }),
    } as never);
    const headers: Record<string, string> = {};
    const response = {
      setHeader: (name: string, value: string) => {
        headers[name.toLowerCase()] = value;
      },
    };

    const result = await controller.materialContent(
      'verification-1',
      0,
      undefined,
      tenantContext,
      response as never,
    );

    assert.ok(result instanceof StreamableFile);
    assert.deepEqual(result.getHeaders(), {
      type: 'image/png',
      disposition: 'inline; filename="license.png"',
      length: pngBuffer.byteLength,
    });
    assert.equal(headers['cache-control'], 'private, no-store');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.match(headers['content-security-policy'], /default-src 'none'/);
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
  });
});

describe('verification material format validation', () => {
  it('accepts PNG, JPEG, WebP, and PDF files with matching MIME and signatures', () => {
    const cases = [
      ['license.png', 'image/png', pngBuffer, 'image/png', 'png'],
      ['license.jpeg', 'image/jpeg', jpegBuffer, 'image/jpeg', 'jpg'],
      ['license.webp', 'image/webp', webpBuffer, 'image/webp', 'webp'],
      ['license.pdf', 'application/pdf', pdfBuffer, 'application/pdf', 'pdf'],
    ] as const;
    for (const [originalname, mimetype, buffer, contentType, extension] of cases) {
      const normalized = normalizeVerificationMaterialUpload({
        originalname,
        mimetype,
        size: buffer.byteLength,
        buffer,
      });
      assert.equal(normalized.contentType, contentType);
      assert.equal(normalized.extension, extension);
      assert.equal(normalized.fileName, originalname);
      assert.equal(normalized.sizeBytes, buffer.byteLength);
      assert.equal(
        normalized.hash,
        createHash('sha256').update(buffer).digest('hex'),
      );
      assert.equal(detectVerificationMaterialContentType(buffer), contentType);
    }
  });

  it('uses an optional display name and rejects path-like names', () => {
    const normalized = normalizeVerificationMaterialUpload(
      {
        originalname: 'scan.pdf',
        mimetype: 'application/pdf',
        size: pdfBuffer.byteLength,
        buffer: pdfBuffer,
      },
      { displayName: '营业执照' },
    );
    assert.equal(normalized.fileName, '营业执照');
    assert.equal(normalized.extension, 'pdf');

    assert.throws(
      () =>
        normalizeVerificationMaterialUpload({
          originalname: '../license.png',
          mimetype: 'image/png',
          buffer: pngBuffer,
        }),
      BadRequestException,
    );
    assert.throws(
      () =>
        normalizeVerificationMaterialUpload(
          {
            originalname: 'license.png',
            mimetype: 'image/png',
            buffer: pngBuffer,
          },
          { displayName: 'bad\u0000name' },
        ),
      BadRequestException,
    );
  });

  it('rejects missing, unsupported, mismatched, and oversized files', () => {
    assert.throws(
      () => normalizeVerificationMaterialUpload(undefined),
      BadRequestException,
    );
    assert.throws(
      () =>
        normalizeVerificationMaterialUpload({
          originalname: 'license.svg',
          mimetype: 'image/svg+xml',
          buffer: Buffer.from('<svg></svg>'),
        }),
      BadRequestException,
    );
    assert.throws(
      () =>
        normalizeVerificationMaterialUpload({
          originalname: 'license.png',
          mimetype: 'image/jpeg',
          buffer: pngBuffer,
        }),
      BadRequestException,
    );
    assert.throws(
      () =>
        normalizeVerificationMaterialUpload({
          originalname: 'license.pdf',
          mimetype: 'image/png',
          buffer: pngBuffer,
        }),
      BadRequestException,
    );
    assert.throws(
      () =>
        normalizeVerificationMaterialUpload(
          {
            originalname: 'license.png',
            mimetype: 'image/png',
            size: pngBuffer.byteLength,
            buffer: pngBuffer,
          },
          { maxBytes: pngBuffer.byteLength - 1 },
        ),
      (error: unknown) =>
        error instanceof PayloadTooLargeException &&
        error.getStatus() === 413,
    );
  });

  it('rejects path traversal and malformed object keys', () => {
    assert.equal(
      assertSafeMaterialObjectKey(
        'verification/app-a/tenant-a/material.png',
      ),
      'verification/app-a/tenant-a/material.png',
    );
    for (const key of [
      '',
      '../secret.pdf',
      'verification/../../secret.pdf',
      '/etc/passwd',
      'verification\\app-a\\material.pdf',
      'verification//app-a/material.pdf',
      'verification/./app-a/material.pdf',
      'verification/app-a/bad\u0000name.pdf',
    ]) {
      assert.throws(
        () => assertSafeMaterialObjectKey(key),
        BadRequestException,
        key,
      );
    }
  });

  it('binds object keys to the verification app and tenant structure', () => {
    const objectKey = buildVerificationMaterialObjectKey({
      prefix: 'assets',
      appId: 'app-a',
      tenantId: 'tenant-a',
      extension: 'pdf',
      id: '11111111-1111-4111-8111-111111111111',
    });
    assert.equal(
      objectKey,
      'assets/verification/app-a/tenant-a/11111111-1111-4111-8111-111111111111.pdf',
    );
    assert.equal(
      assertVerificationMaterialKeyScope(objectKey, {
        appId: 'app-a',
        tenantId: 'tenant-a',
      }),
      objectKey,
    );
    assert.equal(
      assertVerificationMaterialKeyScope('verification/app-a/tenant-a/scan.pdf', {
        appId: 'app-a',
        tenantId: 'tenant-a',
      }),
      'verification/app-a/tenant-a/scan.pdf',
    );
    const nestedPrefixKey = buildVerificationMaterialObjectKey({
      prefix: 'assets/verification',
      appId: 'app-a',
      tenantId: 'tenant-a',
      extension: 'png',
      id: '22222222-2222-4222-8222-222222222222',
    });
    assert.equal(
      assertVerificationMaterialKeyScope(nestedPrefixKey, {
        appId: 'app-a',
        tenantId: 'tenant-a',
      }),
      nestedPrefixKey,
    );
  });

  it('rejects object keys without a verification marker or with the wrong hierarchy', () => {
    for (const key of [
      'legacy/tenant-a/scan.pdf',
      'assets/app-a/tenant-a/scan.pdf',
      'verification/app-a',
      'verification/app-a/tenant-a',
      'verification/app-a/scan.pdf',
      'verification/app-a/tenant-a/nested/scan.pdf',
      'assets/verification/app-a/tenant-a/scan.pdf/extra',
      'assets/app-a/tenant-a/scan.pdf/verification',
    ]) {
      assert.throws(
        () =>
          assertVerificationMaterialKeyScope(key, {
            appId: 'app-a',
            tenantId: 'tenant-a',
          }),
        (error: unknown) =>
          error instanceof BadRequestException &&
          error.getResponse() !== undefined,
        key,
      );
    }
  });

  it('rejects verification object keys that belong to another app or tenant', () => {
    assert.throws(
      () =>
        assertVerificationMaterialKeyScope(
          'assets/verification/app-a/tenant-b/scan.pdf',
          { appId: 'app-a', tenantId: 'tenant-a' },
        ),
      ForbiddenException,
    );
    assert.throws(
      () =>
        assertVerificationMaterialKeyScope(
          'assets/verification/app-b/tenant-a/scan.pdf',
          { appId: 'app-a', tenantId: 'tenant-a' },
        ),
      ForbiddenException,
    );
    assert.throws(
      () =>
        assertVerificationMaterialKeyScope(
          'verification/app-b/tenant-a/scan.pdf',
          { appId: 'app-a', tenantId: 'tenant-a' },
        ),
      ForbiddenException,
    );
  });

  it('builds safe download names and content-disposition headers', () => {
    assert.equal(
      buildVerificationMaterialDownloadName(
        '营业执照',
        'application/pdf',
      ),
      '营业执照.pdf',
    );
    assert.equal(
      buildVerificationMaterialDownloadName(
        'license.jpeg',
        'image/jpeg',
      ),
      'license.jpeg',
    );
    const disposition = buildMaterialContentDisposition(
      'inline',
      'bad"\r\nX-Test: 1.pdf',
    );
    assert.match(disposition, /^inline;/);
    assert.doesNotMatch(disposition, /[\r\n]/);
    const unicodeDisposition = buildMaterialContentDisposition(
      'attachment',
      `${'证'.repeat(120)}😀\ud800.pdf`,
    );
    assert.match(unicodeDisposition, /filename\*=UTF-8''/);
  });
});

describe('VerificationMaterialStorageService', () => {
  const mediaRecord = {
    id: 'media-config',
    purpose: 'media',
    enabled: true,
    endpoint: 'minio:9000',
    region: 'us-east-1',
    bucket: 'openmole-media',
    prefix: 'assets',
    useSsl: false,
    pathStyle: true,
    accessKeyRef: 'MINIO_ACCESS_KEY',
    secretKeyRef: 'MINIO_SECRET_KEY',
    allowPrivateNetwork: true,
  };

  function createStorageHarness(options: {
    record?: typeof mediaRecord | null;
    env?: Record<string, string>;
    responseBody?: Buffer;
    getStatus?: number;
    putStatus?: number;
  } = {}) {
    const calls: Record<string, unknown> = {};
    const client: VerificationStorageClient = {
      ensureBucket: async (config, timeoutMs) => {
        calls.ensureBucket = { config, timeoutMs };
        return { created: false, statusCode: 200 };
      },
      putObject: async (config, objectKey, body, contentType, timeoutMs) => {
        calls.putObject = {
          config,
          objectKey,
          body,
          contentType,
          timeoutMs,
        };
        return {
          statusCode: options.putStatus ?? 200,
          headers: {},
          body: Buffer.alloc(0),
        };
      },
      getObject: async (config, objectKey, timeoutMs, maxResponseBytes) => {
        calls.getObject = {
          config,
          objectKey,
          timeoutMs,
          maxResponseBytes,
        };
        return {
          statusCode: options.getStatus ?? 200,
          headers: { 'content-type': 'image/png' },
          body: options.responseBody ?? pngBuffer,
        };
      },
      deleteObject: async (config, objectKey, timeoutMs) => {
        calls.deleteObject = { config, objectKey, timeoutMs };
        return { statusCode: 204, headers: {}, body: Buffer.alloc(0) };
      },
    };
    const env = options.env ?? {
      MINIO_ACCESS_KEY: 'test-access',
      MINIO_SECRET_KEY: 'test-secret',
      STORAGE_ALLOWED_PRIVATE_HOSTS: 'minio',
    };
    const prisma = {
      objectStorageConfiguration: {
        findUnique: async (args: unknown) => {
          calls.findUnique = args;
          return options.record === undefined ? mediaRecord : options.record;
        },
      },
    };
    const config = {
      get: (key: string) => env[key],
    };
    return {
      calls,
      client,
      service: new VerificationMaterialStorageService(
        prisma as never,
        config as never,
        client,
      ),
    };
  }

  it('uses the current media object storage configuration and opaque object keys', async () => {
    const harness = createStorageHarness({
      env: {
        MINIO_ACCESS_KEY: 'test-access',
        MINIO_SECRET_KEY: 'test-secret',
        STORAGE_ALLOWED_PRIVATE_HOSTS: 'minio',
      },
    });
    const normalized = normalizeVerificationMaterialUpload({
      originalname: '营业执照.pdf',
      mimetype: 'application/pdf',
      size: pdfBuffer.byteLength,
      buffer: pdfBuffer,
    });
    const stored = await harness.service.upload({
      appId: 'app-a',
      tenantId: 'tenant-a',
      file: normalized,
    });

    assert.deepEqual(harness.calls.findUnique, {
      where: { purpose: 'media' },
    });
    assert.match(
      stored.objectKey,
      /^assets\/verification\/app-a\/tenant-a\/[0-9a-f-]{36}\.pdf$/,
    );
    assert.equal(stored.bucket, 'openmole-media');
    const put = harness.calls.putObject as {
      config: Record<string, unknown>;
      contentType: string;
      body: Buffer;
    };
    assert.equal(put.config.endpoint, 'minio:9000');
    assert.equal(put.config.bucket, 'openmole-media');
    assert.equal(put.config.accessKey, 'test-access');
    assert.equal(put.config.secretKey, 'test-secret');
    assert.equal(put.contentType, 'application/pdf');
    assert.equal(put.body, pdfBuffer);
  });

  it('rejects disabled media storage and falls back to MinIO env configuration', async () => {
    const disabled = createStorageHarness({
      record: { ...mediaRecord, enabled: false },
      env: {
        MINIO_ACCESS_KEY: 'test-access',
        MINIO_SECRET_KEY: 'test-secret',
      },
    });
    await assert.rejects(
      () =>
        disabled.service.upload({
          appId: 'app-a',
          tenantId: 'tenant-a',
          file: normalizeVerificationMaterialUpload({
            originalname: 'license.png',
            mimetype: 'image/png',
            buffer: pngBuffer,
          }),
        }),
      ServiceUnavailableException,
    );
    assert.equal(disabled.calls.putObject, undefined);

    const fallback = createStorageHarness({
      record: null,
      env: {
        MINIO_ENDPOINT: 'localhost',
        MINIO_PORT: '9000',
        MINIO_BUCKET: 'env-media',
        MINIO_ACCESS_KEY: 'env-access',
        MINIO_SECRET_KEY: 'env-secret',
      },
    });
    const stored = await fallback.service.upload({
      appId: 'app-a',
      tenantId: 'tenant-a',
      file: normalizeVerificationMaterialUpload({
        originalname: 'license.png',
        mimetype: 'image/png',
        buffer: pngBuffer,
      }),
    });
    assert.match(
      stored.objectKey,
      /^verification\/app-a\/tenant-a\/[0-9a-f-]{36}\.png$/,
    );
    const put = fallback.calls.putObject as {
      config: Record<string, unknown>;
    };
    assert.equal(put.config.endpoint, 'localhost:9000');
    assert.equal(put.config.bucket, 'env-media');
  });

  it('reads and deletes stored objects with bounded responses', async () => {
    const harness = createStorageHarness();
    const read = await harness.service.read(
      'verification/app-a/tenant-a/material.png',
    );
    assert.equal(read.body, pngBuffer);
    const get = harness.calls.getObject as {
      maxResponseBytes: number;
    };
    assert.equal(get.maxResponseBytes, VERIFICATION_MATERIAL_MAX_BYTES);
    assert.equal(
      await harness.service.delete(
        'verification/app-a/tenant-a/material.png',
      ),
      true,
    );

    const missing = createStorageHarness({ getStatus: 404 });
    await assert.rejects(
      () => missing.service.read('verification/app-a/tenant-a/missing.png'),
      NotFoundException,
    );
    const failed = createStorageHarness({ getStatus: 500 });
    await assert.rejects(
      () => failed.service.read('verification/app-a/tenant-a/failed.png'),
      ServiceUnavailableException,
    );
  });

  it('removes a partially written object when storage rejects the upload', async () => {
    const harness = createStorageHarness({ putStatus: 500 });
    await assert.rejects(
      () =>
        harness.service.upload({
          appId: 'app-a',
          tenantId: 'tenant-a',
          file: normalizeVerificationMaterialUpload({
            originalname: 'license.png',
            mimetype: 'image/png',
            buffer: pngBuffer,
          }),
        }),
      ServiceUnavailableException,
    );
    const put = harness.calls.putObject as { objectKey: string };
    const deleted = harness.calls.deleteObject as { objectKey: string };
    assert.equal(deleted.objectKey, put.objectKey);
  });
});

describe('VerificationService material lifecycle', () => {
  function storageMock(options: {
    objectKey?: string;
    body?: Buffer;
  } = {}) {
    const calls: Record<string, unknown> = {};
    return {
      calls,
      storage: {
        upload: async (input: unknown) => {
          calls.upload = input;
          return {
            bucket: 'openmole-media',
            objectKey:
              options.objectKey ??
              'verification/app-a/tenant-a/generated.pdf',
          };
        },
        read: async (objectKey: string) => {
          calls.read = objectKey;
          return { body: options.body ?? pdfBuffer };
        },
        delete: async (objectKey: string) => {
          calls.delete = objectKey;
          return true;
        },
      },
    };
  }

  it('uploads material for the current tenant and writes a safe audit summary', async () => {
    const auditWrites: Array<Record<string, unknown>> = [];
    const storage = storageMock();
    const service = new VerificationService(
      {
        tenant: {
          findUnique: async () => ({
            id: 'tenant-a',
            appId: 'app-a',
            name: 'Tenant A',
            status: 'active',
            deletedAt: null,
          }),
        },
      } as never,
      {
        write: async (data: Record<string, unknown>) => {
          auditWrites.push(data);
        },
      } as never,
      storage.storage as never,
    );
    const result = await service.uploadMaterial(
      {
        originalname: 'license.pdf',
        mimetype: 'application/pdf',
        size: pdfBuffer.byteLength,
        buffer: pdfBuffer,
      },
      { name: '营业执照' },
      { sub: 'tenant-user' },
      tenantContext,
    );

    assert.deepEqual(result, {
      name: '营业执照',
      objectKey: 'verification/app-a/tenant-a/generated.pdf',
      contentType: 'application/pdf',
      sizeBytes: pdfBuffer.byteLength,
      hash: createHash('sha256').update(pdfBuffer).digest('hex'),
    });
    assert.equal(auditWrites[0]?.action, 'tenant.verification.material.upload');
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        auditWrites[0]?.after as Record<string, unknown>,
        'objectKey',
      ),
      false,
    );
  });

  it('enforces app and tenant scope for uploads and rolls back on audit failure', async () => {
    const storage = storageMock();
    const prisma = {
      tenant: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === 'tenant-b'
            ? {
                id: 'tenant-b',
                appId: 'app-b',
                name: 'Tenant B',
                status: 'active',
                deletedAt: null,
              }
            : {
                id: 'tenant-a',
                appId: 'app-a',
                name: 'Tenant A',
                status: 'active',
                deletedAt: null,
              },
      },
    };
    const service = new VerificationService(
      prisma as never,
      undefined,
      storage.storage as never,
    );
    await assert.rejects(
      () =>
        service.uploadMaterial(
          {
            originalname: 'license.pdf',
            mimetype: 'application/pdf',
            buffer: pdfBuffer,
          },
          { tenantId: 'tenant-b' },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      ForbiddenException,
    );
    assert.equal(storage.calls.upload, undefined);

    await assert.rejects(
      () =>
        service.uploadMaterial(
          {
            originalname: 'license.pdf',
            mimetype: 'application/pdf',
            buffer: pdfBuffer,
          },
          { tenantId: 'tenant-b' },
          { sub: 'app-admin' },
          appScopeContext,
        ),
      ForbiddenException,
    );

    const rollbackStorage = storageMock();
    const failingAuditService = new VerificationService(
      prisma as never,
      {
        write: async () => {
          throw new Error('audit unavailable');
        },
      } as never,
      rollbackStorage.storage as never,
    );
    await assert.rejects(
      () =>
        failingAuditService.uploadMaterial(
          {
            originalname: 'license.pdf',
            mimetype: 'application/pdf',
            buffer: pdfBuffer,
          },
          {},
          { sub: 'tenant-user' },
          tenantContext,
        ),
      /audit unavailable/,
    );
    assert.equal(
      rollbackStorage.calls.delete,
      'verification/app-a/tenant-a/generated.pdf',
    );
  });

  it('serves material content only within the current scope with sniffed types', async () => {
    const storage = storageMock({ body: pdfBuffer });
    const prisma = {
      tenantVerification: {
        findUnique: async () =>
          verificationRecord({
            materials: [
              {
                name: '营业执照',
                objectKey: 'verification/app-a/tenant-a/file.pdf',
                contentType: 'application/pdf',
                sizeBytes: pdfBuffer.byteLength,
              },
            ],
          }),
      },
    };
    const service = new VerificationService(
      prisma as never,
      undefined,
      storage.storage as never,
    );
    const content = await service.getMaterialContent(
      'verification-1',
      0,
      tenantContext,
    );
    assert.equal(content.contentType, 'application/pdf');
    assert.match(content.disposition, /^attachment;/);
    assert.equal(content.fileName, '营业执照.pdf');
    assert.equal(content.body, pdfBuffer);

    const imageService = new VerificationService(
      prisma as never,
      undefined,
      storageMock({ body: pngBuffer }).storage as never,
    );
    const image = await imageService.getMaterialContent(
      'verification-1',
      0,
      tenantContext,
    );
    assert.equal(image.contentType, 'image/png');
    assert.match(image.disposition, /^inline;/);
  });

  it('rejects cross-app, cross-tenant, out-of-range, and traversal reads', async () => {
    const storage = storageMock();
    const serviceFor = (row: ReturnType<typeof verificationRecord>) =>
      new VerificationService(
        {
          tenantVerification: { findUnique: async () => row },
        } as never,
        undefined,
        storage.storage as never,
      );

    const crossTenant = serviceFor(
      verificationRecord({
        tenantId: 'tenant-b',
        materials: [
          {
            name: 'scan.pdf',
            objectKey: 'verification/app-a/tenant-b/scan.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => crossTenant.getMaterialContent('verification-1', 0, tenantContext),
      ForbiddenException,
    );

    const crossApp = serviceFor(
      verificationRecord({
        appId: 'app-b',
        materials: [
          {
            name: 'scan.pdf',
            objectKey: 'verification/app-b/tenant-a/scan.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => crossApp.getMaterialContent('verification-1', 0, appScopeContext),
      ForbiddenException,
    );
    await assert.rejects(
      () =>
        crossApp.getMaterialContent(
          'verification-1',
          0,
          { ...platformContext, tenantId: 'tenant-a' },
        ),
      ForbiddenException,
    );
    assert.equal(storage.calls.read, undefined);

    const traversal = serviceFor(
      verificationRecord({
        materials: [{ name: 'bad', objectKey: '../secret.pdf' }],
      }),
    );
    await assert.rejects(
      () => traversal.getMaterialContent('verification-1', 0, tenantContext),
      BadRequestException,
    );

    const unscoped = serviceFor(
      verificationRecord({
        materials: [
          {
            name: 'other business object',
            objectKey: 'assets/tenant-a/other.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => unscoped.getMaterialContent('verification-1', 0, tenantContext),
      BadRequestException,
    );

    const wrongHierarchy = serviceFor(
      verificationRecord({
        materials: [
          {
            name: 'nested',
            objectKey: 'verification/app-a/tenant-a/nested/scan.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => wrongHierarchy.getMaterialContent('verification-1', 0, tenantContext),
      BadRequestException,
    );
    assert.equal(storage.calls.read, undefined);

    const wrongOwner = serviceFor(
      verificationRecord({
        materials: [
          {
            name: 'other',
            objectKey: 'verification/app-a/tenant-b/other.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => wrongOwner.getMaterialContent('verification-1', 0, tenantContext),
      ForbiddenException,
    );

    const valid = serviceFor(
      verificationRecord({
        materials: [
          {
            name: 'scan.pdf',
            objectKey: 'verification/app-a/tenant-a/scan.pdf',
          },
        ],
      }),
    );
    await assert.rejects(
      () => valid.getMaterialContent('verification-1', 1, tenantContext),
      NotFoundException,
    );
    await assert.rejects(
      () => valid.getMaterialContent('verification-1', 1.5, tenantContext),
      BadRequestException,
    );
    assert.equal(storage.calls.read, undefined);

    const htmlStorage = storageMock({
      body: Buffer.from('<html><script>alert(1)</script></html>'),
    });
    const htmlService = new VerificationService(
      {
        tenantVerification: {
          findUnique: async () =>
            verificationRecord({
              materials: [
                {
                  name: 'fake.pdf',
                  objectKey: 'verification/app-a/tenant-a/fake.pdf',
                },
              ],
            }),
        },
      } as never,
      undefined,
      htmlStorage.storage as never,
    );
    await assert.rejects(
      () => htmlService.getMaterialContent('verification-1', 0, tenantContext),
      UnsupportedMediaTypeException,
    );

    const superAdminService = serviceFor(
      verificationRecord({
        appId: 'app-b',
        tenantId: 'tenant-b',
        materials: [
          {
            name: 'scan.pdf',
            objectKey: 'verification/app-b/tenant-b/scan.pdf',
          },
        ],
      }),
    );
    const allowed = await superAdminService.getMaterialContent(
      'verification-1',
      0,
      superAdminContext,
    );
    assert.equal(allowed.contentType, 'application/pdf');
  });

  it('keeps optional material metadata compatible while enforcing scoped object keys', async () => {
    const createdData: Array<Record<string, unknown>> = [];
    const prisma = {
      tenant: {
        findUnique: async () => ({
          id: 'tenant-a',
          appId: 'app-a',
          name: 'Tenant A',
          status: 'active',
          deletedAt: null,
        }),
      },
      tenantVerification: {
        findFirst: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          createdData.push(data);
          return verificationRecord(data);
        },
        findUnique: async () =>
          verificationRecord({
            materials: [
              {
                name: 'minimal',
                objectKey: 'verification/app-a/tenant-a/minimal.pdf',
              },
            ],
          }),
        update: async ({ data }: { data: Record<string, unknown> }) => {
          createdData.push(data);
          return verificationRecord({
            materials: data.materials as never,
          });
        },
      },
    };
    const service = new VerificationService(prisma as never);
    const result = await service.submit(
      {
        legalName: 'Example Company',
        materials: [
          {
            name: 'minimal',
            objectKey: 'verification/app-a/tenant-a/minimal.pdf',
          },
          {
            name: 'uploaded',
            objectKey: 'verification/app-a/tenant-a/upload.png',
            contentType: 'image/png',
            sizeBytes: 123,
            hash: 'abc123',
          },
        ],
      },
      { sub: 'tenant-user' },
      tenantContext,
    );
    assert.equal(result.status, 'pending');
    assert.deepEqual(createdData[0]?.materials, [
      {
        name: 'minimal',
        objectKey: 'verification/app-a/tenant-a/minimal.pdf',
        contentType: null,
        sizeBytes: null,
      },
      {
        name: 'uploaded',
        objectKey: 'verification/app-a/tenant-a/upload.png',
        contentType: 'image/png',
        sizeBytes: 123,
        hash: 'abc123',
      },
    ]);

    await assert.rejects(
      () =>
        service.submit(
          {
            legalName: 'Example Company',
            materials: [
              { name: 'bad', objectKey: '../secret.pdf' },
            ],
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
    await assert.rejects(
      () =>
        service.submit(
          {
            legalName: 'Example Company',
            materials: [
              {
                name: 'unscoped',
                objectKey: 'legacy/tenant-a/license.pdf',
              },
            ],
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
    await assert.rejects(
      () =>
        service.submit(
          {
            legalName: 'Example Company',
            materials: [
              {
                name: 'wrong hierarchy',
                objectKey: 'verification/app-a/tenant-a/nested/license.pdf',
              },
            ],
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
    await assert.rejects(
      () =>
        service.submit(
          {
            legalName: 'Example Company',
            materials: [
              {
                name: 'other tenant',
                objectKey: 'verification/app-a/tenant-b/secret.pdf',
              },
            ],
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      ForbiddenException,
    );

    const updated = await service.update(
      'verification-1',
      {
        materials: [
          {
            name: '补充材料',
            objectKey: 'verification/app-a/tenant-a/new.pdf',
            contentType: 'application/pdf',
            sizeBytes: pdfBuffer.byteLength,
          },
        ],
      },
      { sub: 'tenant-user' },
      tenantContext,
    );
    assert.equal(updated.status, 'pending');
    await assert.rejects(
      () =>
        service.update(
          'verification-1',
          {
            materials: [
              {
                name: 'other tenant',
                objectKey: 'verification/app-a/tenant-b/secret.pdf',
              },
            ],
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      ForbiddenException,
    );
  });
});
