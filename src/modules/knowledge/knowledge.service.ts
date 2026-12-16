import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ApiKey,
  FileAsset,
  KnowledgeBase,
  KnowledgeChunk,
  KnowledgeIndexVersion,
  Prisma,
  RagConfig,
} from "@prisma/client";
import { createHash, createHmac } from "crypto";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { PDFParse } from "pdf-parse";
import * as mammoth from "mammoth";
import { resolveAiProviderSecret } from "../../common/ai-provider-secret";
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from "../../common/prisma-list";
import { ModuleRegistryService } from "../../common/modules/module-registry.service";
import { authenticateOpenApiKey } from "../../common/open-api-key-auth";
import {
  assertTenantScopedAccess,
  requireTenantWriteScope,
  tenantScopedQuery,
} from "../../common/tenant-scope";
import {
  AuthenticatedRequest,
  TenantContext,
} from "../../common/types/authenticated-request";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { KnowledgeObjectStorageService } from "./knowledge-object-storage.service";
import { fetchRemoteFile } from "./remote-file-fetch";
import {
  KNOWLEDGE_UPLOAD_MAX_FILES,
  KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
  KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES,
  KnowledgeBatchUploadItem,
  KnowledgeBatchUploadResult,
  KnowledgeUploadReason,
  NormalizedKnowledgeUpload,
  normalizeKnowledgeUpload,
  safeKnowledgeUploadFileName,
  safeKnowledgeUploadReason,
  UploadedKnowledgeFile,
  knowledgeUploadReason,
} from "./knowledge-upload";
import {
  AddKnowledgeFileDto,
  CreatePublicKnowledgeBaseDto,
  CreatePublicKnowledgeDocumentDto,
  CreateKnowledgeBaseDto,
  DeleteKnowledgeFileDto,
  KnowledgeIntegrityQueryDto,
  KnowledgeUsageSummaryDto,
  ListKnowledgeChunksDto,
  ListKnowledgeBasesDto,
  ListKnowledgeFilesDto,
  ListKnowledgeIndexVersionsDto,
  ListPublicKnowledgeDocumentsDto,
  ListMediaAssetsDto,
  OpenRagQueryDto,
  PublicKnowledgeUsageQueryDto,
  RagDebugQueryDto,
  RagScopeQueryDto,
  RetryKnowledgeFileDto,
  SaveRagConfigDto,
  UploadKnowledgeFileDto,
  UploadKnowledgeFilesBatchDto,
  UpdatePublicKnowledgeBaseDto,
  UpdatePublicKnowledgeDocumentDto,
} from "./dto/knowledge.dto";

const DEFAULT_KNOWLEDGE_MAX_PARSE_BYTES = KNOWLEDGE_UPLOAD_MAX_FILE_BYTES;
const DEFAULT_KNOWLEDGE_FETCH_TIMEOUT_MS = 10_000;
const DEFAULT_KNOWLEDGE_PARSE_TIMEOUT_MS = 20_000;
const DEFAULT_KNOWLEDGE_QUEUE_ATTEMPTS = 3;
const DEFAULT_KNOWLEDGE_QUEUE_BACKOFF_MS = 5_000;
const MAX_EMBEDDING_RESPONSE_BYTES = 4 * 1024 * 1024;

type PersistedKnowledgeUpload =
  | { duplicate: true; existingFileId: string }
  | {
      duplicate: false;
      file: FileAsset;
      knowledgeFile: { id: string; parseStatus: string };
      taskId: string;
    };

export interface EffectiveRagConfig {
  chunkSize: number;
  overlap: number;
  topK: number;
  minScore: number;
  rerank: boolean;
  searchDepth: number;
}

