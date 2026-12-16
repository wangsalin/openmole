import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sanitizeAuditRecord } from '../../common/audit-sanitizer';
import { buildPagination } from '../../common/prisma-list';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ListObjectStorageHistoryDto,
  UpsertObjectStorageConfigurationDto,
} from './dto/object-storage.dto';
import {
  checkObjectStorageConnection,
  ObjectStorageConnectionConfig,
} from './object-storage-client';

const STORAGE_PURPOSES = new Set(['media', 'backup']);
const CREDENTIAL_REF_PATTERN =
  /^(?:MINIO|S3|AWS|STORAGE)_[A-Z0-9_]{1,56}$/;

export interface ObjectStorageTransferSnapshot {
  provider: string;
  displayName: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  useSsl: boolean;
  pathStyle: boolean;
  accessKeyRef: string;
  secretKeyRef: string;
  allowPrivateNetwork: boolean;
}

export interface ObjectStorageTransferTarget {
  config: ObjectStorageConnectionConfig;
  snapshot: ObjectStorageTransferSnapshot;
}

@Injectable()
export class ObjectStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantContext: TenantContext) {
    this.assertSuperAdmin(tenantContext);
    const records = await this.prisma.objectStorageConfiguration.findMany({
      orderBy: { purpose: 'asc' },
    });
    return {
      items: records.map((record) => this.toPublicConfiguration(record)),
      allowedPrivateHosts: this.allowedPrivateHosts(),
    };
  }

  async resolveTransferTarget(
    purpose: string,
    snapshot?: unknown,
  ): Promise<ObjectStorageTransferTarget> {
    const normalizedPurpose = this.normalizePurpose(purpose);
    if (snapshot !== undefined && snapshot !== null) {
      return this.resolveTransferSnapshot(snapshot);
    }
    const record =
      await this.prisma.objectStorageConfiguration.findUnique({
        where: { purpose: normalizedPurpose },
      });
    if (!record?.enabled) {
      throw new BadRequestException(
        `Object storage configuration "${normalizedPurpose}" is not enabled`,
      );
    }
    return this.transferTarget(record);
  }

  async upsert(
    purpose: string,
    body: UpsertObjectStorageConfigurationDto,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const normalizedPurpose = this.normalizePurpose(purpose);
    const normalized = this.normalizeInput(body);
    const before =
      await this.prisma.objectStorageConfiguration.findUnique({
        where: { purpose: normalizedPurpose },
      });

    if (normalized.enabled) {
      this.resolveCredential(normalized.accessKeyRef);
      this.resolveCredential(normalized.secretKeyRef);
    }

    const record = await this.prisma.objectStorageConfiguration.upsert({
      where: { purpose: normalizedPurpose },
      update: {
        ...normalized,
        updatedBy: tenantContext.userId,
      },
      create: {
        purpose: normalizedPurpose,
        ...normalized,
        createdBy: tenantContext.userId,
        updatedBy: tenantContext.userId,
      },
    });
    await this.audit.write({
      userId: tenantContext.userId,
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
      action: 'system.storage.config.update',
      resource: 'object-storage',
      resourceId: record.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      before: before ? this.auditSnapshot(before) : null,
      after: this.auditSnapshot(record),
    });
    return this.toPublicConfiguration(record);
  }

  async test(
    purpose: string,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const normalizedPurpose = this.normalizePurpose(purpose);
    const record =
      await this.prisma.objectStorageConfiguration.findUnique({
        where: { purpose: normalizedPurpose },
      });
    if (!record) {
      throw new BadRequestException(
        `Object storage configuration "${normalizedPurpose}" does not exist`,
      );
    }

    const result = await checkObjectStorageConnection({
      endpoint: record.endpoint,
      region: record.region,
      bucket: record.bucket,
      useSsl: record.useSsl,
      pathStyle: record.pathStyle,
      accessKey: this.resolveCredential(record.accessKeyRef),
      secretKey: this.resolveCredential(record.secretKeyRef),
      allowPrivateNetwork: record.allowPrivateNetwork,
      allowedPrivateHosts: this.allowedPrivateHosts(),
    });
    const checkedAt = new Date();
    const updated = await this.prisma.objectStorageConfiguration.update({
      where: { id: record.id },
      data: {
        lastCheckedAt: checkedAt,
        lastCheckStatus: result.ok ? 'passed' : 'failed',
        lastCheckMessage: result.message,
        lastCheckLatencyMs: result.latencyMs,
        updatedBy: tenantContext.userId,
      },
    });
    await this.audit.write({
      userId: tenantContext.userId,
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
      action: 'system.storage.connection.test',
      resource: 'object-storage',
      resourceId: record.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      after: {
        purpose: record.purpose,
        ok: result.ok,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        message: result.message,
      },
    });
    return {
      ...result,
      checkedAt: checkedAt.toISOString(),
      configuration: this.toPublicConfiguration(updated),
    };
  }

  async history(
    query: ListObjectStorageHistoryDto,
    tenantContext: TenantContext,
  ) {
    this.assertSuperAdmin(tenantContext);
    const { skip, take } = buildPagination(query);
    const where = {
      resource: 'object-storage',
      ...(query.purpose
        ? {
            OR: [
              { resourceId: { contains: query.purpose } },
              { after: { path: ['purpose'], equals: query.purpose } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          action: true,
          userId: true,
          before: true,
          after: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return {
      items: items.map((item) => sanitizeAuditRecord(item)),
      page: Math.floor(skip / take) + 1,
      pageSize: take,
      total,
      hasMore: skip + items.length < total,
    };
  }

  private normalizeInput(
    input: UpsertObjectStorageConfigurationDto,
  ) {
    if (input.accessKeyRef === input.secretKeyRef) {
      throw new BadRequestException(
        'Access-key and secret-key references must be different',
      );
    }
    const rawPrefix = (input.prefix ?? '').trim();
    let prefixStart = 0;
    let prefixEnd = rawPrefix.length;
    while (
      prefixStart < prefixEnd &&
      rawPrefix.charCodeAt(prefixStart) === 47
    ) {
      prefixStart += 1;
    }
    while (
      prefixEnd > prefixStart &&
      rawPrefix.charCodeAt(prefixEnd - 1) === 47
    ) {
      prefixEnd -= 1;
    }
    const prefix = rawPrefix.slice(prefixStart, prefixEnd);
    if (
      prefix
        .split('/')
        .some(
          (segment) =>
            !segment ||
            segment === '.' ||
            segment === '..' ||
            segment.includes('\\') ||
            [...segment].some((character) => character.charCodeAt(0) < 32),
        )
    ) {
      throw new BadRequestException(
        'Object storage prefix contains an unsafe path segment',
      );
    }
    return {
      provider: input.provider ?? 's3',
      displayName: input.displayName.trim(),
      endpoint: input.endpoint.trim().toLowerCase(),
      region: input.region.trim(),
      bucket: input.bucket.trim().toLowerCase(),
      prefix,
      useSsl: input.useSsl,
      pathStyle: input.pathStyle,
      accessKeyRef: input.accessKeyRef.trim(),
      secretKeyRef: input.secretKeyRef.trim(),
      allowPrivateNetwork: input.allowPrivateNetwork,
      enabled: input.enabled,
    };
  }

  private transferTarget(record: {
    provider: string;
    displayName: string;
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    useSsl: boolean;
    pathStyle: boolean;
    accessKeyRef: string;
    secretKeyRef: string;
    allowPrivateNetwork: boolean;
  }): ObjectStorageTransferTarget {
    const snapshot: ObjectStorageTransferSnapshot = {
      provider: record.provider,
      displayName: record.displayName,
      endpoint: record.endpoint,
      region: record.region,
      bucket: record.bucket,
      prefix: record.prefix,
      useSsl: record.useSsl,
      pathStyle: record.pathStyle,
      accessKeyRef: record.accessKeyRef,
      secretKeyRef: record.secretKeyRef,
      allowPrivateNetwork: record.allowPrivateNetwork,
    };
    return {
      snapshot,
      config: {
        endpoint: snapshot.endpoint,
        region: snapshot.region,
        bucket: snapshot.bucket,
        useSsl: snapshot.useSsl,
        pathStyle: snapshot.pathStyle,
        accessKey: this.resolveCredential(snapshot.accessKeyRef),
        secretKey: this.resolveCredential(snapshot.secretKeyRef),
        allowPrivateNetwork: snapshot.allowPrivateNetwork,
        allowedPrivateHosts: this.allowedPrivateHosts(),
      },
    };
  }

  private resolveTransferSnapshot(snapshot: unknown) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new BadRequestException(
        'Remote backup storage snapshot is invalid',
      );
    }
    const value = snapshot as Record<string, unknown>;
    const stringFields = [
      'provider',
      'displayName',
      'endpoint',
      'region',
      'bucket',
      'prefix',
      'accessKeyRef',
      'secretKeyRef',
    ] as const;
    if (
      stringFields.some(
        (field) => typeof value[field] !== 'string',
      ) ||
      typeof value.useSsl !== 'boolean' ||
      typeof value.pathStyle !== 'boolean' ||
      typeof value.allowPrivateNetwork !== 'boolean'
    ) {
      throw new BadRequestException(
        'Remote backup storage snapshot is invalid',
      );
    }
    return this.transferTarget({
      provider: value.provider as string,
      displayName: value.displayName as string,
      endpoint: value.endpoint as string,
      region: value.region as string,
      bucket: value.bucket as string,
      prefix: value.prefix as string,
      useSsl: value.useSsl,
      pathStyle: value.pathStyle,
      accessKeyRef: value.accessKeyRef as string,
      secretKeyRef: value.secretKeyRef as string,
      allowPrivateNetwork: value.allowPrivateNetwork,
    });
  }

  private toPublicConfiguration(
    record: {
      id: string;
      purpose: string;
      provider: string;
      displayName: string;
      endpoint: string;
      region: string;
      bucket: string;
      prefix: string;
      useSsl: boolean;
      pathStyle: boolean;
      accessKeyRef: string;
      secretKeyRef: string;
      allowPrivateNetwork: boolean;
      enabled: boolean;
      lastCheckedAt: Date | null;
      lastCheckStatus: string | null;
      lastCheckMessage: string | null;
      lastCheckLatencyMs: number | null;
      createdBy: string | null;
      updatedBy: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
  ) {
    return {
      ...record,
      accessKeyConfigured: Boolean(
        this.config.get<string>(record.accessKeyRef)?.trim(),
      ),
      secretKeyConfigured: Boolean(
        this.config.get<string>(record.secretKeyRef)?.trim(),
      ),
    };
  }

  private auditSnapshot(record: {
    purpose: string;
    provider: string;
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    useSsl: boolean;
    pathStyle: boolean;
    accessKeyRef: string;
    secretKeyRef: string;
    allowPrivateNetwork: boolean;
    enabled: boolean;
  }) {
    return {
      purpose: record.purpose,
      provider: record.provider,
      endpoint: record.endpoint,
      region: record.region,
      bucket: record.bucket,
      prefix: record.prefix,
      useSsl: record.useSsl,
      pathStyle: record.pathStyle,
      accessKeyRef: record.accessKeyRef,
      secretKeyRef: record.secretKeyRef,
      allowPrivateNetwork: record.allowPrivateNetwork,
      enabled: record.enabled,
    };
  }

  private resolveCredential(reference: string) {
    if (!CREDENTIAL_REF_PATTERN.test(reference)) {
      throw new BadRequestException(
        `Credential reference "${reference}" is not allowed`,
      );
    }
    const value = this.config.get<string>(reference)?.trim();
    if (!value) {
      throw new BadRequestException(
        `Credential reference "${reference}" is not configured`,
      );
    }
    return value;
  }

  private allowedPrivateHosts() {
    return (
      this.config.get<string>('STORAGE_ALLOWED_PRIVATE_HOSTS') ?? ''
    )
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean);
  }

  private normalizePurpose(purpose: string) {
    if (!STORAGE_PURPOSES.has(purpose)) {
      throw new BadRequestException(
        'Object storage purpose must be "media" or "backup"',
      );
    }
    return purpose;
  }

  private assertSuperAdmin(tenantContext: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        'Only platform super administrators can manage object storage',
      );
    }
  }
}
