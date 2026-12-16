import {
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  deleteObjectStorageObject,
  ensureObjectStorageBucket,
  getObjectStorageObject,
  putObjectStorageObject,
  type ObjectStorageConnectionConfig,
} from '../system/object-storage-client';
import {
  VERIFICATION_MATERIAL_MAX_BYTES,
  buildVerificationMaterialObjectKey,
  type NormalizedVerificationMaterialUpload,
} from './verification-material';

const CREDENTIAL_REF_PATTERN =
  /^(?:MINIO|S3|AWS|STORAGE)_[A-Z0-9_]{1,56}$/;

export interface VerificationStorageClient {
  ensureBucket: typeof ensureObjectStorageBucket;
  putObject: typeof putObjectStorageObject;
  getObject: typeof getObjectStorageObject;
  deleteObject: typeof deleteObjectStorageObject;
}

const defaultVerificationStorageClient: VerificationStorageClient = {
  ensureBucket: ensureObjectStorageBucket,
  putObject: putObjectStorageObject,
  getObject: getObjectStorageObject,
  deleteObject: deleteObjectStorageObject,
};

interface ResolvedVerificationStorage {
  config: ObjectStorageConnectionConfig;
  prefix: string;
  timeoutMs: number;
}

@Injectable()
export class VerificationMaterialStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly client?: VerificationStorageClient,
  ) {}

  async upload(input: {
    appId: string;
    tenantId: string;
    file: NormalizedVerificationMaterialUpload;
  }) {
    const storage = await this.resolveStorage();
    const objectKey = buildVerificationMaterialObjectKey({
      prefix: storage.prefix,
      appId: input.appId,
      tenantId: input.tenantId,
      extension: input.file.extension,
      id: randomUUID(),
    });
    let objectWriteAttempted = false;
    try {
      await this.storageClient.ensureBucket(
        storage.config,
        storage.timeoutMs,
      );
      objectWriteAttempted = true;
      const result = await this.storageClient.putObject(
        storage.config,
        objectKey,
        input.file.buffer,
        input.file.contentType,
        storage.timeoutMs,
      );
      if (result.statusCode < 200 || result.statusCode >= 300) {
        throw new ServiceUnavailableException({
          code: 'VERIFICATION_STORAGE_WRITE_FAILED',
          message: `Object storage rejected the upload with HTTP ${result.statusCode}`,
        });
      }
      return {
        bucket: storage.config.bucket,
        objectKey,
      };
    } catch (error) {
      if (objectWriteAttempted) {
        await this.delete(objectKey);
      }
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_UNAVAILABLE',
        message: 'Verification material storage is unavailable',
      });
    }
  }

  async read(objectKey: string) {
    const storage = await this.resolveStorage();
    try {
      const result = await this.storageClient.getObject(
        storage.config,
        objectKey,
        storage.timeoutMs,
        VERIFICATION_MATERIAL_MAX_BYTES,
      );
      if (result.statusCode === 404) {
        throw new NotFoundException({
          code: 'VERIFICATION_MATERIAL_OBJECT_MISSING',
          message: 'Verification material object was not found',
        });
      }
      if (result.statusCode < 200 || result.statusCode >= 300) {
        throw new ServiceUnavailableException({
          code: 'VERIFICATION_STORAGE_READ_FAILED',
          message: `Object storage returned HTTP ${result.statusCode}`,
        });
      }
      if (result.body.byteLength > VERIFICATION_MATERIAL_MAX_BYTES) {
        throw new PayloadTooLargeException({
          code: 'VERIFICATION_MATERIAL_TOO_LARGE',
          message: 'Verification material exceeds the preview limit',
        });
      }
      return { body: result.body };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_UNAVAILABLE',
        message: 'Verification material storage is unavailable',
      });
    }
  }

  async delete(objectKey: string) {
    try {
      const storage = await this.resolveStorage();
      const result = await this.storageClient.deleteObject(
        storage.config,
        objectKey,
        storage.timeoutMs,
      );
      return result.statusCode >= 200 && result.statusCode < 300;
    } catch {
      return false;
    }
  }

  private get storageClient() {
    return this.client ?? defaultVerificationStorageClient;
  }

  private async resolveStorage(): Promise<ResolvedVerificationStorage> {
    const record = await this.prisma.objectStorageConfiguration.findUnique({
      where: { purpose: 'media' },
    });
    if (record) {
      if (!record.enabled) {
        throw new ServiceUnavailableException({
          code: 'VERIFICATION_STORAGE_DISABLED',
          message: 'Media object storage is disabled',
        });
      }
      return {
        config: {
          endpoint: record.endpoint,
          region: record.region,
          bucket: record.bucket,
          useSsl: record.useSsl,
          pathStyle: record.pathStyle,
          accessKey: this.resolveCredential(record.accessKeyRef),
          secretKey: this.resolveCredential(record.secretKeyRef),
          allowPrivateNetwork: record.allowPrivateNetwork,
          allowedPrivateHosts: this.allowedPrivateHosts(),
        },
        prefix: record.prefix,
        timeoutMs: this.storageTimeoutMs(),
      };
    }

    const endpoint = this.config.get<string>('MINIO_ENDPOINT')?.trim();
    const port = this.config.get<string>('MINIO_PORT')?.trim();
    const accessKey = this.config.get<string>('MINIO_ACCESS_KEY')?.trim();
    const secretKey = this.config.get<string>('MINIO_SECRET_KEY')?.trim();
    if (!endpoint || !accessKey || !secretKey) {
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_NOT_CONFIGURED',
        message: 'Verification material object storage is not configured',
      });
    }
    const host = port ? `${endpoint}:${port}` : endpoint;
    return {
      config: {
        endpoint: host,
        region: this.config.get<string>('MINIO_REGION') ?? 'us-east-1',
        bucket:
          this.config.get<string>('MINIO_BUCKET') ?? 'openmole-media',
        useSsl: this.config.get<string>('MINIO_USE_SSL') === 'true',
        pathStyle: true,
        accessKey,
        secretKey,
        allowPrivateNetwork: true,
        allowedPrivateHosts: [
          ...new Set([
            ...this.allowedPrivateHosts(),
            endpoint.toLowerCase(),
          ]),
        ],
      },
      prefix: '',
      timeoutMs: this.storageTimeoutMs(),
    };
  }

  private resolveCredential(reference: string) {
    if (!CREDENTIAL_REF_PATTERN.test(reference)) {
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_CREDENTIAL_INVALID',
        message: 'Media object storage credential reference is invalid',
      });
    }
    const value = this.config.get<string>(reference)?.trim();
    if (!value) {
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_CREDENTIAL_MISSING',
        message: 'Media object storage credentials are incomplete',
      });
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

  private storageTimeoutMs() {
    const parsed = Number(
      this.config.get<string | number>('VERIFICATION_STORAGE_TIMEOUT_MS'),
    );
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 15_000;
  }
}