const DEFAULT_RAG_CONFIG: EffectiveRagConfig = {
  chunkSize: 1000,
  overlap: 100,
  topK: 5,
  minScore: 0,
  rerank: true,
  searchDepth: 3,
};

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @InjectQueue("knowledge") private readonly knowledgeQueue: Queue,
    private readonly moduleRegistry: ModuleRegistryService,
    @Optional()
    private readonly objectStorage?: KnowledgeObjectStorageService,
    @Optional()
    private readonly audit?: AuditService,
  ) {}

  async bases(query: ListKnowledgeBasesDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.KnowledgeBaseWhereInput = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status as never,
    });
    const [items, total] = await Promise.all([
      this.prisma.knowledgeBase.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.knowledgeBase.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async createBase(
    body: CreateKnowledgeBaseDto,
    tenantContext?: TenantContext,
  ) {
    const scope = this.resolveKnowledgeWriteScope(body, tenantContext);
    await this.ensureAppTenant(scope.appId, scope.tenantId);
    return this.prisma.knowledgeBase.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        name: body.name,
        description: body.description,
        visibility: body.visibility ?? "tenant",
        config: body.config as never,
      },
    });
  }

  async addFile(
    knowledgeBaseId: string,
    body: AddKnowledgeFileDto,
    tenantContext?: TenantContext,
  ) {
    this.assertAddFileWithinLimit(body);
    const knowledgeBase = await this.findBaseOrThrow(knowledgeBaseId);
    assertTenantScopedAccess(
      knowledgeBase,
      tenantContext,
      "Knowledge base is outside tenant context",
    );
    const ragConfig = await this.getEffectiveRagConfig({
      appId: knowledgeBase.appId,
      tenantId: knowledgeBase.tenantId,
      knowledgeBaseId: knowledgeBase.id,
    });
    const chunks = body.chunks?.length
      ? body.chunks
      : body.content
        ? this.splitText(body.content, ragConfig.effective)
        : [];
    const chunkEmbeddings = await Promise.all(
      chunks.map(async (content) => ({
        content,
        embedding: await this.embedForScope(
          knowledgeBase.appId,
          knowledgeBase.tenantId,
          content,
        ),
      })),
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const file = await tx.fileAsset.create({
        data: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          bucket: body.bucket ?? "inline",
          objectKey:
            body.objectKey ??
            `inline/${knowledgeBase.id}/${Date.now()}-${body.fileName}`,
          fileName: body.fileName,
          mimeType: body.mimeType,
          sizeBytes: body.sizeBytes ?? body.content?.length ?? 0,
          hash: body.hash,
          metadata: body.metadata as never,
        },
      });

      const knowledgeFile = await tx.knowledgeFile.create({
        data: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          knowledgeBaseId,
          fileId: file.id,
          parseStatus: chunks.length ? "succeeded" : "pending",
        },
      });

      if (chunkEmbeddings.length) {
        for (const [index, item] of chunkEmbeddings.entries()) {
          const chunk = await tx.knowledgeChunk.create({
            data: {
              appId: knowledgeBase.appId,
              tenantId: knowledgeBase.tenantId,
              knowledgeBaseId,
              knowledgeFileId: knowledgeFile.id,
              chunkIndex: index,
              content: item.content,
              embedding: item.embedding,
              metadata: {
                fileId: file.id,
                fileName: file.fileName,
              },
            } as never,
          });
          await tx.$executeRaw`
            UPDATE "knowledge_chunks"
            SET "embedding_vector" = ${this.toVectorLiteral(item.embedding)}::vector
            WHERE "id" = ${chunk.id}
          `;
        }
      }

      if (!chunks.length) {
        const task = await tx.task.create({
          data: {
            appId: knowledgeBase.appId,
            tenantId: knowledgeBase.tenantId,
            taskType: "knowledge.parse_file",
            status: "pending",
            payload: {
              knowledgeBaseId,
              knowledgeFileId: knowledgeFile.id,
              fileId: file.id,
            },
          },
        });
        return { file, knowledgeFile, chunksCreated: 0, taskId: task.id };
      }

      return { file, knowledgeFile, chunksCreated: chunks.length };
    });

    if (!chunks.length) {
      await this.knowledgeQueue.add(
        "parse-file",
        {
          knowledgeBaseId,
          knowledgeFileId: result.knowledgeFile.id,
          fileId: result.file.id,
          taskId: result.taskId,
        },
        this.knowledgeJobOptions(),
      );
    }
    return result;
  }

  async uploadFile(
    knowledgeBaseId: string,
    uploadedFile: UploadedKnowledgeFile | undefined,
    body: UploadKnowledgeFileDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const knowledgeBase = await this.findUploadableKnowledgeBase(
      knowledgeBaseId,
      tenantContext,
    );
    const normalized = normalizeKnowledgeUpload(
      uploadedFile,
      this.maxUploadBytes(),
    );
    const stored = await this.storeUploadObject(knowledgeBase, normalized);
    const persisted = await this.persistStoredUpload({
      knowledgeBase,
      normalized,
      stored,
      notes: body.notes,
      tenantContext,
      uploadSource: "multipart",
      deduplicate: false,
    });
    if (persisted.duplicate) {
      throw new ConflictException(
        knowledgeUploadReason("KNOWLEDGE_FILE_DUPLICATE"),
      );
    }
    const queued = await this.enqueueParsedFile({
      knowledgeBase,
      file: persisted.file,
      knowledgeFileId: persisted.knowledgeFile.id,
      taskId: persisted.taskId,
    });
    await this.writeUploadedFileAudit({
      request,
      tenantContext,
      knowledgeBaseId: knowledgeBase.id,
      file: persisted.file,
      knowledgeFileId: persisted.knowledgeFile.id,
      taskId: persisted.taskId,
      jobId: queued.jobId,
      uploadSource: "multipart",
    });
    return {
      file: persisted.file,
      knowledgeFile: persisted.knowledgeFile,
      taskId: persisted.taskId,
      jobId: queued.jobId,
    };
  }

  async uploadFilesBatch(
    knowledgeBaseId: string,
    uploadedFiles: UploadedKnowledgeFile[] | undefined,
    body: UploadKnowledgeFilesBatchDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ): Promise<KnowledgeBatchUploadResult> {
    const knowledgeBase = await this.findUploadableKnowledgeBase(
      knowledgeBaseId,
      tenantContext,
    );
    const files = Array.isArray(uploadedFiles) ? uploadedFiles : [];
    if (!files.length) {
      throw new BadRequestException(
        knowledgeUploadReason("KNOWLEDGE_UPLOAD_FILES_REQUIRED"),
      );
    }
    if (files.length > KNOWLEDGE_UPLOAD_MAX_FILES) {
      throw new BadRequestException(
        knowledgeUploadReason("KNOWLEDGE_UPLOAD_TOO_MANY_FILES"),
      );
    }
    const totalBytes = files.reduce(
      (total, file) => total + this.uploadedFileSize(file),
      0,
    );
    if (totalBytes > KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES) {
      throw new PayloadTooLargeException(
        knowledgeUploadReason("KNOWLEDGE_UPLOAD_TOTAL_SIZE_EXCEEDED"),
      );
    }
    if (!this.objectStorage) {
      throw new ServiceUnavailableException({
        code: "KNOWLEDGE_STORAGE_UNAVAILABLE",
        message: "Knowledge object storage is unavailable",
      });
    }

    const maxFileBytes = this.maxUploadBytes();
    const prepared = files.map((file, index) => {
      const fileName = safeKnowledgeUploadFileName(file?.originalname, index);
      try {
        return {
          fileName,
          normalized: normalizeKnowledgeUpload(file, maxFileBytes),
          reason: null as KnowledgeUploadReason | null,
        };
      } catch (error) {
        return {
          fileName,
          normalized: null as NormalizedKnowledgeUpload | null,
          reason: safeKnowledgeUploadReason(error, "KNOWLEDGE_FILE_INVALID"),
        };
      }
    });

    const hashes = prepared.flatMap((item) =>
      item.normalized ? [item.normalized.hash] : [],
    );
    const existingByHash = await this.findExistingUploadHashes(
      knowledgeBase,
      hashes,
    ).catch(() => new Map<string, string>());
    const createdHashes = new Map<string, string>();
    const results: Array<KnowledgeBatchUploadItem | undefined> = new Array(
      files.length,
    );

    for (const [index, item] of prepared.entries()) {
      if (!item.normalized) {
        results[index] = {
          fileName: item.fileName,
          status: "rejected",
          fileId: null,
          reason: item.reason,
        };
        continue;
      }
      const duplicateFileId =
        existingByHash.get(item.normalized.hash) ??
        createdHashes.get(item.normalized.hash);
      if (duplicateFileId) {
        results[index] = {
          fileName: item.fileName,
          status: "rejected",
          fileId: duplicateFileId,
          reason: knowledgeUploadReason("KNOWLEDGE_FILE_DUPLICATE"),
        };
        continue;
      }
      const outcome = await this.uploadBatchFile({
        knowledgeBase,
        normalized: item.normalized,
        notes: body.notes,
        tenantContext,
        request,
      });
      results[index] = outcome;
      if (outcome.fileId) {
        createdHashes.set(item.normalized.hash, outcome.fileId);
      }
    }

    const items = results.filter(
      (item): item is KnowledgeBatchUploadItem => Boolean(item),
    );
    const totals = items.reduce(
      (counts, item) => {
        if (item.status === "created") counts.accepted += 1;
        else if (item.status === "rejected") counts.rejected += 1;
        else counts.failed += 1;
        return counts;
      },
      { accepted: 0, rejected: 0, failed: 0 },
    );
    await this.writeKnowledgeAudit({
      request,
      tenantContext,
      action: "knowledge.file.batch_upload",
      resource: "knowledge-base",
      resourceId: knowledgeBase.id,
      after: {
        knowledgeBaseId: knowledgeBase.id,
        totals,
        items: items.map((item, index) => ({
          fileName: safeKnowledgeUploadFileName(item.fileName, index),
          status: item.status,
          fileId: item.fileId,
          reasonCode: item.reason?.code ?? null,
        })),
      },
    });
    return { items, totals };
  }

  async retryFile(
    knowledgeFileId: string,
    body: RetryKnowledgeFileDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const [knowledgeFile, file] = await Promise.all([
      this.prisma.knowledgeFile.findUnique({
        where: { id: knowledgeFileId },
      }),
      this.prisma.knowledgeFile
        .findUnique({ where: { id: knowledgeFileId } })
        .then((item) =>
          item
            ? this.prisma.fileAsset.findUnique({
                where: { id: item.fileId },
              })
            : null,
        ),
    ]);
    if (!knowledgeFile) {
      throw new NotFoundException("Knowledge file not found");
    }
    assertTenantScopedAccess(
      knowledgeFile,
      tenantContext,
      "Knowledge file is outside tenant context",
    );
    if (!file || file.deletedAt) {
      throw new BadRequestException({
        code: "KNOWLEDGE_FILE_ASSET_MISSING",
        message: "Knowledge file asset is unavailable",
      });
    }
    if (knowledgeFile.parseStatus === "running") {
      throw new ConflictException({
        code: "KNOWLEDGE_FILE_PARSE_RUNNING",
        message: "Knowledge file parsing is already running",
      });
    }
    if (knowledgeFile.parseStatus === "pending") {
      throw new ConflictException({
        code: "KNOWLEDGE_FILE_PARSE_PENDING",
        message: "Knowledge file parsing is already queued",
      });
    }
    const knowledgeBase = await this.findBaseOrThrow(
      knowledgeFile.knowledgeBaseId,
    );
    assertTenantScopedAccess(
      knowledgeBase,
      tenantContext,
      "Knowledge base is outside tenant context",
    );

    const task = await this.prisma.$transaction(async (tx) => {
      const retryableStatuses = ["failed", "cancelled", "succeeded"] as const;
      const claimed = await tx.knowledgeFile.updateMany({
        where: {
          id: knowledgeFile.id,
          parseStatus: {
            in: [...retryableStatuses],
          },
        },
        data: {
          parseStatus: "pending",
          errorMessage: null,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: "KNOWLEDGE_FILE_PARSE_STATE_CHANGED",
          message: "Knowledge file parse state changed. Refresh and try again.",
        });
      }
      const created = await tx.task.create({
        data: {
          appId: knowledgeFile.appId,
          tenantId: knowledgeFile.tenantId,
          taskType: "knowledge.parse_file",
          status: "pending",
          payload: {
            knowledgeBaseId: knowledgeFile.knowledgeBaseId,
            knowledgeFileId: knowledgeFile.id,
            fileId: file.id,
            retryReason: body.reason?.trim() || null,
          },
        },
      });
      return created;
    });
    const queued = await this.enqueueParsedFile({
      knowledgeBase,
      file,
      knowledgeFileId: knowledgeFile.id,
      taskId: task.id,
    });
    await this.writeKnowledgeAudit({
      request,
      tenantContext,
      action: "knowledge.file.retry",
      resourceId: knowledgeFile.id,
      after: {
        fileId: file.id,
        taskId: task.id,
        jobId: queued.jobId,
        reason: body.reason?.trim() || null,
      },
    });
    return {
      knowledgeFileId: knowledgeFile.id,
      taskId: task.id,
      jobId: queued.jobId,
      parseStatus: "pending",
    };
  }

  async deleteFile(
    knowledgeFileId: string,
    body: DeleteKnowledgeFileDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const knowledgeFile = await this.prisma.knowledgeFile.findUnique({
      where: { id: knowledgeFileId },
    });
    if (!knowledgeFile) {
      throw new NotFoundException("Knowledge file not found");
    }
    assertTenantScopedAccess(
      knowledgeFile,
      tenantContext,
      "Knowledge file is outside tenant context",
    );
    const file = await this.prisma.fileAsset.findUnique({
      where: { id: knowledgeFile.fileId },
    });
    if (!file) {
      throw new NotFoundException("File asset not found");
    }
    if (knowledgeFile.parseStatus === "running") {
      throw new ConflictException({
        code: "KNOWLEDGE_FILE_PARSE_RUNNING",
        message: "Wait for the current parse task before deleting this file",
      });
    }

    const now = new Date();
    const parseTasks = await this.prisma.task.findMany({
      where: {
        appId: knowledgeFile.appId,
        tenantId: knowledgeFile.tenantId,
        taskType: "knowledge.parse_file",
        status: {
          in: ["pending", "running"],
        },
        payload: {
          path: ["knowledgeFileId"],
          equals: knowledgeFile.id,
        },
      },
      select: {
        id: true,
        status: true,
        payload: true,
      },
    });
    const cancellation = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.knowledgeFile.updateMany({
        where: {
          id: knowledgeFile.id,
          parseStatus: {
            not: "running",
          },
        },
        data: {
          parseStatus: "cancelled",
          errorMessage: "Knowledge file deleted",
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: "KNOWLEDGE_FILE_PARSE_RUNNING",
          message: "Wait for the current parse task before deleting this file",
        });
      }
      if (parseTasks.length) {
        await tx.task.updateMany({
          where: {
            id: {
              in: parseTasks.map((task) => task.id),
            },
            status: {
              in: ["pending", "running"],
            },
          },
          data: {
            status: "cancelled",
            errorMessage: "Knowledge file deleted",
            finishedAt: now,
          },
        });
      }
      return {
        jobIds: parseTasks
          .map((task) => this.readTaskJobId(task.payload))
          .filter((jobId): jobId is string => Boolean(jobId)),
      };
    });
    const cancelledJobs = await this.removeQueuedParseJobs(cancellation.jobIds);

    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({
        where: {
          appId: knowledgeFile.appId,
          knowledgeFileId: knowledgeFile.id,
        },
      });
      await tx.knowledgeFile.delete({
        where: { id: knowledgeFile.id },
      });
      await tx.fileAsset.update({
        where: { id: file.id },
        data: {
          status: "disabled",
          deletedAt: now,
          metadata: {
            ...(file.metadata &&
            typeof file.metadata === "object" &&
            !Array.isArray(file.metadata)
              ? (file.metadata as Record<string, unknown>)
              : {}),
            deletionReason: body.reason.trim(),
            deletedAt: now.toISOString(),
          },
        },
      });
    });

    let objectDeleted = false;
    if (this.objectStorage) {
      objectDeleted = await this.objectStorage.delete(file).catch(() => false);
    }
    await this.writeKnowledgeAudit({
      request,
      tenantContext,
      action: "knowledge.file.delete",
      resourceId: knowledgeFile.id,
      before: {
        knowledgeBaseId: knowledgeFile.knowledgeBaseId,
        fileId: file.id,
        fileName: file.fileName,
        parseStatus: knowledgeFile.parseStatus,
      },
      after: {
        reason: body.reason.trim(),
        objectDeleted,
      },
    });
    return {
      deleted: true,
      knowledgeFileId: knowledgeFile.id,
      fileId: file.id,
      objectDeleted,
      cancelledJobs,
    };
  }

  async enqueueRebuild(
    knowledgeBaseId: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const knowledgeBase = await this.findBaseOrThrow(knowledgeBaseId);
    assertTenantScopedAccess(
      knowledgeBase,
      tenantContext,
      "Knowledge base is outside tenant context",
    );
    if (knowledgeBase.deletedAt || knowledgeBase.status !== "active") {
      throw new BadRequestException({
        code: "KNOWLEDGE_BASE_NOT_REBUILDABLE",
        message: "Knowledge base is not active",
      });
    }

    const prepared = await this.prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === "function") {
        await tx.$queryRaw`
          SELECT "id"
          FROM "knowledge_bases"
          WHERE "id" = ${knowledgeBaseId}
          FOR UPDATE
        `;
      }
      const inProgress = await tx.knowledgeIndexVersion.findFirst({
        where: {
          appId: knowledgeBase.appId,
          knowledgeBaseId,
          status: { in: ["pending", "running"] },
        },
        orderBy: { version: "desc" },
      });
      if (inProgress) {
        throw new ConflictException({
          code: "KNOWLEDGE_INDEX_REBUILD_IN_PROGRESS",
          message: "A knowledge index rebuild is already pending or running",
          indexVersion: {
            id: inProgress.id,
            version: inProgress.version,
            status: inProgress.status,
          },
        });
      }
      const latest = await tx.knowledgeIndexVersion.findFirst({
        where: { knowledgeBaseId },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const version = (latest?.version ?? 0) + 1;
      const task = await tx.task.create({
        data: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          taskType: "knowledge.rebuild_index",
          status: "pending",
          payload: { knowledgeBaseId, indexVersion: version },
        },
      });
      const indexVersion = await tx.knowledgeIndexVersion.create({
        data: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          knowledgeBaseId,
          version,
          status: "pending",
          taskId: task.id,
          createdBy: tenantContext?.userId,
        },
      });
      return { task, indexVersion };
    });

    let job: Awaited<ReturnType<Queue["add"]>>;
    try {
      job = await this.knowledgeQueue.add(
        "rebuild-index",
        {
          knowledgeBaseId,
          taskId: prepared.task.id,
          indexVersionId: prepared.indexVersion.id,
        },
        this.knowledgeJobOptions(),
      );
    } catch {
      const message = "Knowledge index rebuild job could not be queued";
      await this.prisma
        .$transaction(async (tx) => {
          await tx.knowledgeIndexVersion.updateMany({
            where: { id: prepared.indexVersion.id, status: "pending" },
            data: {
              status: "failed",
              errorMessage: message,
              completedAt: new Date(),
            },
          });
          await tx.task.updateMany({
            where: { id: prepared.task.id },
            data: {
              status: "failed",
              errorMessage: message,
              finishedAt: new Date(),
            },
          });
        })
        .catch(() => undefined);
      throw new ServiceUnavailableException({
        code: "KNOWLEDGE_INDEX_QUEUE_UNAVAILABLE",
        message,
      });
    }
    await this.prisma.task
      .update({
        where: { id: prepared.task.id },
        data: {
          payload: {
            knowledgeBaseId,
            jobId: job.id,
            indexVersionId: prepared.indexVersion.id,
            indexVersion: prepared.indexVersion.version,
          },
        },
      })
      .catch(() => undefined);
    await this.writeKnowledgeAudit({
      request,
      tenantContext,
      action: "knowledge.index.rebuild",
      resource: "knowledge-index",
      resourceId: prepared.indexVersion.id,
      after: {
        knowledgeBaseId,
        version: prepared.indexVersion.version,
        taskId: prepared.task.id,
        jobId: job.id,
      },
    });
    return {
      jobId: job.id,
      taskId: prepared.task.id,
      indexVersion: prepared.indexVersion,
    };
  }

  async indexVersions(
    knowledgeBaseId: string,
    query: ListKnowledgeIndexVersionsDto,
    tenantContext?: TenantContext,
  ) {
    const knowledgeBase = await this.findBaseOrThrow(knowledgeBaseId);
    assertTenantScopedAccess(
      knowledgeBase,
      tenantContext,
      "Knowledge base is outside tenant context",
    );
    const { skip, take } = buildPagination(query);
    const where: Prisma.KnowledgeIndexVersionWhereInput = omitUndefined({
      appId: knowledgeBase.appId,
      tenantId: knowledgeBase.tenantId,
      knowledgeBaseId: knowledgeBase.id,
      status: query.status as never,
    });
    const [items, total, latest, lastSucceeded] = await Promise.all([
      this.prisma.knowledgeIndexVersion.findMany({
        where,
        skip,
        take,
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      }),
      this.prisma.knowledgeIndexVersion.count({ where }),
      this.prisma.knowledgeIndexVersion.findFirst({
        where: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          knowledgeBaseId: knowledgeBase.id,
        },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      }),
      this.prisma.knowledgeIndexVersion.findFirst({
        where: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          knowledgeBaseId: knowledgeBase.id,
          status: "succeeded",
        },
        orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      }),
    ]);
    return {
      ...buildPaginatedResponse(items, query, total),
      latest: latest ?? null,
      lastSucceeded: lastSucceeded ?? null,
    };
  }

  async ragConfig(query: RagScopeQueryDto, tenantContext?: TenantContext) {
    const scope = await this.resolveRagScope(query, tenantContext);
    return this.getEffectiveRagConfig(scope);
  }

  async saveRagConfig(body: SaveRagConfigDto, tenantContext?: TenantContext) {
    const target = await this.resolveRagConfigTarget(body, tenantContext);
    const current = (
      await this.getEffectiveRagConfig({
        appId: target.appId,
        tenantId: target.tenantId,
        knowledgeBaseId: target.knowledgeBaseId,
      })
    ).effective;
    const next: EffectiveRagConfig = {
      chunkSize: body.chunkSize ?? current.chunkSize,
      overlap: body.overlap ?? current.overlap,
      topK: body.topK ?? current.topK,
      minScore: body.minScore ?? current.minScore,
      rerank: body.rerank ?? current.rerank,
      searchDepth: body.searchDepth ?? current.searchDepth,
    };
    this.assertRagConfig(next);
    const record = await this.prisma.$transaction(async (tx) => {
      const exact = await tx.ragConfig.findFirst({
        where: {
          appId: target.appId,
          tenantId: target.tenantId,
          knowledgeBaseId: target.knowledgeBaseId,
        },
        orderBy: { updatedAt: "desc" },
      });
      const data = {
        name:
          body.name?.trim() ||
          exact?.name ||
          this.defaultRagConfigName(target.scope),
        topK: next.topK,
        scoreThreshold: next.minScore,
        status: (body.status ?? exact?.status ?? "active") as never,
        config: {
          chunkSize: next.chunkSize,
          overlap: next.overlap,
          rerank: next.rerank,
          searchDepth: next.searchDepth,
        },
      };
      return exact
        ? tx.ragConfig.update({ where: { id: exact.id }, data })
        : tx.ragConfig.create({
            data: {
              appId: target.appId,
              tenantId: target.tenantId,
              knowledgeBaseId: target.knowledgeBaseId,
              ...data,
            },
          });
    });
    return {
      scope: target.scope,
      config: next,
      record,
    };
  }

  async debugRagQuery(body: RagDebugQueryDto, tenantContext?: TenantContext) {
    const startedAt = Date.now();
    const query = body.query.trim();
    if (!query) throw new BadRequestException("Query is required");
    const scope = await this.resolveRagScope(body, tenantContext);
    const baseConfig = await this.getEffectiveRagConfig(scope);
    const effective = {
      ...baseConfig.effective,
      ...(body.topK === undefined ? {} : { topK: body.topK }),
      ...(body.minScore === undefined ? {} : { minScore: body.minScore }),
      ...(body.rerank === undefined ? {} : { rerank: body.rerank }),
      ...(body.searchDepth === undefined
        ? {}
        : { searchDepth: body.searchDepth }),
    };
    this.assertRagConfig(effective);
    const candidates = await this.searchChunksByScope({
      appId: scope.appId,
      tenantId: scope.tenantId,
      knowledgeBaseId: scope.knowledgeBaseId,
      query,
      candidateLimit: Math.min(
        200,
        Math.max(effective.topK, effective.topK * effective.searchDepth),
      ),
    });
    const ranked = this.rankChunks(
      query,
      candidates,
      effective.minScore,
      effective.rerank,
    ).slice(0, effective.topK);
    const sources = await this.presentSources(ranked);
    const latencyMs = Date.now() - startedAt;
    const log = await this.prisma.ragQueryLog.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        userId: tenantContext?.userId,
        knowledgeBaseId: scope.knowledgeBaseId,
        query,
        matchedChunks: sources as never,
        latencyMs,
      },
    });
    return {
      id: log.id,
      scope,
      effectiveConfig: effective,
      candidateCount: candidates.length,
      hitCount: sources.length,
      latencyMs,
      sources,
      citations: this.toCitations(sources),
      answer: this.buildExtractiveAnswer(sources),
    };
  }

  async knowledgeFiles(
    query: ListKnowledgeFilesDto,
    tenantContext?: TenantContext,
  ) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const matchingAssets = query.q
      ? await this.prisma.fileAsset.findMany({
          where: {
            ...scope,
            deletedAt: null,
            fileName: { contains: query.q, mode: "insensitive" },
          },
          select: { id: true },
        })
      : null;
    const where: Prisma.KnowledgeFileWhereInput = {
      ...scope,
      knowledgeBaseId: query.knowledgeBaseId,
      parseStatus: query.parseStatus as never,
      ...(matchingAssets
        ? { fileId: { in: matchingAssets.map((asset) => asset.id) } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.knowledgeFile.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.knowledgeFile.count({ where }),
    ]);
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        ...scope,
        id: { in: [...new Set(items.map((item) => item.fileId))] },
      },
    });
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
    return {
      items: items.map((item) => ({
        ...item,
        errorMessage: this.redactText(item.errorMessage),
        file: assetsById.get(item.fileId) ?? null,
      })),
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async mediaAssets(query: ListMediaAssetsDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const mediaKinds = query.kind ? [query.kind] : ["image", "video", "audio"];
    const where = omitUndefined({
      ...scope,
      deletedAt: null,
      bucket: { not: "inline" },
      status: query.status as never,
      fileName: query.q
        ? { contains: query.q, mode: "insensitive" as const }
        : undefined,
      mimeType: query.mimeType
        ? {
            startsWith: query.mimeType,
            mode: "insensitive" as const,
          }
        : undefined,
      OR: query.mimeType
        ? undefined
        : mediaKinds.map((kind) => ({
            mimeType: {
              startsWith: `${kind}/`,
              mode: "insensitive" as const,
            },
          })),
    }) as Prisma.FileAssetWhereInput;
    const [items, total] = await Promise.all([
      this.prisma.fileAsset.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.fileAsset.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async mediaAssetContent(id: string, tenantContext?: TenantContext) {
    const file = await this.prisma.fileAsset.findUnique({ where: { id } });
    if (!file || file.deletedAt) {
      throw new NotFoundException("Media asset not found");
    }
    assertTenantScopedAccess(
      file,
      tenantContext,
      "Media asset is outside tenant context",
    );
    if (!this.isMediaAsset(file)) {
      throw new BadRequestException({
        code: "MEDIA_ASSET_TYPE_UNSUPPORTED",
        message: "Only image, video, and audio assets can be previewed",
      });
    }
    if (!this.objectStorage) {
      throw new ServiceUnavailableException({
        code: "KNOWLEDGE_STORAGE_UNAVAILABLE",
        message: "Knowledge object storage is unavailable",
      });
    }
    const response = await this.objectStorage.download(file);
    if (!response.ok) {
      throw new ServiceUnavailableException({
        code: "MEDIA_ASSET_READ_FAILED",
        message: `Object storage returned HTTP ${response.status}`,
      });
    }
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType:
        response.headers.get("content-type") ??
        file.mimeType ??
        "application/octet-stream",
      fileName: file.fileName,
    };
  }

  async knowledgeFileDetail(id: string, tenantContext?: TenantContext) {
    const knowledgeFile = await this.prisma.knowledgeFile.findUnique({
      where: { id },
    });
    if (!knowledgeFile) {
      throw new NotFoundException("Knowledge file not found");
    }
    assertTenantScopedAccess(
      knowledgeFile,
      tenantContext,
      "Knowledge file is outside tenant context",
    );
    const [file, chunks] = await Promise.all([
      this.prisma.fileAsset.findUnique({
        where: { id: knowledgeFile.fileId },
      }),
      this.prisma.knowledgeChunk.findMany({
        where: { knowledgeFileId: knowledgeFile.id },
        select: {
          id: true,
          appId: true,
          tenantId: true,
          knowledgeBaseId: true,
          knowledgeFileId: true,
          chunkIndex: true,
          content: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { chunkIndex: "asc" },
        take: 500,
      }),
    ]);
    return {
      knowledgeFile: {
        ...knowledgeFile,
        errorMessage: this.redactText(knowledgeFile.errorMessage),
      },
      file,
      chunks,
      chunksTruncated: chunks.length === 500,
    };
  }

  async knowledgeChunks(
    query: ListKnowledgeChunksDto,
    tenantContext?: TenantContext,
  ) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.KnowledgeChunkWhereInput = {
      ...scope,
      knowledgeBaseId: query.knowledgeBaseId,
      knowledgeFileId: query.knowledgeFileId,
      content: query.q ? { contains: query.q, mode: "insensitive" } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.knowledgeChunk.findMany({
        where,
        skip,
        take,
        select: {
          id: true,
          appId: true,
          tenantId: true,
          knowledgeBaseId: true,
          knowledgeFileId: true,
          chunkIndex: true,
          content: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.knowledgeChunk.count({ where }),
    ]);
    return {
      items,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async knowledgeIntegrity(
    query: KnowledgeIntegrityQueryDto,
    tenantContext?: TenantContext,
  ) {
    const scope = tenantScopedQuery(query, tenantContext);
    const limit = Math.min(200, Math.max(1, query.limit ?? 50));
    const knowledgeFiles = await this.prisma.knowledgeFile.findMany({
      where: scope,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
    });
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        ...scope,
        id: { in: knowledgeFiles.map((item) => item.fileId) },
      },
    });
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
    const results: Array<{
      knowledgeFileId: string;
      fileId: string;
      fileName: string | null;
      status: "present" | "missing" | "embedded" | "unsupported" | "error";
      detail?: string;
    }> = [];
    for (const knowledgeFile of knowledgeFiles) {
      const asset = assetsById.get(knowledgeFile.fileId);
      if (!asset) {
        results.push({
          knowledgeFileId: knowledgeFile.id,
          fileId: knowledgeFile.fileId,
          fileName: null,
          status: "missing",
          detail: "FileAsset record is missing",
        });
        continue;
      }
      try {
        const probe = await this.probeFileAsset(asset);
        results.push({
          knowledgeFileId: knowledgeFile.id,
          fileId: asset.id,
          fileName: asset.fileName,
          ...probe,
        });
      } catch (error) {
        results.push({
          knowledgeFileId: knowledgeFile.id,
          fileId: asset.id,
          fileName: asset.fileName,
          status: "error",
          detail: this.redactText(
            error instanceof Error ? error.message : "Storage probe failed",
          ),
        });
      }
    }
    const counts = results.reduce<Record<string, number>>((result, item) => {
      result[item.status] = (result[item.status] ?? 0) + 1;
      return result;
    }, {});
    return {
      scanned: results.length,
      limit,
      truncated: results.length === limit,
      counts,
      items: results,
    };
  }

  async usageSummary(
    query: KnowledgeUsageSummaryDto,
    tenantContext?: TenantContext,
  ) {
    const scope = tenantScopedQuery(query, tenantContext);
    const createdAt = this.dateRange(query.from, query.to);
    const where: Prisma.RagQueryLogWhereInput = {
      ...scope,
      ...(createdAt ? { createdAt } : {}),
    };
    const [total, logs] = await Promise.all([
      this.prisma.ragQueryLog.count({ where }),
      this.prisma.ragQueryLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5_000,
        select: {
          id: true,
          appId: true,
          tenantId: true,
          knowledgeBaseId: true,
          query: true,
          matchedChunks: true,
          latencyMs: true,
          createdAt: true,
        },
      }),
    ]);
    let hitCount = 0;
    let missCount = 0;
    let latencySum = 0;
    let latencyCount = 0;
    const latencies: number[] = [];
    const baseCounts = new Map<string, number>();
    const fileCounts = new Map<string, number>();
    const retrievedFileIds = new Set<string>();
    const recentMisses: Array<{
      id: string;
      query: string;
      knowledgeBaseId: string | null;
      createdAt: Date;
    }> = [];
    for (const log of logs) {
      const matched = Array.isArray(log.matchedChunks)
        ? (log.matchedChunks as Array<Record<string, unknown>>)
        : [];
      if (matched.length) {
        hitCount += 1;
      } else {
        missCount += 1;
        if (recentMisses.length < 10) {
          recentMisses.push({
            id: log.id,
            query: this.redactText(log.query) ?? "",
            knowledgeBaseId: log.knowledgeBaseId,
            createdAt: log.createdAt,
          });
        }
      }
      const matchedBaseIds = new Set<string>();
      if (log.knowledgeBaseId) matchedBaseIds.add(log.knowledgeBaseId);
      for (const source of matched) {
        const knowledgeBaseId =
          typeof source.knowledgeBaseId === "string"
            ? source.knowledgeBaseId
            : log.knowledgeBaseId;
        const knowledgeFileId =
          typeof source.knowledgeFileId === "string"
            ? source.knowledgeFileId
            : undefined;
        if (knowledgeBaseId) matchedBaseIds.add(knowledgeBaseId);
        if (knowledgeFileId) {
          retrievedFileIds.add(knowledgeFileId);
          fileCounts.set(
            knowledgeFileId,
            (fileCounts.get(knowledgeFileId) ?? 0) + 1,
          );
        }
      }
      for (const knowledgeBaseId of matchedBaseIds) {
        baseCounts.set(
          knowledgeBaseId,
          (baseCounts.get(knowledgeBaseId) ?? 0) + 1,
        );
      }
      if (typeof log.latencyMs === "number" && Number.isFinite(log.latencyMs)) {
        latencySum += log.latencyMs;
        latencyCount += 1;
        latencies.push(log.latencyMs);
      }
    }
    latencies.sort((left, right) => left - right);
    const p95Index =
      latencies.length > 0
        ? Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)
        : -1;
    const topBaseIds = [...baseCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10);
    const topFileIds = [...fileCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10);
    const [baseRecords, fileRecords, allFiles] = await Promise.all([
      this.prisma.knowledgeBase.findMany({
        where: { id: { in: topBaseIds.map(([id]) => id) } },
        select: { id: true, name: true },
      }),
      this.prisma.knowledgeFile.findMany({
        where: { id: { in: topFileIds.map(([id]) => id) } },
        select: { id: true, fileId: true },
      }),
      this.prisma.knowledgeFile.findMany({
        where: scope,
        select: { id: true, fileId: true },
        take: 1_000,
      }),
    ]);
    const baseNames = new Map(baseRecords.map((base) => [base.id, base.name]));
    const fileAssetIds = [
      ...new Set([
        ...fileRecords.map((file) => file.fileId),
        ...allFiles.map((file) => file.fileId),
      ]),
    ];
    const fileAssets = await this.prisma.fileAsset.findMany({
      where: { id: { in: fileAssetIds } },
      select: { id: true, fileName: true },
    });
    const assetNames = new Map(
      fileAssets.map((asset) => [asset.id, asset.fileName]),
    );
    const fileAssetById = new Map(
      fileRecords.map((file) => [file.id, file.fileId]),
    );
    return {
      total,
      sampled: logs.length,
      sampleTruncated: total > logs.length,
      hits: hitCount,
      misses: missCount,
      hitRate:
        logs.length > 0
          ? Math.round((hitCount / logs.length) * 10_000) / 100
          : 0,
      avgLatencyMs:
        latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
      p95LatencyMs: p95Index >= 0 ? latencies[p95Index] : null,
      topKnowledgeBases: topBaseIds.map(([id, count]) => ({
        id,
        name: baseNames.get(id) ?? null,
        count,
      })),
      topFiles: topFileIds.map(([id, count]) => ({
        knowledgeFileId: id,
        fileId: fileAssetById.get(id) ?? null,
        fileName: assetNames.get(fileAssetById.get(id) ?? "") ?? null,
        count,
      })),
      coldFiles: allFiles
        .filter((file) => !retrievedFileIds.has(file.id))
        .slice(0, 20)
        .map((file) => ({
          knowledgeFileId: file.id,
          fileId: file.fileId,
          fileName: assetNames.get(file.fileId) ?? null,
        })),
      recentMisses,
    };
  }

  async publicBases(query: RagScopeQueryDto, tenantContext?: TenantContext) {
    const appId = this.resolveAdminAppId(query.appId, tenantContext);
    return this.prisma.knowledgeBase.findMany({
      where: {
        appId,
        tenantId: null,
        visibility: "public",
        deletedAt: null,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  async createPublicBase(
    body: CreatePublicKnowledgeBaseDto,
    tenantContext?: TenantContext,
  ) {
    this.assertCanManagePublicKnowledge(tenantContext);
    const appId = this.resolveAdminAppId(body.appId, tenantContext);
    await this.ensureAppTenant(appId, null);
    return this.prisma.knowledgeBase.create({
      data: {
        appId,
        tenantId: null,
        name: body.name.trim(),
        description: body.description?.trim(),
        visibility: "public",
        status: "active",
        config: body.config as never,
        createdBy: tenantContext?.userId,
      },
    });
  }

  async updatePublicBase(
    id: string,
    body: UpdatePublicKnowledgeBaseDto,
    tenantContext?: TenantContext,
  ) {
    this.assertCanManagePublicKnowledge(tenantContext);
    const current = await this.findBaseOrThrow(id);
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    if (current.tenantId !== null || current.visibility !== "public") {
      throw new ForbiddenException("Knowledge base is not a public base");
    }
    return this.prisma.knowledgeBase.update({
      where: { id },
      data: omitUndefined({
        name: body.name?.trim(),
        description: body.description?.trim(),
        config: body.config as never,
        status: body.status as never,
      }),
    });
  }

  async publicDocuments(
    knowledgeBaseId: string,
    query: ListPublicKnowledgeDocumentsDto,
    tenantContext?: TenantContext,
  ) {
    const knowledgeBase =
      await this.findPublicBaseOrThrow(knowledgeBaseId);
    this.assertKnowledgeBaseAccess(knowledgeBase, tenantContext);
    const { skip, take } = buildPagination(query);
    const manageable = this.canManagePublicKnowledge(
      tenantContext,
      knowledgeBase.appId,
    );
    const search = query.q?.trim();
    const where: Prisma.PublicKnowledgeDocumentWhereInput = {
      knowledgeBaseId,
      appId: knowledgeBase.appId,
      deletedAt: null,
      status: manageable
        ? (query.status as never)
        : "published",
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { summary: { contains: search, mode: "insensitive" } },
              { content: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.publicKnowledgeDocument.findMany({
        where,
        skip,
        take,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.publicKnowledgeDocument.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async publicDocument(id: string, tenantContext?: TenantContext) {
    const document = await this.findPublicDocumentOrThrow(id);
    const knowledgeBase = await this.findPublicBaseOrThrow(
      document.knowledgeBaseId,
    );
    this.assertKnowledgeBaseAccess(knowledgeBase, tenantContext);
    if (
      document.status !== "published" &&
      !this.canManagePublicKnowledge(tenantContext, document.appId)
    ) {
      throw new NotFoundException("Public knowledge document not found");
    }
    return document;
  }

  async createPublicDocument(
    knowledgeBaseId: string,
    body: CreatePublicKnowledgeDocumentDto,
    tenantContext?: TenantContext,
  ) {
    const knowledgeBase =
      await this.findPublicBaseOrThrow(knowledgeBaseId);
    this.assertCanManagePublicKnowledge(tenantContext, knowledgeBase.appId);
    if (body.status === "published") {
      throw new BadRequestException(
        "Create the document as a draft and publish it through the publish endpoint",
      );
    }
    await this.assertPublicDocumentSlugAvailable(
      knowledgeBaseId,
      body.slug,
    );
    const document = await this.prisma.publicKnowledgeDocument.create({
      data: {
        appId: knowledgeBase.appId,
        knowledgeBaseId,
        title: body.title.trim(),
        slug: this.normalizePublicDocumentSlug(body.slug),
        summary: this.cleanOptionalText(body.summary),
        content: body.content.trim(),
        status: body.status === "archived" ? "archived" : "draft",
        createdBy: tenantContext?.userId,
        updatedBy: tenantContext?.userId,
      },
    });
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.create",
      resourceId: document.id,
      after: {
        knowledgeBaseId,
        title: document.title,
        slug: document.slug,
        status: document.status,
      },
    });
    return document;
  }

  async updatePublicDocument(
    id: string,
    body: UpdatePublicKnowledgeDocumentDto,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findPublicDocumentOrThrow(id);
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    if (body.status === "published") {
      throw new BadRequestException(
        "Publish the document through the publish endpoint",
      );
    }
    if (body.slug !== undefined) {
      await this.assertPublicDocumentSlugAvailable(
        current.knowledgeBaseId,
        body.slug,
        id,
      );
    }
    const contentChanged = [
      body.title,
      body.slug,
      body.summary,
      body.content,
    ].some((value) => value !== undefined);
    const requestedStatus = body.status;
    const nextStatus =
      requestedStatus === "archived"
        ? "archived"
        : requestedStatus === "draft"
          ? "draft"
          : current.status === "published" && contentChanged
            ? "draft"
            : current.status;
    const document = await this.prisma.publicKnowledgeDocument.update({
      where: { id },
      data: omitUndefined({
        title: body.title?.trim(),
        slug:
          body.slug === undefined
            ? undefined
            : this.normalizePublicDocumentSlug(body.slug),
        summary:
          body.summary === undefined
            ? undefined
            : this.cleanOptionalText(body.summary),
        content: body.content?.trim(),
        status: nextStatus,
        updatedBy: tenantContext?.userId,
      }),
    });
    if (
      nextStatus !== "published" ||
      requestedStatus === "draft" ||
      requestedStatus === "archived"
    ) {
      await this.prisma.knowledgeChunk.deleteMany({
        where: { publicDocumentId: id },
      });
    }
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.update",
      resourceId: id,
      before: {
        title: current.title,
        slug: current.slug,
        status: current.status,
        version: current.version,
      },
      after: {
        title: document.title,
        slug: document.slug,
        status: document.status,
        version: document.version,
      },
    });
    return document;
  }

  async publishPublicDocument(
    id: string,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findPublicDocumentOrThrow(id);
    const knowledgeBase = await this.findPublicBaseOrThrow(
      current.knowledgeBaseId,
    );
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    if (knowledgeBase.deletedAt || knowledgeBase.status !== "active") {
      throw new BadRequestException(
        "Public knowledge base is not active",
      );
    }
    const ragConfig = await this.getEffectiveRagConfig({
      appId: knowledgeBase.appId,
      tenantId: null,
      knowledgeBaseId: knowledgeBase.id,
    });
    const chunks = this.splitText(
      current.content,
      ragConfig.effective,
    );
    if (!chunks.length) {
      throw new BadRequestException(
        "Public knowledge document content is empty",
      );
    }
    const embeddings: number[][] = [];
    for (const chunk of chunks) {
      embeddings.push(
        await this.embedForScope(
          knowledgeBase.appId,
          null,
          chunk,
        ),
      );
    }
    const version = current.version + 1;
    const publishedAt = new Date();
    let document;
    try {
      document = await this.prisma.$transaction(async (tx) => {
        await tx.publicKnowledgeDocumentVersion.create({
          data: {
            documentId: current.id,
            version,
            title: current.title,
            summary: current.summary,
            content: current.content,
            createdBy: tenantContext?.userId,
          },
        });
        const updated = await tx.publicKnowledgeDocument.update({
          where: { id: current.id },
          data: {
            status: "published",
            version,
            publishedAt,
            updatedBy: tenantContext?.userId,
          },
        });
        await tx.knowledgeChunk.deleteMany({
          where: { publicDocumentId: current.id },
        });
        for (const [index, content] of chunks.entries()) {
          const chunk = await tx.knowledgeChunk.create({
            data: {
              appId: knowledgeBase.appId,
              tenantId: null,
              knowledgeBaseId: knowledgeBase.id,
              publicDocumentId: current.id,
              chunkIndex: index,
              content,
              embedding: embeddings[index] as never,
              metadata: {
                publicDocumentId: current.id,
                publicDocumentTitle: current.title,
                publicDocumentSlug: current.slug,
                publicDocumentVersion: version,
              },
            },
          });
          await tx.$executeRaw`
            UPDATE "knowledge_chunks"
            SET "embedding_vector" = ${this.toVectorLiteral(embeddings[index])}::vector
            WHERE "id" = ${chunk.id}
          `;
        }
        return updated;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException(
          "Public knowledge document was published concurrently",
        );
      }
      throw error;
    }
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.publish",
      resourceId: id,
      before: {
        status: current.status,
        version: current.version,
      },
      after: {
        status: document.status,
        version: document.version,
        chunksCreated: chunks.length,
      },
    });
    return document;
  }

  async archivePublicDocument(
    id: string,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findPublicDocumentOrThrow(id);
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    const document = await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({
        where: { publicDocumentId: id },
      });
      return tx.publicKnowledgeDocument.update({
        where: { id },
        data: {
          status: "archived",
          updatedBy: tenantContext?.userId,
        },
      });
    });
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.archive",
      resourceId: id,
      before: { status: current.status },
      after: { status: document.status },
    });
    return document;
  }

  async deletePublicDocument(
    id: string,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findPublicDocumentOrThrow(id);
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    const deletedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({
        where: { publicDocumentId: id },
      });
      await tx.publicKnowledgeDocument.update({
        where: { id },
        data: {
          status: "archived",
          deletedAt,
          updatedBy: tenantContext?.userId,
        },
      });
    });
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.delete",
      resourceId: id,
      before: {
        title: current.title,
        status: current.status,
        version: current.version,
      },
      after: { deleted: true },
    });
    return { deleted: true, id };
  }

  async publicDocumentVersions(
    id: string,
    tenantContext?: TenantContext,
  ) {
    const document = await this.findPublicDocumentOrThrow(id);
    this.assertCanManagePublicKnowledge(
      tenantContext,
      document.appId,
    );
    return this.prisma.publicKnowledgeDocumentVersion.findMany({
      where: { documentId: id },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    });
  }

  async restorePublicDocumentVersion(
    id: string,
    version: number,
    tenantContext?: TenantContext,
  ) {
    const current = await this.findPublicDocumentOrThrow(id);
    this.assertCanManagePublicKnowledge(tenantContext, current.appId);
    const snapshot =
      await this.prisma.publicKnowledgeDocumentVersion.findUnique({
        where: {
          documentId_version: {
            documentId: id,
            version,
          },
        },
      });
    if (!snapshot) {
      throw new NotFoundException(
        "Public knowledge document version not found",
      );
    }
    const document = await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({
        where: { publicDocumentId: id },
      });
      return tx.publicKnowledgeDocument.update({
        where: { id },
        data: {
          title: snapshot.title,
          summary: snapshot.summary,
          content: snapshot.content,
          status: "draft",
          updatedBy: tenantContext?.userId,
        },
      });
    });
    await this.writeKnowledgeAudit({
      tenantContext,
      action: "knowledge.public.document.restore",
      resourceId: id,
      before: {
        status: current.status,
        version: current.version,
      },
      after: {
        status: document.status,
        restoredVersion: version,
      },
    });
    return document;
  }

  async publicDocumentUsage(
    knowledgeBaseId: string,
    query: PublicKnowledgeUsageQueryDto,
    tenantContext?: TenantContext,
  ) {
    const knowledgeBase =
      await this.findPublicBaseOrThrow(knowledgeBaseId);
    this.assertCanManagePublicKnowledge(
      tenantContext,
      knowledgeBase.appId,
    );
    const createdAt = this.dateRange(query.from, query.to);
    const where: Prisma.RagQueryLogWhereInput = {
      appId: knowledgeBase.appId,
      createdAt,
    };
    const [totalQueries, logs] = await Promise.all([
      this.prisma.ragQueryLog.count({ where }),
      this.prisma.ragQueryLog.findMany({
        where,
        take: 20_000,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          tenantId: true,
          userId: true,
          query: true,
          matchedChunks: true,
          latencyMs: true,
          createdAt: true,
        },
      }),
    ]);
    const entries = logs.flatMap((log) => {
      const matches = Array.isArray(log.matchedChunks)
        ? log.matchedChunks
        : [];
      return matches
        .map((match) => {
          if (!match || typeof match !== "object" || Array.isArray(match)) {
            return null;
          }
          const source = match as Record<string, unknown>;
          const documentId = this.publicDocumentIdFromSource(source);
          if (!documentId) return null;
          return {
            log,
            source,
            documentId,
          };
        })
        .filter(
          (
            item,
          ): item is {
            log: (typeof logs)[number];
            source: Record<string, unknown>;
            documentId: string;
          } => Boolean(item),
        );
    });
    const documentIds = [
      ...new Set(entries.map((entry) => entry.documentId)),
    ];
    const documents = documentIds.length
      ? await this.prisma.publicKnowledgeDocument.findMany({
          where: {
            id: { in: documentIds },
            knowledgeBaseId,
          },
          select: {
            id: true,
            title: true,
            slug: true,
            status: true,
            version: true,
          },
        })
      : [];
    const documentById = new Map(
      documents.map((document) => [document.id, document]),
    );
    const counts = new Map<string, number>();
    const hitQueryIds = new Set<string>();
    for (const entry of entries) {
      if (!documentById.has(entry.documentId)) continue;
      counts.set(
        entry.documentId,
        (counts.get(entry.documentId) ?? 0) + 1,
      );
      hitQueryIds.add(entry.log.id);
    }
    const topDocuments = [...counts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 20)
      .map(([documentId, hits]) => ({
        documentId,
        ...(documentById.get(documentId) ?? {
          title: null,
          slug: null,
          status: null,
          version: null,
        }),
        hits,
      }));
    const recentHits = entries
      .filter((entry) => documentById.has(entry.documentId))
      .slice(0, 30)
      .map((entry) => ({
        id: `${entry.log.id}:${entry.documentId}:${String(
          entry.source.chunkId ?? "",
        )}`,
        queryLogId: entry.log.id,
        query: entry.log.query,
        tenantId: entry.log.tenantId,
        userId: entry.log.userId,
        documentId: entry.documentId,
        documentTitle:
          documentById.get(entry.documentId)?.title ?? null,
        chunkId:
          typeof entry.source.chunkId === "string"
            ? entry.source.chunkId
            : null,
        score: Number(entry.source.score ?? 0),
        latencyMs: entry.log.latencyMs,
        createdAt: entry.log.createdAt,
      }));
    return {
      knowledgeBaseId,
      totalQueries,
      sampledQueries: logs.length,
      sampleTruncated: totalQueries > logs.length,
      hitQueries: hitQueryIds.size,
      hitRate:
        logs.length > 0
          ? Math.round((hitQueryIds.size / logs.length) * 10_000) / 100
          : 0,
      publicChunkHits: entries.filter((entry) =>
        documentById.has(entry.documentId),
      ).length,
      topDocuments,
      recentHits,
    };
  }

  async parseQueuedFile(
    input: {
      knowledgeBaseId: string;
      knowledgeFileId: string;
      fileId: string;
      taskId?: string;
    },
    attemptsMade = 0,
    maxAttempts = 1,
  ) {
    const claimed = await this.prisma.knowledgeFile.updateMany({
      where: {
        id: input.knowledgeFileId,
        parseStatus: {
          in: ["pending", "failed"],
        },
      },
      data: {
        parseStatus: "running",
        errorMessage: null,
      },
    });
    if (claimed.count !== 1) {
      const current = await this.prisma.knowledgeFile.findUnique({
        where: { id: input.knowledgeFileId },
      });
      if (!current || current.parseStatus === "cancelled") {
        await this.markTaskCancelled(
          input.taskId,
          "Knowledge file parsing was cancelled",
        );
      }
      return {
        skipped: true,
        reason: current?.parseStatus ?? "deleted",
      };
    }
    await this.markTaskRunning(input.taskId);
    try {
      const [knowledgeBase, knowledgeFile, file] = await Promise.all([
        this.findBaseOrThrow(input.knowledgeBaseId),
        this.prisma.knowledgeFile.findUnique({
          where: { id: input.knowledgeFileId },
        }),
        this.prisma.fileAsset.findUnique({ where: { id: input.fileId } }),
      ]);
      if (!knowledgeFile)
        throw new NotFoundException("Knowledge file not found");
      if (!file) throw new NotFoundException("File asset not found");
      const text = await this.loadText(file);
      const ragConfig = await this.getEffectiveRagConfig({
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        knowledgeBaseId: knowledgeBase.id,
      });
      const chunks = this.splitText(text, ragConfig.effective);
      if (!chunks.length) throw new BadRequestException("Parsed file is empty");
      await this.replaceChunks(knowledgeBase, knowledgeFile.id, file, chunks);
      await this.prisma.knowledgeFile.update({
        where: { id: knowledgeFile.id },
        data: { parseStatus: "succeeded", errorMessage: null },
      });
      await this.markTaskSucceeded(input.taskId, {
        chunksCreated: chunks.length,
      });
      return { chunksCreated: chunks.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Parse failed";
      const finalAttempt = attemptsMade + 1 >= maxAttempts;
      await this.prisma.knowledgeFile.updateMany({
        where: {
          id: input.knowledgeFileId,
          parseStatus: "running",
        },
        data: {
          parseStatus: finalAttempt ? "failed" : "pending",
          errorMessage: message,
        },
      });
      if (finalAttempt) {
        await this.markTaskFailed(input.taskId, message);
      } else {
        await this.markTaskPendingAfterRetry(input.taskId, message);
      }
      throw error;
    }
  }

  async rebuildQueuedIndex(input: {
    knowledgeBaseId: string;
    taskId?: string;
    indexVersionId?: string;
  }) {
    await this.markTaskRunning(input.taskId);
    let indexVersionId: string | null = null;
    try {
      const knowledgeBase = await this.findBaseOrThrow(input.knowledgeBaseId);
      const indexVersion = await this.resolveIndexVersionForRebuild(
        input,
        knowledgeBase,
      );
      indexVersionId = indexVersion.id;
      if (indexVersion.status === "succeeded") {
        await this.markTaskSucceeded(input.taskId, {
          chunksRebuilt: indexVersion.chunkCount,
          skipped: true,
        });
        return {
          chunksRebuilt: indexVersion.chunkCount,
          skipped: true,
        };
      }
      await this.prisma.knowledgeIndexVersion.update({
        where: { id: indexVersion.id },
        data: {
          status: "running",
          startedAt: new Date(),
          completedAt: null,
          errorMessage: null,
        },
      });
      const chunks = await this.prisma.knowledgeChunk.findMany({
        where: { knowledgeBaseId: input.knowledgeBaseId },
        select: { id: true, content: true },
      });
      for (const chunk of chunks) {
        const embedding = await this.embedForScope(
          knowledgeBase.appId,
          knowledgeBase.tenantId,
          chunk.content,
        );
        await this.prisma.knowledgeChunk.update({
          where: { id: chunk.id },
          data: { embedding: embedding as never },
        });
        await this.prisma.$executeRaw`
          UPDATE "knowledge_chunks"
          SET "embedding_vector" = ${this.toVectorLiteral(embedding)}::vector
          WHERE "id" = ${chunk.id}
        `;
      }
      await this.prisma.knowledgeIndexVersion.update({
        where: { id: indexVersion.id },
        data: {
          status: "succeeded",
          chunkCount: chunks.length,
          errorMessage: null,
          completedAt: new Date(),
        },
      });
      await this.markTaskSucceeded(input.taskId, {
        chunksRebuilt: chunks.length,
        indexVersion: indexVersion.version,
      });
      return {
        chunksRebuilt: chunks.length,
        indexVersion: indexVersion.version,
      };
    } catch (error) {
      const message = this.safeIndexErrorMessage(error);
      if (indexVersionId) {
        await this.prisma.knowledgeIndexVersion
          .update({
            where: { id: indexVersionId },
            data: {
              status: "failed",
              errorMessage: message,
              completedAt: new Date(),
            },
          })
          .catch(() => undefined);
      }
      await this.markTaskFailed(input.taskId, message);
      throw error;
    }
  }

  async ragQuery(
    body: OpenRagQueryDto,
    request: AuthenticatedRequest,
    requiredScope: "rag:query" | "knowledge:query",
  ) {
    const startedAt = Date.now();
    const apiKey = await authenticateOpenApiKey(
      this.prisma,
      this.moduleRegistry,
      request,
      {
        moduleId: "knowledge",
        requiredScope,
        acceptedScopes: ["rag:query", "rag:*", "knowledge:query"],
      },
    );
    if (!apiKey.tenantId) {
      throw new ForbiddenException(
        "RAG open API requires a tenant-bound API key",
      );
    }
    const query = body.query.trim();
    if (!query) throw new BadRequestException("Query is required");

    const knowledgeBase = body.knowledgeBaseId
      ? await this.findBaseForApiKey(body.knowledgeBaseId, apiKey)
      : null;
    const effectiveConfig = await this.getEffectiveRagConfig({
      appId: apiKey.appId,
      tenantId: apiKey.tenantId,
      knowledgeBaseId: knowledgeBase?.id ?? null,
    });
    const topK = body.topK ?? effectiveConfig.effective.topK;
    const candidates = await this.searchChunksByScope({
      appId: apiKey.appId,
      tenantId: apiKey.tenantId,
      knowledgeBaseId: knowledgeBase?.id,
      query,
      candidateLimit: Math.min(
        200,
        Math.max(topK, topK * effectiveConfig.effective.searchDepth),
      ),
    });
    const chunks = this.rankChunks(
      query,
      candidates,
      effectiveConfig.effective.minScore,
      effectiveConfig.effective.rerank,
    ).slice(0, topK);
    const sources = await this.presentSources(chunks);
    const log = await this.prisma.ragQueryLog.create({
      data: {
        appId: apiKey.appId,
        tenantId: apiKey.tenantId,
        knowledgeBaseId: knowledgeBase?.id,
        query,
        matchedChunks: sources as never,
        latencyMs: Date.now() - startedAt,
      },
    });

    return {
      id: log.id,
      status: "succeeded",
      answer: this.buildExtractiveAnswer(sources),
      sources,
      citations: this.toCitations(sources),
    };
  }

  private async findUploadableKnowledgeBase(
    knowledgeBaseId: string,
    tenantContext?: TenantContext,
  ) {
    const knowledgeBase = await this.findBaseOrThrow(knowledgeBaseId);
    assertTenantScopedAccess(
      knowledgeBase,
      tenantContext,
      "Knowledge base is outside tenant context",
    );
    if (knowledgeBase.deletedAt || knowledgeBase.status !== "active") {
      throw new BadRequestException({
        code: "KNOWLEDGE_BASE_NOT_UPLOADABLE",
        message: "Knowledge base is not active",
      });
    }
    return knowledgeBase;
  }

  private async storeUploadObject(
    knowledgeBase: KnowledgeBase,
    normalized: NormalizedKnowledgeUpload,
  ) {
    if (!this.objectStorage) {
      throw new ServiceUnavailableException({
        code: "KNOWLEDGE_STORAGE_UNAVAILABLE",
        message: "Knowledge object storage is unavailable",
      });
    }
    return this.objectStorage.upload({
      appId: knowledgeBase.appId,
      tenantId: knowledgeBase.tenantId,
      knowledgeBaseId: knowledgeBase.id,
      file: normalized,
    });
  }

  private async persistStoredUpload(input: {
    knowledgeBase: KnowledgeBase;
    normalized: NormalizedKnowledgeUpload;
    stored: Awaited<
      ReturnType<KnowledgeObjectStorageService["upload"]>
    >;
    notes?: string;
    tenantContext?: TenantContext;
    uploadSource: "multipart" | "batch";
    deduplicate: boolean;
  }): Promise<PersistedKnowledgeUpload> {
    let persisted: PersistedKnowledgeUpload;
    try {
      persisted = await this.prisma.$transaction(async (tx) => {
        if (input.deduplicate) {
          if (typeof tx.$queryRaw === "function") {
            const lockKey = `knowledge-upload:${input.knowledgeBase.id}:${input.normalized.hash}`;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint))`;
          }
          const existingFileId = await this.findExistingFileIdByHash(
            tx,
            input.knowledgeBase,
            input.normalized.hash,
          );
          if (existingFileId) {
            return { duplicate: true as const, existingFileId };
          }
        }
        const file = await tx.fileAsset.create({
          data: {
            appId: input.knowledgeBase.appId,
            tenantId: input.knowledgeBase.tenantId,
            bucket: input.stored.bucket,
            objectKey: input.stored.objectKey,
            fileName: input.normalized.fileName,
            mimeType: input.normalized.mimeType,
            sizeBytes: input.normalized.sizeBytes,
            hash: input.normalized.hash,
            metadata: {
              storagePurpose: input.stored.storagePurpose,
              uploadSource:
                input.uploadSource === "batch"
                  ? "multipart-batch"
                  : "multipart",
              notes: input.notes?.trim() || null,
            },
            createdBy: input.tenantContext?.userId,
          },
        });
        const knowledgeFile = await tx.knowledgeFile.create({
          data: {
            appId: input.knowledgeBase.appId,
            tenantId: input.knowledgeBase.tenantId,
            knowledgeBaseId: input.knowledgeBase.id,
            fileId: file.id,
            parseStatus: "pending",
          },
        });
        const task = await tx.task.create({
          data: {
            appId: input.knowledgeBase.appId,
            tenantId: input.knowledgeBase.tenantId,
            taskType: "knowledge.parse_file",
            status: "pending",
            payload: {
              knowledgeBaseId: input.knowledgeBase.id,
              knowledgeFileId: knowledgeFile.id,
              fileId: file.id,
            },
          },
        });
        return {
          duplicate: false as const,
          file,
          knowledgeFile,
          taskId: task.id,
        };
      });
    } catch (error) {
      await this.deleteStoredUpload(input.stored);
      throw error;
    }
    if (persisted.duplicate) {
      await this.deleteStoredUpload(input.stored);
    }
    return persisted;
  }

  private async uploadBatchFile(input: {
    knowledgeBase: KnowledgeBase;
    normalized: NormalizedKnowledgeUpload;
    notes?: string;
    tenantContext?: TenantContext;
    request?: AuthenticatedRequest;
  }): Promise<KnowledgeBatchUploadItem> {
    let stored: Awaited<
      ReturnType<KnowledgeObjectStorageService["upload"]>
    >;
    try {
      stored = await this.storeUploadObject(
        input.knowledgeBase,
        input.normalized,
      );
    } catch (error) {
      return {
        fileName: input.normalized.fileName,
        status: "failed",
        fileId: null,
        reason: safeKnowledgeUploadReason(
          error,
          "KNOWLEDGE_STORAGE_WRITE_FAILED",
        ),
      };
    }

    let persisted: PersistedKnowledgeUpload;
    try {
      persisted = await this.persistStoredUpload({
        knowledgeBase: input.knowledgeBase,
        normalized: input.normalized,
        stored,
        notes: input.notes,
        tenantContext: input.tenantContext,
        uploadSource: "batch",
        deduplicate: true,
      });
    } catch (error) {
      return {
        fileName: input.normalized.fileName,
        status: "failed",
        fileId: null,
        reason: safeKnowledgeUploadReason(
          error,
          "KNOWLEDGE_FILE_PERSIST_FAILED",
        ),
      };
    }
    if (persisted.duplicate) {
      return {
        fileName: input.normalized.fileName,
        status: "rejected",
        fileId: persisted.existingFileId,
        reason: knowledgeUploadReason("KNOWLEDGE_FILE_DUPLICATE"),
      };
    }

    try {
      const queued = await this.enqueueParsedFile({
        knowledgeBase: input.knowledgeBase,
        file: persisted.file,
        knowledgeFileId: persisted.knowledgeFile.id,
        taskId: persisted.taskId,
      });
      await this.writeUploadedFileAudit({
        request: input.request,
        tenantContext: input.tenantContext,
        knowledgeBaseId: input.knowledgeBase.id,
        file: persisted.file,
        knowledgeFileId: persisted.knowledgeFile.id,
        taskId: persisted.taskId,
        jobId: queued.jobId,
        uploadSource: "batch",
      });
      return {
        fileName: input.normalized.fileName,
        status: "created",
        fileId: persisted.file.id,
        reason: null,
      };
    } catch (error) {
      return {
        fileName: input.normalized.fileName,
        status: "failed",
        fileId: persisted.file.id,
        reason: safeKnowledgeUploadReason(
          error,
          "KNOWLEDGE_PARSE_QUEUE_UNAVAILABLE",
        ),
      };
    }
  }

  private async findExistingUploadHashes(
    knowledgeBase: KnowledgeBase,
    hashes: string[],
  ) {
    const uniqueHashes = [...new Set(hashes)];
    if (!uniqueHashes.length) return new Map<string, string>();
    const knowledgeFiles = await this.prisma.knowledgeFile.findMany({
      where: {
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        knowledgeBaseId: knowledgeBase.id,
      },
      select: { fileId: true },
    });
    if (!knowledgeFiles.length) return new Map<string, string>();
    const assets = await this.prisma.fileAsset.findMany({
      where: {
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        id: { in: knowledgeFiles.map((item) => item.fileId) },
        hash: { in: uniqueHashes },
        deletedAt: null,
      },
      select: { id: true, hash: true },
    });
    const existing = new Map<string, string>();
    for (const asset of assets) {
      if (asset.hash && !existing.has(asset.hash)) {
        existing.set(asset.hash, asset.id);
      }
    }
    return existing;
  }

  private async findExistingFileIdByHash(
    tx: Prisma.TransactionClient,
    knowledgeBase: KnowledgeBase,
    hash: string,
  ) {
    const knowledgeFiles = await tx.knowledgeFile.findMany({
      where: {
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        knowledgeBaseId: knowledgeBase.id,
      },
      select: { fileId: true },
    });
    if (!knowledgeFiles.length) return null;
    const assets = await tx.fileAsset.findMany({
      where: {
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        id: { in: knowledgeFiles.map((item) => item.fileId) },
        hash,
        deletedAt: null,
      },
      select: { id: true },
      take: 1,
    });
    return assets[0]?.id ?? null;
  }

  private async deleteStoredUpload(stored: {
    bucket: string;
    objectKey: string;
  }) {
    await this.objectStorage
      ?.delete({
        bucket: stored.bucket,
        objectKey: stored.objectKey,
      })
      .catch(() => undefined);
  }

  private async writeUploadedFileAudit(input: {
    request?: AuthenticatedRequest;
    tenantContext?: TenantContext;
    knowledgeBaseId: string;
    file: FileAsset;
    knowledgeFileId: string;
    taskId: string;
    jobId?: string | number;
    uploadSource: "multipart" | "batch";
  }) {
    await this.writeKnowledgeAudit({
      request: input.request,
      tenantContext: input.tenantContext,
      action: "knowledge.file.upload",
      resourceId: input.knowledgeFileId,
      after: {
        knowledgeBaseId: input.knowledgeBaseId,
        fileId: input.file.id,
        fileName: input.file.fileName,
        sizeBytes: input.file.sizeBytes,
        mimeType: input.file.mimeType,
        hash: input.file.hash,
        taskId: input.taskId,
        jobId: input.jobId,
        ...(input.uploadSource === "batch"
          ? { uploadSource: "batch" }
          : {}),
      },
    });
  }

  private uploadedFileSize(file: UploadedKnowledgeFile | undefined) {
    const declared =
      file && Number.isFinite(file.size) ? Math.max(0, file.size) : 0;
    return Math.max(declared, file?.buffer?.byteLength ?? 0);
  }

  private async ensureAppTenant(appId: string, tenantId: string | null) {
    const app = await this.prisma.app.findUnique({ where: { id: appId } });
    if (!app) throw new BadRequestException("App not found");
    if (!tenantId) return;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new BadRequestException("Tenant not found");
    if (tenant.appId !== appId) {
      throw new BadRequestException("Tenant belongs to another app");
    }
  }

  private resolveKnowledgeWriteScope(
    body: { appId: string; tenantId?: string },
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) {
      return { appId: body.appId, tenantId: body.tenantId ?? null };
    }
    return requireTenantWriteScope(tenantContext);
  }

  private async resolveIndexVersionForRebuild(
    input: {
      knowledgeBaseId: string;
      taskId?: string;
      indexVersionId?: string;
    },
    knowledgeBase: KnowledgeBase,
  ): Promise<KnowledgeIndexVersion> {
    if (input.indexVersionId) {
      const existing = await this.prisma.knowledgeIndexVersion.findUnique({
        where: { id: input.indexVersionId },
      });
      if (
        !existing ||
        existing.appId !== knowledgeBase.appId ||
        existing.knowledgeBaseId !== knowledgeBase.id ||
        existing.tenantId !== knowledgeBase.tenantId
      ) {
        throw new NotFoundException(
          "Knowledge index rebuild version not found in knowledge base scope",
        );
      }
      if (existing.status === "cancelled") {
        throw new ConflictException({
          code: "KNOWLEDGE_INDEX_REBUILD_CANCELLED",
          message: "Knowledge index rebuild version has been cancelled",
        });
      }
      return existing;
    }

    if (input.taskId) {
      const byTask = await this.prisma.knowledgeIndexVersion.findFirst({
        where: {
          appId: knowledgeBase.appId,
          knowledgeBaseId: knowledgeBase.id,
          taskId: input.taskId,
        },
        orderBy: { version: "desc" },
      });
      if (byTask) return byTask;
    }

    const latest = await this.prisma.knowledgeIndexVersion.findFirst({
      where: { knowledgeBaseId: knowledgeBase.id },
      orderBy: { version: "desc" },
    });
    if (latest && ["pending", "running"].includes(latest.status)) {
      return latest;
    }
    return this.prisma.knowledgeIndexVersion.create({
      data: {
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        knowledgeBaseId: knowledgeBase.id,
        version: (latest?.version ?? 0) + 1,
        status: "pending",
        taskId: input.taskId,
      },
    });
  }

  private safeIndexErrorMessage(error: unknown) {
    const raw =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Knowledge index rebuild failed";
    return raw
      .replace(/(?:postgres(?:ql)?|redis):\/\/[^\s]+/gi, "[REDACTED_URL]")
      .replace(
        /(secret|token|password|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi,
        "$1=[REDACTED]",
      )
      .slice(0, 500);
  }

  private async findBaseOrThrow(id: string) {
    const knowledgeBase = await this.prisma.knowledgeBase.findUnique({
      where: { id },
    });
    if (!knowledgeBase) throw new NotFoundException("Knowledge base not found");
    return knowledgeBase;
  }

  private async findBaseForApiKey(id: string, apiKey: ApiKey) {
    const knowledgeBase = await this.findBaseOrThrow(id);
    if (
      knowledgeBase.appId !== apiKey.appId ||
      (knowledgeBase.tenantId && knowledgeBase.tenantId !== apiKey.tenantId)
    ) {
      throw new ForbiddenException("Knowledge base is outside API key scope");
    }
    return knowledgeBase;
  }

  private async searchChunksByScope(input: {
    appId: string;
    tenantId: string | null;
    knowledgeBaseId?: string;
    query: string;
    candidateLimit: number;
  }) {
    const baseIds = await this.allowedKnowledgeBaseIds(input);
    if (!baseIds.length) return [];
    const publishedDocumentIds =
      await this.publishedPublicDocumentIds(baseIds);
    const vectorChunks = await this.searchVectorChunksByScope(
      input,
      baseIds,
      publishedDocumentIds,
    );
    if (vectorChunks.length) return vectorChunks;
    const terms = this.queryTerms(input.query);
    const chunks = await this.prisma.knowledgeChunk.findMany({
      where: {
        appId: input.appId,
        knowledgeBaseId: { in: baseIds },
        AND: [
          {
            OR: [
              { knowledgeFileId: { not: null } },
              { publicDocumentId: { in: publishedDocumentIds } },
            ],
          },
        ],
        OR: terms.map((term) => ({
          content: { contains: term, mode: "insensitive" },
        })),
      },
      take: Math.min(200, Math.max(input.candidateLimit, 1)),
      orderBy: { createdAt: "desc" },
    });
    return chunks.map((chunk) => ({
      ...chunk,
      score: this.scoreChunk(input.query, chunk.content),
    }));
  }

  private async searchVectorChunksByScope(
    input: {
      appId: string;
      tenantId: string | null;
      query: string;
      candidateLimit: number;
    },
    baseIds: string[],
    publishedDocumentIds: string[],
  ): Promise<Array<KnowledgeChunk & { score?: number }>> {
    const vector = this.toVectorLiteral(
      await this.embedForScope(input.appId, input.tenantId, input.query),
    );
    try {
      const rows = await this.prisma.$queryRaw<
        Array<{
          id: string;
          appId: string;
          tenantId: string | null;
          knowledgeBaseId: string;
          knowledgeFileId: string | null;
          publicDocumentId: string | null;
          chunkIndex: number;
          content: string;
          embedding: unknown;
          metadata: unknown;
          createdAt: Date;
          score: number;
        }>
      >`
        SELECT
          "id",
          "app_id" AS "appId",
          "tenant_id" AS "tenantId",
          "knowledge_base_id" AS "knowledgeBaseId",
          "knowledge_file_id" AS "knowledgeFileId",
          "public_document_id" AS "publicDocumentId",
          "chunk_index" AS "chunkIndex",
          "content",
          "public_document_id" AS "publicDocumentId",
          "embedding",
          "metadata",
          "created_at" AS "createdAt",
          1 - ("embedding_vector" <=> ${vector}::vector) AS "score"
        FROM "knowledge_chunks"
        WHERE "app_id" = ${input.appId}
          AND "knowledge_base_id" = ANY(${baseIds}::text[])
          AND (
            "knowledge_file_id" IS NOT NULL
            OR "public_document_id" = ANY(${publishedDocumentIds}::text[])
          )
          AND "embedding_vector" IS NOT NULL
        ORDER BY "embedding_vector" <=> ${vector}::vector
        LIMIT ${Math.min(input.candidateLimit, 200)}
      `;
      return rows.map((row) => ({
        id: row.id,
        appId: row.appId,
        tenantId: row.tenantId,
        knowledgeBaseId: row.knowledgeBaseId,
        knowledgeFileId: row.knowledgeFileId,
        publicDocumentId: row.publicDocumentId,
        chunkIndex: row.chunkIndex,
        content: row.content,
        embedding: row.embedding as never,
        metadata: row.metadata as never,
        createdAt: row.createdAt,
        score: Number(row.score),
      }));
    } catch {
      return [];
    }
  }

  private async allowedKnowledgeBaseIds(input: {
    appId: string;
    tenantId: string | null;
    knowledgeBaseId?: string;
  }) {
    const bases = await this.prisma.knowledgeBase.findMany({
      where: {
        appId: input.appId,
        status: "active",
        deletedAt: null,
        id: input.knowledgeBaseId,
        OR: [
          ...(input.tenantId ? [{ tenantId: input.tenantId }] : []),
          { tenantId: null, visibility: "public" },
        ],
      },
      select: { id: true },
    });
    return bases.map((base) => base.id);
  }

  private async publishedPublicDocumentIds(baseIds: string[]) {
    const documents = await this.prisma.publicKnowledgeDocument.findMany({
      where: {
        knowledgeBaseId: { in: baseIds },
        status: "published",
        deletedAt: null,
      },
      select: { id: true },
    });
    return documents.map((document) => document.id);
  }

  private async getEffectiveRagConfig(scope: {
    appId: string;
    tenantId: string | null;
    knowledgeBaseId?: string | null;
  }) {
    const [knowledgeBaseConfig, tenantConfig, platformConfig] =
      await Promise.all([
        scope.knowledgeBaseId
          ? this.prisma.ragConfig.findFirst({
              where: {
                appId: scope.appId,
                knowledgeBaseId: scope.knowledgeBaseId,
                status: "active",
              },
              orderBy: { updatedAt: "desc" },
            })
          : null,
        scope.tenantId
          ? this.prisma.ragConfig.findFirst({
              where: {
                appId: scope.appId,
                tenantId: scope.tenantId,
                knowledgeBaseId: null,
                status: "active",
              },
              orderBy: { updatedAt: "desc" },
            })
          : null,
        this.prisma.ragConfig.findFirst({
          where: {
            appId: scope.appId,
            tenantId: null,
            knowledgeBaseId: null,
            status: "active",
          },
          orderBy: { updatedAt: "desc" },
        }),
      ]);
    const layers: string[] = [];
    let effective = { ...DEFAULT_RAG_CONFIG };
    if (platformConfig) {
      effective = { ...effective, ...this.configFromRecord(platformConfig) };
      layers.push("platform");
    }
    if (tenantConfig) {
      effective = { ...effective, ...this.configFromRecord(tenantConfig) };
      layers.push("tenant");
    }
    if (knowledgeBaseConfig) {
      effective = {
        ...effective,
        ...this.configFromRecord(knowledgeBaseConfig),
      };
      layers.push("knowledge_base");
    }
    this.assertRagConfig(effective);
    return {
      scope,
      effective,
      layers,
      records: {
        platform: platformConfig,
        tenant: tenantConfig,
        knowledgeBase: knowledgeBaseConfig,
      },
    };
  }

  private configFromRecord(
    record: RagConfig | null,
  ): Partial<EffectiveRagConfig> {
    if (!record) return {};
    const config = this.configObject(record.config);
    const override: Partial<EffectiveRagConfig> = {};
    if (Number.isInteger(Number(config.chunkSize))) {
      override.chunkSize = this.boundedInteger(
        config.chunkSize,
        200,
        4000,
        DEFAULT_RAG_CONFIG.chunkSize,
      );
    }
    if (Number.isInteger(Number(config.overlap))) {
      override.overlap = this.boundedInteger(
        config.overlap,
        0,
        1000,
        DEFAULT_RAG_CONFIG.overlap,
      );
    }
    if (Number.isInteger(record.topK)) {
      override.topK = this.boundedInteger(
        record.topK,
        1,
        20,
        DEFAULT_RAG_CONFIG.topK,
      );
    }
    const scoreThreshold =
      record.scoreThreshold === null || record.scoreThreshold === undefined
        ? config.minScore
        : Number(record.scoreThreshold);
    if (Number.isFinite(Number(scoreThreshold))) {
      override.minScore = this.boundedNumber(
        scoreThreshold,
        0,
        1,
        DEFAULT_RAG_CONFIG.minScore,
      );
    }
    if (typeof config.rerank === "boolean") {
      override.rerank = config.rerank;
    }
    if (Number.isInteger(Number(config.searchDepth))) {
      override.searchDepth = this.boundedInteger(
        config.searchDepth,
        1,
        10,
        DEFAULT_RAG_CONFIG.searchDepth,
      );
    }
    return override;
  }

  private async resolveRagScope(
    input: RagScopeQueryDto,
    tenantContext?: TenantContext,
  ): Promise<{
    appId: string;
    tenantId: string | null;
    knowledgeBaseId?: string;
  }> {
    if (input.knowledgeBaseId) {
      const knowledgeBase = await this.findBaseOrThrow(input.knowledgeBaseId);
      this.assertKnowledgeBaseAccess(knowledgeBase, tenantContext);
      const tenantId =
        knowledgeBase.tenantId ??
        this.resolveRequestedTenant(
          input.tenantId,
          tenantContext,
          knowledgeBase.appId,
        );
      if (tenantId) {
        await this.ensureAppTenant(knowledgeBase.appId, tenantId);
      }
      return {
        appId: knowledgeBase.appId,
        tenantId,
        knowledgeBaseId: knowledgeBase.id,
      };
    }
    const appId = this.resolveAdminAppId(input.appId, tenantContext);
    const tenantId = this.resolveRequestedTenant(
      input.tenantId,
      tenantContext,
      appId,
    );
    await this.ensureAppTenant(appId, tenantId);
    return { appId, tenantId };
  }

  private async resolveRagConfigTarget(
    body: SaveRagConfigDto,
    tenantContext?: TenantContext,
  ): Promise<{
    scope: SaveRagConfigDto["scope"];
    appId: string;
    tenantId: string | null;
    knowledgeBaseId: string | null;
  }> {
    if (body.scope === "knowledge_base") {
      if (!body.knowledgeBaseId) {
        throw new BadRequestException(
          "knowledge_base scope requires knowledgeBaseId",
        );
      }
      const knowledgeBase = await this.findBaseOrThrow(body.knowledgeBaseId);
      this.assertKnowledgeBaseAccess(knowledgeBase, tenantContext);
      if (body.appId && body.appId !== knowledgeBase.appId) {
        throw new ForbiddenException("Knowledge base is outside app scope");
      }
      return {
        scope: body.scope,
        appId: knowledgeBase.appId,
        tenantId: knowledgeBase.tenantId,
        knowledgeBaseId: knowledgeBase.id,
      };
    }
    const appId = this.resolveAdminAppId(body.appId, tenantContext);
    if (body.scope === "platform") {
      if (!tenantContext?.isSuperAdmin && !tenantContext?.isPlatform) {
        throw new ForbiddenException(
          "Only platform administrators can change platform RAG defaults",
        );
      }
      await this.ensureAppTenant(appId, null);
      return {
        scope: body.scope,
        appId,
        tenantId: null,
        knowledgeBaseId: null,
      };
    }
    if (body.scope === "tenant") {
      const tenantId = this.resolveRequestedTenant(
        body.tenantId,
        tenantContext,
        appId,
      );
      if (!tenantId) {
        throw new BadRequestException("Tenant scope requires tenantId");
      }
      await this.ensureAppTenant(appId, tenantId);
      return {
        scope: body.scope,
        appId,
        tenantId,
        knowledgeBaseId: null,
      };
    }
    throw new BadRequestException("Unsupported RAG configuration scope");
  }

  private resolveAdminAppId(
    requestedAppId: string | undefined,
    tenantContext?: TenantContext,
  ): string {
    if (tenantContext?.isSuperAdmin) {
      if (!requestedAppId && !tenantContext.appId) {
        throw new BadRequestException("appId is required");
      }
      return requestedAppId ?? tenantContext.appId!;
    }
    if (!tenantContext?.appId) {
      throw new ForbiddenException("App context is required");
    }
    if (requestedAppId && requestedAppId !== tenantContext.appId) {
      throw new ForbiddenException("App is outside current context");
    }
    return tenantContext.appId;
  }

  private resolveRequestedTenant(
    requestedTenantId: string | undefined,
    tenantContext: TenantContext | undefined,
    _appId: string,
  ): string | null {
    if (tenantContext?.isSuperAdmin) {
      return requestedTenantId ?? tenantContext.tenantId ?? null;
    }
    if (tenantContext?.isPlatform && !tenantContext.tenantId) {
      return requestedTenantId ?? null;
    }
    if (tenantContext?.isAppScope) {
      return requestedTenantId ?? null;
    }
    if (!tenantContext?.tenantId) {
      throw new ForbiddenException("Tenant context is required");
    }
    if (requestedTenantId && requestedTenantId !== tenantContext.tenantId) {
      throw new ForbiddenException("Tenant is outside current context");
    }
    return tenantContext.tenantId;
  }

  private assertKnowledgeBaseAccess(
    knowledgeBase: KnowledgeBase,
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) return;
    if (!tenantContext?.appId) {
      throw new ForbiddenException("App context is required");
    }
    if (knowledgeBase.appId !== tenantContext.appId) {
      throw new ForbiddenException("Knowledge base is outside app context");
    }
    if (
      knowledgeBase.tenantId === null &&
      knowledgeBase.visibility === "public"
    ) {
      return;
    }
    if (tenantContext.isAppScope || tenantContext.isPlatform) {
      if (
        tenantContext.tenantId &&
        knowledgeBase.tenantId !== tenantContext.tenantId
      ) {
        throw new ForbiddenException(
          "Knowledge base is outside tenant context",
        );
      }
      return;
    }
    if (knowledgeBase.tenantId !== tenantContext.tenantId) {
      throw new ForbiddenException("Knowledge base is outside tenant context");
    }
  }

  private async findPublicBaseOrThrow(id: string) {
    const knowledgeBase = await this.findBaseOrThrow(id);
    if (
      knowledgeBase.tenantId !== null ||
      knowledgeBase.visibility !== "public" ||
      knowledgeBase.deletedAt
    ) {
      throw new NotFoundException("Public knowledge base not found");
    }
    return knowledgeBase;
  }

  private async findPublicDocumentOrThrow(id: string) {
    const document = await this.prisma.publicKnowledgeDocument.findUnique({
      where: { id },
    });
    if (!document || document.deletedAt) {
      throw new NotFoundException("Public knowledge document not found");
    }
    return document;
  }

  private async assertPublicDocumentSlugAvailable(
    knowledgeBaseId: string,
    slug: string | null | undefined,
    excludedId?: string,
  ) {
    const normalized = this.normalizePublicDocumentSlug(slug);
    if (!normalized) return;
    const existing =
      await this.prisma.publicKnowledgeDocument.findFirst({
        where: {
          knowledgeBaseId,
          slug: normalized,
          deletedAt: null,
          ...(excludedId ? { id: { not: excludedId } } : {}),
        },
        select: { id: true },
      });
    if (existing) {
      throw new ConflictException(
        "Public knowledge document slug already exists",
      );
    }
  }

  private normalizePublicDocumentSlug(
    value: string | null | undefined,
  ) {
    const normalized = value?.trim().toLowerCase();
    return normalized || null;
  }

  private cleanOptionalText(value: string | null | undefined) {
    if (value === undefined) return undefined;
    const normalized = value?.trim();
    return normalized || null;
  }

  private publicDocumentIdFromSource(source: Record<string, unknown>) {
    if (typeof source.publicDocumentId === "string") {
      return source.publicDocumentId;
    }
    const metadata = source.metadata;
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      const value = (metadata as Record<string, unknown>).publicDocumentId;
      if (typeof value === "string") return value;
    }
    return null;
  }

  private canManagePublicKnowledge(
    tenantContext?: TenantContext,
    appId?: string,
  ) {
    if (tenantContext?.isSuperAdmin) return true;
    if (
      !tenantContext?.appId ||
      (!tenantContext.isAppScope && !tenantContext.isPlatform)
    ) {
      return false;
    }
    return !appId || appId === tenantContext.appId;
  }

  private assertCanManagePublicKnowledge(
    tenantContext?: TenantContext,
    appId?: string,
  ) {
    if (!this.canManagePublicKnowledge(tenantContext, appId)) {
      throw new ForbiddenException(
        "Only platform or app administrators can manage public knowledge",
      );
    }
  }

  private rankChunks(
    query: string,
    chunks: Array<KnowledgeChunk & { score?: number }>,
    minScore: number,
    rerank: boolean,
  ) {
    const termCount = Math.max(1, this.queryTerms(query).length);
    return chunks
      .map((chunk) => {
        const vectorScore = Math.max(0, Math.min(1, Number(chunk.score ?? 0)));
        const lexicalScore = Math.min(
          1,
          this.scoreChunk(query, chunk.content) / termCount,
        );
        return {
          ...chunk,
          score: rerank
            ? Math.round((vectorScore * 0.7 + lexicalScore * 0.3) * 10_000) /
              10_000
            : Math.round(vectorScore * 10_000) / 10_000,
        };
      })
      .filter((chunk) => Number(chunk.score) >= minScore)
      .sort((left, right) => Number(right.score) - Number(left.score));
  }

  private async presentSources(
    chunks: Array<KnowledgeChunk & { score?: number }>,
  ) {
    const knowledgeFileIds = [
      ...new Set(
        chunks
          .map((chunk) => chunk.knowledgeFileId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const knowledgeFiles = await this.prisma.knowledgeFile.findMany({
      where: { id: { in: knowledgeFileIds } },
      select: { id: true, fileId: true },
    });
    const fileAssets = await this.prisma.fileAsset.findMany({
      where: { id: { in: knowledgeFiles.map((file) => file.fileId) } },
      select: { id: true, fileName: true, mimeType: true },
    });
    const publicDocumentIds = [
      ...new Set(
        chunks
          .map((chunk) => chunk.publicDocumentId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const publicDocuments = publicDocumentIds.length
      ? await this.prisma.publicKnowledgeDocument.findMany({
          where: { id: { in: publicDocumentIds } },
          select: {
            id: true,
            title: true,
            slug: true,
            version: true,
            status: true,
          },
        })
      : [];
    const assetById = new Map(fileAssets.map((asset) => [asset.id, asset]));
    const fileById = new Map(knowledgeFiles.map((file) => [file.id, file]));
    const publicDocumentById = new Map(
      publicDocuments.map((document) => [document.id, document]),
    );
    return chunks.map((chunk, index) => {
      const knowledgeFile = chunk.knowledgeFileId
        ? fileById.get(chunk.knowledgeFileId)
        : undefined;
      const file = knowledgeFile ? assetById.get(knowledgeFile.fileId) : null;
      const publicDocument = chunk.publicDocumentId
        ? publicDocumentById.get(chunk.publicDocumentId)
        : undefined;
      const sourceType = chunk.knowledgeFileId
        ? "knowledge_file"
        : chunk.publicDocumentId
          ? "public_document"
          : "unknown";
      const sourceId =
        knowledgeFile?.id ?? publicDocument?.id ?? chunk.id;
      const title = file?.fileName ?? publicDocument?.title ?? null;
      return {
        citationId: `c${index + 1}`,
        sourceType,
        sourceId,
        title,
        knowledgeBaseId: chunk.knowledgeBaseId,
        knowledgeFileId: chunk.knowledgeFileId,
        publicDocumentId: chunk.publicDocumentId,
        chunkId: chunk.id,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        score: Number(chunk.score ?? 0),
        metadata: this.safeCitationMetadata(chunk.metadata),
        locator: {
          kind: "chunk",
          chunkIndex: chunk.chunkIndex,
        },
        fileName: file?.fileName ?? publicDocument?.title ?? null,
        mimeType: file?.mimeType ?? "text/markdown",
        publicDocumentTitle: publicDocument?.title ?? null,
        publicDocumentSlug: publicDocument?.slug ?? null,
        publicDocumentVersion: publicDocument?.version ?? null,
        publicDocumentStatus: publicDocument?.status ?? null,
      };
    });
  }

  private toCitations(
    sources: Array<{
      citationId: string;
      sourceType: string;
      sourceId: string;
      title: string | null;
      knowledgeBaseId: string | null;
      knowledgeFileId: string | null;
      publicDocumentId: string | null;
      chunkId: string | null;
      chunkIndex: number | null;
      score: number;
      locator: { kind: string; chunkIndex: number | null };
      publicDocumentVersion: number | null;
      publicDocumentSlug: string | null;
      mimeType: string | null;
    }>,
  ) {
    return sources.map((source) => ({
      citationId: source.citationId,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      title: source.title,
      knowledgeBaseId: source.knowledgeBaseId,
      knowledgeFileId: source.knowledgeFileId,
      publicDocumentId: source.publicDocumentId,
      chunkId: source.chunkId,
      chunkIndex: source.chunkIndex,
      score: source.score,
      locator: source.locator,
      publicDocumentVersion: source.publicDocumentVersion,
      publicDocumentSlug: source.publicDocumentSlug,
      mimeType: source.mimeType,
    }));
  }

  private safeCitationMetadata(value: unknown, depth = 0): unknown {
    if (value === null || value === undefined) return null;
    if (depth > 5) return null;
    if (typeof value !== "object") return value;
    if (Array.isArray(value)) {
      return value
        .slice(0, 50)
        .map((item) => this.safeCitationMetadata(item, depth + 1));
    }
    const blockedKey =
      /(object[_-]?key|bucket|secret|password|token|credential|authorization|api[_-]?key|connection[_-]?string)/i;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !blockedKey.test(key))
        .slice(0, 100)
        .map(([key, item]) => [
          key,
          this.safeCitationMetadata(item, depth + 1),
        ]),
    );
  }

  private assertRagConfig(config: EffectiveRagConfig) {
    if (config.overlap >= config.chunkSize) {
      throw new BadRequestException(
        "RAG overlap must be smaller than chunkSize",
      );
    }
    if (
      !Number.isInteger(config.chunkSize) ||
      config.chunkSize < 200 ||
      config.chunkSize > 4000 ||
      !Number.isInteger(config.overlap) ||
      config.overlap < 0 ||
      config.overlap > 1000 ||
      !Number.isInteger(config.topK) ||
      config.topK < 1 ||
      config.topK > 20 ||
      !Number.isFinite(config.minScore) ||
      config.minScore < 0 ||
      config.minScore > 1 ||
      !Number.isInteger(config.searchDepth) ||
      config.searchDepth < 1 ||
      config.searchDepth > 10
    ) {
      throw new BadRequestException("RAG configuration is invalid");
    }
  }

  private defaultRagConfigName(scope: SaveRagConfigDto["scope"]) {
    if (scope === "platform") return "Platform RAG defaults";
    if (scope === "tenant") return "Tenant RAG override";
    return "Knowledge base RAG override";
  }

  private boundedInteger(
    value: unknown,
    minimum: number,
    maximum: number,
    fallback: number,
  ) {
    const parsed = Number(value);
    return Number.isInteger(parsed)
      ? Math.min(maximum, Math.max(minimum, parsed))
      : fallback;
  }

  private boundedNumber(
    value: unknown,
    minimum: number,
    maximum: number,
    fallback: number,
  ) {
    const parsed = Number(value);
    return Number.isFinite(parsed)
      ? Math.min(maximum, Math.max(minimum, parsed))
      : fallback;
  }

  private configObject(value: Prisma.JsonValue | null) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private dateRange(from?: string, to?: string) {
    const start = from ? new Date(from) : undefined;
    const end = to ? new Date(to) : undefined;
    if (end) end.setUTCDate(end.getUTCDate() + 1);
    if (!start && !end) return undefined;
    return {
      ...(start ? { gte: start } : {}),
      ...(end ? { lt: end } : {}),
    };
  }

  private redactText(value?: string | null): string {
    if (!value) return "";
    return value
      .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [REDACTED]")
      .replace(
        /\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+/gi,
        "$1=[REDACTED]",
      )
      .replace(
        /([?&](?:key|token|secret|signature)=)[^&\s]+/gi,
        "$1[REDACTED]",
      );
  }

  private async probeFileAsset(file: FileAsset): Promise<{
    status: "present" | "missing" | "embedded" | "unsupported";
    detail?: string;
  }> {
    if (
      file.objectKey.startsWith("data:") ||
      file.bucket === "inline" ||
      file.objectKey.startsWith("inline/")
    ) {
      return { status: "embedded" };
    }
    const response = /^https?:\/\//i.test(file.objectKey)
      ? await fetchRemoteFile(file.objectKey, {
          timeoutMs: this.fetchTimeoutMs(),
          maxBytes: 1,
          init: { method: "HEAD" },
        })
      : await this.fetchMinioObject(file, "HEAD");
    if (response.ok) return { status: "present" };
    if (response.status === 404) {
      return { status: "missing", detail: "Object does not exist" };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        status: "unsupported",
        detail: `Storage probe was denied with HTTP ${response.status}`,
      };
    }
    return {
      status: "unsupported",
      detail: `Storage probe returned HTTP ${response.status}`,
    };
  }

  private async replaceChunks(
    knowledgeBase: KnowledgeBase,
    knowledgeFileId: string,
    file: FileAsset,
    chunks: string[],
  ) {
    await this.prisma.knowledgeChunk.deleteMany({ where: { knowledgeFileId } });
    for (const [index, content] of chunks.entries()) {
      const embedding = await this.embedForScope(
        knowledgeBase.appId,
        knowledgeBase.tenantId,
        content,
      );
      const chunk = await this.prisma.knowledgeChunk.create({
        data: {
          appId: knowledgeBase.appId,
          tenantId: knowledgeBase.tenantId,
          knowledgeBaseId: knowledgeBase.id,
          knowledgeFileId,
          chunkIndex: index,
          content,
          embedding: embedding as never,
          metadata: {
            fileId: file.id,
            fileName: file.fileName,
          },
        } as never,
      });
      await this.prisma.$executeRaw`
        UPDATE "knowledge_chunks"
        SET "embedding_vector" = ${this.toVectorLiteral(embedding)}::vector
        WHERE "id" = ${chunk.id}
      `;
    }
  }

  private async loadText(file: FileAsset) {
    this.assertSupportedParser(file);
    const metadata = file.metadata;
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
      const value = metadata as Record<string, unknown>;
      if (typeof value.content === "string") {
        this.assertTextWithinLimit(value.content, "metadata.content");
        return value.content;
      }
      if (typeof value.text === "string") {
        this.assertTextWithinLimit(value.text, "metadata.text");
        return value.text;
      }
    }

    if (file.objectKey.startsWith("data:text/plain,")) {
      const text = decodeURIComponent(
        file.objectKey.slice("data:text/plain,".length),
      );
      this.assertTextWithinLimit(text, "data:text/plain payload");
      return text;
    }

    if (file.objectKey.startsWith("data:application/pdf;base64,")) {
      const buffer = Buffer.from(
        file.objectKey.slice("data:application/pdf;base64,".length),
        "base64",
      );
      this.assertBufferWithinLimit(buffer, "PDF payload");
      return this.parsePdf(buffer);
    }
    const docxDataUrlPrefix =
      "data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,";
    if (file.objectKey.startsWith(docxDataUrlPrefix)) {
      const buffer = Buffer.from(
        file.objectKey.slice(docxDataUrlPrefix.length),
        "base64",
      );
      this.assertBufferWithinLimit(buffer, "DOCX payload");
      return this.parseDocx(buffer);
    }

    if (file.sizeBytes) this.assertSizeWithinLimit(file.sizeBytes, "file");
    const response = await this.fetchFileResponse(file);
    if (!response.ok) {
      throw new BadRequestException(
        `Failed to fetch file content: ${response.status}`,
      );
    }
    const contentType =
      response.headers.get("content-type") ?? file.mimeType ?? "";
    this.assertResponseWithinLimit(response);
    if (this.isPdf(file, contentType)) {
      const buffer = await this.readResponseBuffer(response, "PDF response");
      return this.parsePdf(buffer);
    }
    if (this.isDocx(file, contentType)) {
      const buffer = await this.readResponseBuffer(response, "DOCX response");
      return this.parseDocx(buffer);
    }
    if (this.isLegacyDoc(file, contentType)) {
      throw new BadRequestException("DOC parsing is not implemented yet");
    }
    if (
      contentType &&
      !contentType.includes("text/") &&
      !contentType.includes("application/json") &&
      !contentType.includes("text/markdown")
    ) {
      throw new BadRequestException(`Unsupported content type: ${contentType}`);
    }
    const text = await this.withTimeout(
      response.text(),
      this.fetchTimeoutMs(),
      "Reading text response",
    );
    this.assertTextWithinLimit(text, "text response");
    return text;
  }

  private assertSupportedParser(file: FileAsset) {
    const lowerName = file.fileName.toLowerCase();
    const mimeType = file.mimeType?.toLowerCase() ?? "";
    if (this.isPdf(file)) return;
    if (this.isDocx(file)) return;
    const supported =
      mimeType.startsWith("text/") ||
      mimeType.includes("json") ||
      mimeType.includes("markdown") ||
      lowerName.endsWith(".txt") ||
      lowerName.endsWith(".md") ||
      lowerName.endsWith(".markdown") ||
      lowerName.endsWith(".json");
    if (supported || !file.mimeType) return;
    if (this.isLegacyDoc(file)) {
      throw new BadRequestException("DOC parsing is not implemented yet");
    }
    throw new BadRequestException(`Unsupported file parser: ${file.mimeType}`);
  }

  private fetchFileResponse(file: FileAsset) {
    return /^https?:\/\//i.test(file.objectKey)
      ? this.fetchWithTimeout(file.objectKey, { redirect: "manual" })
      : this.objectStorage
        ? this.objectStorage.download(file)
        : this.fetchMinioObject(file);
  }

  private isMediaAsset(file: Pick<FileAsset, "mimeType">) {
    return /^(image|video|audio)\//i.test(file.mimeType ?? "");
  }

  private isPdf(file: FileAsset, contentType = "") {
    const lowerName = file.fileName.toLowerCase();
    const mimeType = (contentType || file.mimeType || "").toLowerCase();
    return mimeType.includes("pdf") || lowerName.endsWith(".pdf");
  }

  private isDocx(file: FileAsset, contentType = "") {
    const lowerName = file.fileName.toLowerCase();
    const mimeType = (contentType || file.mimeType || "").toLowerCase();
    return (
      mimeType.includes("wordprocessingml.document") ||
      lowerName.endsWith(".docx")
    );
  }

  private isLegacyDoc(file: FileAsset, contentType = "") {
    const lowerName = file.fileName.toLowerCase();
    const mimeType = (contentType || file.mimeType || "").toLowerCase();
    return mimeType.includes("msword") || lowerName.endsWith(".doc");
  }

  private async parsePdf(buffer: Buffer) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await this.withTimeout(
        parser.getText(),
        this.parseTimeoutMs(),
        "PDF parsing",
      );
      const text = result.text.trim();
      this.assertTextWithinLimit(text, "PDF text");
      return text;
    } finally {
      await parser.destroy();
    }
  }

  private async parseDocx(buffer: Buffer) {
    const result = await this.withTimeout(
      mammoth.extractRawText({ buffer }),
      this.parseTimeoutMs(),
      "DOCX parsing",
    );
    const text = result.value.trim();
    this.assertTextWithinLimit(text, "DOCX text");
    return text;
  }

  private async readResponseBuffer(response: Response, label: string) {
    const arrayBuffer = await this.withTimeout(
      response.arrayBuffer(),
      this.fetchTimeoutMs(),
      `Reading ${label}`,
    );
    const buffer = Buffer.from(arrayBuffer);
    this.assertBufferWithinLimit(buffer, label);
    return buffer;
  }

  private assertAddFileWithinLimit(body: AddKnowledgeFileDto) {
    if (body.sizeBytes !== undefined) {
      this.assertSizeWithinLimit(body.sizeBytes, "file");
    }
    if (body.content) {
      this.assertTextWithinLimit(body.content, "inline content");
    }
    if (body.chunks?.length) {
      const totalBytes = body.chunks.reduce(
        (sum, chunk) => sum + Buffer.byteLength(chunk, "utf8"),
        0,
      );
      this.assertSizeWithinLimit(totalBytes, "inline chunks");
    }
  }

  private assertResponseWithinLimit(response: Response) {
    const contentLength = response.headers.get("content-length");
    if (!contentLength) return;
    const size = Number(contentLength);
    if (Number.isFinite(size)) this.assertSizeWithinLimit(size, "remote file");
  }

  private assertTextWithinLimit(text: string, label: string) {
    this.assertSizeWithinLimit(Buffer.byteLength(text, "utf8"), label);
  }

  private assertBufferWithinLimit(buffer: Buffer, label: string) {
    this.assertSizeWithinLimit(buffer.byteLength, label);
  }

  private assertSizeWithinLimit(sizeBytes: number, label: string) {
    const maxBytes = this.maxParseBytes();
    if (sizeBytes > maxBytes) {
      throw new BadRequestException(
        `${label} exceeds maximum parse size of ${maxBytes} bytes`,
      );
    }
  }

  private async fetchWithTimeout(url: string, init?: RequestInit) {
    if (/^https?:\/\//i.test(url)) {
      return fetchRemoteFile(url, {
        timeoutMs: this.fetchTimeoutMs(),
        maxBytes: this.maxParseBytes(),
        init,
      });
    }

    throw new BadRequestException("Remote file URL must use HTTP or HTTPS");
  }

  private withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string,
  ) {
    let timeout: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () => reject(new BadRequestException(`${label} timed out`)),
        timeoutMs,
      );
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timeout) clearTimeout(timeout);
    });
  }

  private knowledgeJobOptions() {
    return {
      attempts: this.configNumber(
        "KNOWLEDGE_QUEUE_ATTEMPTS",
        DEFAULT_KNOWLEDGE_QUEUE_ATTEMPTS,
      ),
      backoff: {
        type: "exponential",
        delay: this.configNumber(
          "KNOWLEDGE_QUEUE_BACKOFF_MS",
          DEFAULT_KNOWLEDGE_QUEUE_BACKOFF_MS,
        ),
      },
    };
  }

  private maxParseBytes() {
    return this.configNumber(
      "KNOWLEDGE_MAX_PARSE_BYTES",
      DEFAULT_KNOWLEDGE_MAX_PARSE_BYTES,
    );
  }

  private maxUploadBytes() {
    return Math.min(
      this.maxParseBytes(),
      KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
    );
  }

  private fetchTimeoutMs() {
    return this.configNumber(
      "KNOWLEDGE_FETCH_TIMEOUT_MS",
      DEFAULT_KNOWLEDGE_FETCH_TIMEOUT_MS,
    );
  }

  private parseTimeoutMs() {
    return this.configNumber(
      "KNOWLEDGE_PARSE_TIMEOUT_MS",
      DEFAULT_KNOWLEDGE_PARSE_TIMEOUT_MS,
    );
  }

  private configNumber(key: string, fallback: number) {
    const value = this.config.get<string | number>(key);
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  private async fetchMinioObject(
    file: FileAsset,
    method: "GET" | "HEAD" = "GET",
  ) {
    const endpoint = this.config.get<string>("MINIO_ENDPOINT");
    const port = this.config.get<string>("MINIO_PORT");
    const accessKey = this.config.get<string>("MINIO_ACCESS_KEY");
    const secretKey = this.config.get<string>("MINIO_SECRET_KEY");
    if (!endpoint || !port || !accessKey || !secretKey) {
      throw new BadRequestException("MinIO configuration is incomplete");
    }
    const scheme =
      this.config.get<string>("MINIO_USE_SSL") === "true" ? "https" : "http";
    const host = `${endpoint}:${port}`;
    const encodedKey = file.objectKey
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    const path = `/${encodeURIComponent(file.bucket)}/${encodedKey}`;
    const now = new Date();
    const amzDate = this.amzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const region = this.config.get<string>("MINIO_REGION") ?? "us-east-1";
    const service = "s3";
    const payloadHash = this.sha256("");
    const canonicalHeaders = [
      `host:${host}`,
      `x-amz-content-sha256:${payloadHash}`,
      `x-amz-date:${amzDate}`,
    ].join("\n");
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      method,
      path,
      "",
      `${canonicalHeaders}\n`,
      signedHeaders,
      payloadHash,
    ].join("\n");
    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      this.sha256(canonicalRequest),
    ].join("\n");
    const signingKey = this.signatureKey(secretKey, dateStamp, region, service);
    const signature = createHmac("sha256", signingKey)
      .update(stringToSign)
      .digest("hex");
    const authorization =
      `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return this.fetchConfiguredStorageWithTimeout(
      `${scheme}://${host}${path}`,
      {
        method,
        headers: {
          authorization,
          "x-amz-content-sha256": payloadHash,
          "x-amz-date": amzDate,
        },
      },
    );
  }

  private async fetchConfiguredStorageWithTimeout(
    url: string,
    init: RequestInit,
  ) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.fetchTimeoutMs());
    try {
      return await fetch(url, {
        ...init,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new BadRequestException("File fetch timed out");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private amzDate(date: Date) {
    return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  }

  private sha256(value: string) {
    return createHash("sha256").update(value).digest("hex");
  }

  private hmac(key: Buffer | string, value: string) {
    return createHmac("sha256", key).update(value).digest();
  }

  private signatureKey(
    secret: string,
    dateStamp: string,
    region: string,
    service: string,
  ) {
    const dateKey = this.hmac(`AWS4${secret}`, dateStamp);
    const dateRegionKey = this.hmac(dateKey, region);
    const dateRegionServiceKey = this.hmac(dateRegionKey, service);
    return this.hmac(dateRegionServiceKey, "aws4_request");
  }

  private async markTaskRunning(taskId?: string) {
    if (!taskId) return;
    await this.prisma.task.updateMany({
      where: { id: taskId, status: "pending" },
      data: { status: "running", startedAt: new Date() },
    });
  }

  private async markTaskSucceeded(taskId: string | undefined, result: unknown) {
    if (!taskId) return;
    await this.prisma.task.update({
      where: { id: taskId },
      data: {
        status: "succeeded",
        result: result as never,
        finishedAt: new Date(),
      },
    });
  }

  private async markTaskFailed(
    taskId: string | undefined,
    errorMessage: string,
  ) {
    if (!taskId) return;
    await this.prisma.task.update({
      where: { id: taskId },
      data: {
        status: "failed",
        errorMessage,
        finishedAt: new Date(),
      },
    });
  }

  private async markTaskCancelled(taskId: string | undefined, reason: string) {
    if (!taskId) return;
    await this.prisma.task.updateMany({
      where: {
        id: taskId,
        status: {
          in: ["pending", "running"],
        },
      },
      data: {
        status: "cancelled",
        errorMessage: reason,
        finishedAt: new Date(),
      },
    });
  }

  private async markTaskPendingAfterRetry(
    taskId: string | undefined,
    errorMessage: string,
  ) {
    if (!taskId) return;
    await this.prisma.task.updateMany({
      where: {
        id: taskId,
        status: "running",
      },
      data: {
        status: "pending",
        errorMessage,
        finishedAt: null,
      },
    });
  }

  private readTaskJobId(payload: Prisma.JsonValue | null) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }
    const jobId = payload.jobId;
    return typeof jobId === "string" && jobId ? jobId : null;
  }

  private async removeQueuedParseJobs(jobIds: string[]) {
    let cancelled = 0;
    for (const jobId of [...new Set(jobIds)]) {
      const job = await this.knowledgeQueue.getJob(jobId);
      if (!job) continue;
      try {
        const state = await job.getState();
        if (state === "active") continue;
        await job.remove();
        cancelled += 1;
      } catch {
        // The worker performs an atomic database claim before parsing. If the
        // job disappears or is already active, that claim prevents a deleted
        // file from being parsed.
      }
    }
    return cancelled;
  }

  private async enqueueParsedFile(input: {
    knowledgeBase: KnowledgeBase;
    file: FileAsset;
    knowledgeFileId: string;
    taskId: string;
  }) {
    try {
      const job = await this.knowledgeQueue.add(
        "parse-file",
        {
          knowledgeBaseId: input.knowledgeBase.id,
          knowledgeFileId: input.knowledgeFileId,
          fileId: input.file.id,
          taskId: input.taskId,
        },
        this.knowledgeJobOptions(),
      );
      await this.prisma.task.update({
        where: { id: input.taskId },
        data: {
          payload: {
            knowledgeBaseId: input.knowledgeBase.id,
            knowledgeFileId: input.knowledgeFileId,
            fileId: input.file.id,
            jobId: job.id,
          },
        },
      });
      return { jobId: job.id };
    } catch {
      await Promise.allSettled([
        this.prisma.knowledgeFile.update({
          where: { id: input.knowledgeFileId },
          data: {
            parseStatus: "failed",
            errorMessage: "Knowledge parse job could not be queued",
          },
        }),
        this.prisma.task.update({
          where: { id: input.taskId },
          data: {
            status: "failed",
            errorMessage: "Knowledge parse job could not be queued",
            finishedAt: new Date(),
          },
        }),
      ]);
      throw new ServiceUnavailableException({
        code: "KNOWLEDGE_PARSE_QUEUE_UNAVAILABLE",
        message: "Knowledge parse job could not be queued",
      });
    }
  }

  private async writeKnowledgeAudit(input: {
    request?: AuthenticatedRequest;
    tenantContext?: TenantContext;
    action: string;
    resource?: string;
    resourceId: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }) {
    if (!this.audit) return;
    await this.audit
      .write({
        userId: input.tenantContext?.userId,
        appId: input.tenantContext?.appId,
        tenantId: input.tenantContext?.tenantId,
        action: input.action,
        resource: input.resource ?? "knowledge-file",
        resourceId: input.resourceId,
        ip: input.request?.ip,
        userAgent: input.request?.get?.("user-agent"),
        before: input.before,
        after: input.after,
      })
      .catch(() => undefined);
  }

  private splitText(
    content: string,
    config: Pick<
      EffectiveRagConfig,
      "chunkSize" | "overlap"
    > = DEFAULT_RAG_CONFIG,
  ) {
    const normalized = content.replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];
    const chunks: string[] = [];
    const chunkSize = Math.max(200, Math.min(4000, config.chunkSize));
    const overlap = Math.max(0, Math.min(1000, config.overlap, chunkSize - 1));
    const step = chunkSize - overlap;
    for (let index = 0; index < normalized.length; index += step) {
      chunks.push(normalized.slice(index, index + chunkSize));
    }
    return chunks;
  }

  private queryTerms(query: string) {
    const boundedQuery = query.slice(0, 8192);
    const terms = boundedQuery
      .toLowerCase()
      .split(/[\s,.;:!?，。；：！？]+/)
      .map((term) => term.trim().slice(0, 128))
      .filter(Boolean)
      .slice(0, 64);
    return terms.length ? terms : [boundedQuery.slice(0, 128)];
  }

  private scoreChunk(query: string, content: string) {
    const lower = content.toLowerCase();
    return this.queryTerms(query).reduce(
      (score, term) => score + (lower.includes(term) ? 1 : 0),
      0,
    );
  }

  private async embedForScope(
    appId: string,
    tenantId: string | null,
    content: string,
  ) {
    const providerEmbedding = await this.embedWithProvider(
      appId,
      tenantId,
      content,
    );
    return providerEmbedding ?? this.localEmbed(content);
  }

  private async embedWithProvider(
    appId: string,
    tenantId: string | null,
    content: string,
  ) {
    const routeKey =
      this.config.get<string>("KNOWLEDGE_EMBEDDING_ROUTE_KEY") ?? "embedding";
    try {
      const route = await this.resolveEmbeddingRoute(appId, tenantId, routeKey);
      if (!route) return undefined;
      const model = await this.prisma.aiModel.findUnique({
        where: { id: route.primaryModelId },
      });
      if (!model || model.status !== "active") return undefined;
      const provider = await this.prisma.aiProvider.findUnique({
        where: { id: model.providerId },
      });
      if (!provider || provider.status !== "active") return undefined;
      const secret = this.resolveSecret(provider.secretRef);
      if (!secret) return undefined;
      const baseUrl = (provider.baseUrl ?? "https://api.openai.com/v1").replace(
        /\/+$/,
        "",
      );
      const response = await fetchRemoteFile(`${baseUrl}/embeddings`, {
        timeoutMs: this.fetchTimeoutMs(),
        maxBytes: MAX_EMBEDDING_RESPONSE_BYTES,
        init: {
          method: "POST",
          redirect: "error",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: model.modelKey,
            input: content,
          }),
        },
      });
      if (!response.ok) return undefined;
      const payload = await response.json().catch(() => undefined);
      const embedding = payload?.data?.[0]?.embedding;
      if (!Array.isArray(embedding)) return undefined;
      return this.normalizeVector(
        embedding
          .map((value: unknown) => Number(value))
          .filter(Number.isFinite),
      );
    } catch {
      return undefined;
    }
  }

  private async resolveEmbeddingRoute(
    appId: string,
    tenantId: string | null,
    routeKey: string,
  ) {
    const routes = await this.prisma.aiModelRoute.findMany({
      where: {
        routeKey,
        status: "active",
        OR: [
          { appId, tenantId },
          { appId, tenantId: null },
          { appId: null, tenantId: null },
        ],
      },
    });
    return (
      routes.find(
        (route) => route.appId === appId && route.tenantId === tenantId,
      ) ??
      routes.find(
        (route) => route.appId === appId && route.tenantId === null,
      ) ??
      routes.find((route) => route.appId === null && route.tenantId === null) ??
      null
    );
  }

  private resolveSecret(secretRef?: string | null) {
    return resolveAiProviderSecret(
      secretRef,
      (key) => this.config.get<string>(key) ?? process.env[key],
    );
  }

  private localEmbed(content: string) {
    const dimensions = 384;
    const vector = Array.from({ length: dimensions }, () => 0);
    const terms = this.queryTerms(content);
    for (const term of terms) {
      let hash = 2166136261;
      for (let index = 0; index < term.length; index++) {
        hash ^= term.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
      }
      const bucket = Math.abs(hash) % dimensions;
      vector[bucket] += 1;
    }
    return this.normalizeVector(vector);
  }

  private normalizeVector(vector: number[]) {
    const dimensions = 384;
    const projected = Array.from({ length: dimensions }, () => 0);
    for (const [index, value] of vector.entries()) {
      projected[index % dimensions] += value;
    }
    const norm = Math.sqrt(
      projected.reduce((sum, value) => sum + value * value, 0),
    );
    return norm ? projected.map((value) => value / norm) : projected;
  }

  private toVectorLiteral(vector: number[]) {
    return `[${vector.map((value) => value.toFixed(6)).join(",")}]`;
  }

  private buildExtractiveAnswer(
    sources: Array<{ content: string; score: number }>,
  ) {
    if (!sources.length) return null;
    return sources
      .slice(0, 3)
      .map((source) => source.content)
      .join("\n\n");
  }
}
