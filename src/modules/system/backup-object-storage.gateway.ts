import { BadRequestException, Injectable } from '@nestjs/common';
import { stat } from 'node:fs/promises';
import {
  deleteObjectStorageObject,
  downloadObjectStorageObjectToFile,
  headObjectStorageObject,
  putObjectStorageFile,
} from './object-storage-client';
import {
  ObjectStorageService,
  ObjectStorageTransferTarget,
} from './object-storage.service';

@Injectable()
export class BackupObjectStorageGateway {
  constructor(private readonly storage: ObjectStorageService) {}

  resolveTarget(snapshot?: unknown) {
    return this.storage.resolveTransferTarget('backup', snapshot);
  }

  async upload(
    target: ObjectStorageTransferTarget,
    objectKey: string,
    filePath: string,
    sizeBytes: number,
    sha256: string,
    timeoutMs: number,
  ) {
    const uploaded = await putObjectStorageFile(
      target.config,
      objectKey,
      filePath,
      sizeBytes,
      sha256,
      'application/gzip',
      timeoutMs,
    );
    this.assertSuccess('upload', uploaded.statusCode);

    const head = await headObjectStorageObject(
      target.config,
      objectKey,
      timeoutMs,
    );
    this.assertSuccess('verification', head.statusCode);
    const remoteSize = Number(head.headers['content-length']);
    if (!Number.isFinite(remoteSize) || remoteSize !== sizeBytes) {
      throw new BadRequestException(
        'Remote backup verification returned an unexpected object size',
      );
    }
    return {
      etag: head.headers.etag ?? null,
    };
  }

  async download(
    target: ObjectStorageTransferTarget,
    objectKey: string,
    destination: string,
    expectedSizeBytes: number | null,
    timeoutMs: number,
  ) {
    const downloaded = await downloadObjectStorageObjectToFile(
      target.config,
      objectKey,
      destination,
      timeoutMs,
    );
    this.assertSuccess('download', downloaded.statusCode);
    const local = await stat(destination);
    if (
      expectedSizeBytes !== null &&
      Number.isSafeInteger(expectedSizeBytes) &&
      local.size !== expectedSizeBytes
    ) {
      throw new BadRequestException(
        'Downloaded remote backup size does not match the backup record',
      );
    }
    return { sizeBytes: local.size };
  }

  async delete(
    target: ObjectStorageTransferTarget,
    objectKey: string,
    timeoutMs: number,
  ) {
    const deleted = await deleteObjectStorageObject(
      target.config,
      objectKey,
      timeoutMs,
    );
    if (deleted.statusCode !== 404) {
      this.assertSuccess('delete', deleted.statusCode);
    }
  }

  private assertSuccess(operation: string, statusCode: number) {
    if (statusCode < 200 || statusCode >= 300) {
      throw new BadRequestException(
        `Remote backup ${operation} failed with HTTP ${statusCode}`,
      );
    }
  }
}

export function buildBackupRemoteObjectKey(
  prefix: string,
  archiveFileName: string,
) {
  const normalizedPrefix = prefix
    .trim()
    .replace(/^\/+|\/+$/g, '');
  return [normalizedPrefix, 'backups', archiveFileName]
    .filter(Boolean)
    .join('/');
}
