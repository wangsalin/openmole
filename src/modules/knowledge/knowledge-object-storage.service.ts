import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileAsset } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  deleteObjectStorageObject,
  ensureObjectStorageBucket,
  getObjectStorageObject,
  type ObjectStorageConnectionConfig,
  putObjectStorageObject,
} from '../system/object-storage-client';
import {
  KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
  NormalizedKnowledgeUpload,
} from './knowledge-upload';

const CREDENTIAL_REF_PATTERN =
  /^(?:MINIO|S3|AWS|STORAGE)_[A-Z0-9_]{1,56}$/;

interface ResolvedKnowledgeStorage {
  config: ObjectStorageConnectionConfig;
  prefix: string;
  timeoutMs: number;
}

@Injectable()
export class KnowledgeObjectStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async upload(input: {
    appId: string;
    tenantId: string | null;
    knowledgeBaseId: string;
    file: NormalizedKnowledgeUpload;
  }) {
    const storage = await this.resolveStorage();
    await ensureObjectStorageBucket(
      storage.config,
      storage.timeoutMs,
    );
    const objectKey = this.buildObjectKey(storage.prefix, input);
    const result = await putObjectStorageObject(
      storage.config,
      objectKey,
      input.file.buffer,
      input.file.mimeType,
      storage.timeoutMs,
    );
    if (result.statusCode < 200 || result.statusCode >= 300) {
      throw new ServiceUnavailableException({
        code: 'KNOWLEDGE_STORAGE_WRITE_FAILED',
        message: `Object storage rejected the upload with HTTP ${result.statusCode}`,
      });
    }
    return {
      bucket: storage.config.bucket,
      objectKey,
      storagePurpose: 'media',
    };
  }

  async download(file: FileAsset) {
    const storage = await this.resolveStorage();
    const result = await getObjectStorageObject(
      {
        ...storage.config,
        bucket: file.bucket,
      },
      file.objectKey,
      storage.timeoutMs,
      this.maxParseBytes(),
    );
    return new Response(new Uint8Array(result.body), {
      status: result.statusCode,
      headers: {
        'content-type':
          result.headers['content-type'] ?? file.mimeType ?? 'application/octet-stream',
        'content-length': String(result.body.byteLength),
      },
    });
  }

  async delete(file: Pick<FileAsset, 'bucket' | 'objectKey'>) {
    const storage = await this.resolveStorage();
    const result = await deleteObjectStorageObject(
      {
        ...storage.config,
        bucket: file.bucket,
      },
      file.objectKey,
      storage.timeoutMs,
    );
    return result.statusCode >= 200 && result.statusCode < 300;
  }

  private async resolveStorage(): Promise<ResolvedKnowledgeStorage> {
    const record = await this.prisma.objectStorageConfiguration.findUnique({
      where: { purpose: 'media' },
    });
    if (record) {
      if (!record.enabled) {
        throw new ServiceUnavailableException({
          code: 'KNOWLEDGE_STORAGE_DISABLED',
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
        code: 'KNOWLEDGE_STORAGE_NOT_CONFIGURED',
        message: 'Knowledge object storage is not configured',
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
      prefix: 'knowledge',
      timeoutMs: this.storageTimeoutMs(),
    };
  }

  private buildObjectKey(
    prefix: string,
    input: {
      appId: string;
      tenantId: string | null;
      knowledgeBaseId: string;
      file: NormalizedKnowledgeUpload;
    },
  ) {
    const extension = input.file.extension.replace(/^\./, '');
    return [
      prefix.replace(/^\/+|\/+$/g, ''),
      'knowledge',
      input.appId,
      input.tenantId ?? 'app-wide',
      input.knowledgeBaseId,
      `${randomUUID()}.${extension}`,
    ]
      .filter(Boolean)
      .join('/');
  }

  private resolveCredential(reference: string) {
    if (!CREDENTIAL_REF_PATTERN.test(reference)) {
      throw new ServiceUnavailableException({
        code: 'KNOWLEDGE_STORAGE_CREDENTIAL_INVALID',
        message: 'Media object storage credential reference is invalid',
      });
    }
    const value = this.config.get<string>(reference)?.trim();
    if (!value) {
      throw new ServiceUnavailableException({
        code: 'KNOWLEDGE_STORAGE_CREDENTIAL_MISSING',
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

  private maxParseBytes() {
    return this.positiveNumber(
      this.config.get<string | number>('KNOWLEDGE_MAX_PARSE_BYTES'),
      KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
    );
  }

  private storageTimeoutMs() {
    return this.positiveNumber(
      this.config.get<string | number>('KNOWLEDGE_STORAGE_TIMEOUT_MS'),
      15_000,
    );
  }

  private positiveNumber(value: string | number | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
