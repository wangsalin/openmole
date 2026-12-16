import assert from "node:assert/strict";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { test } from "node:test";
import { KnowledgeService } from "./knowledge.service";
import { normalizeKnowledgeUpload } from "./knowledge-upload";

const tenantContext = {
  appId: "app-a",
  tenantId: "tenant-a",
  userId: "user-a",
  isPlatform: false,
  isAppScope: false,
  roleIds: ["role-a"],
};

test("knowledge upload validation accepts supported text files and computes a hash", () => {
  const normalized = normalizeKnowledgeUpload(
    {
      originalname: "guide.md",
      mimetype: "text/markdown",
      size: 12,
      buffer: Buffer.from("# Knowledge"),
    },
    1024,
  );

  assert.equal(normalized.fileName, "guide.md");
  assert.equal(normalized.mimeType, "text/markdown");
  assert.equal(normalized.hash.length, 64);
});

test("knowledge upload validation rejects MIME mismatches and invalid JSON", () => {
  assert.throws(
    () =>
      normalizeKnowledgeUpload(
        {
          originalname: "guide.pdf",
          mimetype: "text/plain",
          size: 5,
          buffer: Buffer.from("%PDF-"),
        },
        1024,
      ),
    BadRequestException,
  );
  assert.throws(
    () =>
      normalizeKnowledgeUpload(
        {
          originalname: "data.json",
          mimetype: "application/json",
          size: 3,
          buffer: Buffer.from("{x}"),
        },
        1024,
      ),
    BadRequestException,
  );
});

test("multipart knowledge upload creates scoped records, queues parsing, and audits", async () => {
  const queued: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const stored: Array<Record<string, unknown>> = [];
  const tx = {
    fileAsset: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "file-a",
        ...data,
      }),
    },
    knowledgeFile: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "knowledge-file-a",
        ...data,
      }),
    },
    task: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: "task-a",
        ...data,
      }),
    },
  };
  const prisma = {
    knowledgeBase: {
      findUnique: async () => ({
        id: "kb-a",
        appId: "app-a",
        tenantId: "tenant-a",
        name: "Knowledge",
        visibility: "tenant",
        status: "active",
        deletedAt: null,
      }),
    },
    $transaction: async (
      callback: (transaction: typeof tx) => Promise<unknown>,
    ) => callback(tx),
    task: {
      update: async () => undefined,
    },
  };
  const objectStorage = {
    upload: async (input: Record<string, unknown>) => {
      stored.push(input);
      return {
        bucket: "openmole-media",
        objectKey: "media/knowledge/file.txt",
        storagePurpose: "media",
      };
    },
    delete: async () => true,
  };
  const audit = {
    write: async (data: Record<string, unknown>) => {
      audits.push(data);
    },
  };
  const service = new KnowledgeService(
    prisma as never,
    { get: () => undefined } as never,
    {
      add: async (name: string, data: Record<string, unknown>) => {
        queued.push({ name, ...data });
        return { id: "job-a" };
      },
    } as never,
    {} as never,
    objectStorage as never,
    audit as never,
  );

  const result = await service.uploadFile(
    "kb-a",
    {
      originalname: "guide.txt",
      mimetype: "text/plain",
      size: 12,
      buffer: Buffer.from("hello world"),
    },
    { notes: "scope check" },
    tenantContext,
    {
      ip: "127.0.0.1",
      get: () => "test-agent",
    } as never,
  );

  assert.equal(result.file.id, "file-a");
  assert.equal(result.knowledgeFile.id, "knowledge-file-a");
  assert.equal(stored.length, 1);
  assert.equal(queued[0]?.name, "parse-file");
  assert.equal(audits[0]?.action, "knowledge.file.upload");
  assert.equal(audits[0]?.tenantId, "tenant-a");
});

test("retry rejects a knowledge file whose parse job is already pending", async () => {
  const knowledgeFile = {
    id: "knowledge-file-a",
    appId: "app-a",
    tenantId: "tenant-a",
    knowledgeBaseId: "kb-a",
    fileId: "file-a",
    parseStatus: "pending",
    errorMessage: null,
  };
  const service = new KnowledgeService(
    {
      knowledgeFile: {
        findUnique: async () => knowledgeFile,
      },
      fileAsset: {
        findUnique: async () => ({
          id: "file-a",
          appId: "app-a",
          tenantId: "tenant-a",
          deletedAt: null,
        }),
      },
    } as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
  );

  await assert.rejects(
    service.retryFile(
      knowledgeFile.id,
      { reason: "manual retry" },
      tenantContext,
    ),
    (error: unknown) =>
      error instanceof ConflictException &&
      error.getStatus() === 409 &&
      (error.getResponse() as { code?: string }).code ===
        "KNOWLEDGE_FILE_PARSE_PENDING",
  );
});

test("a cancelled knowledge file cannot be revived by a queued worker", async () => {
  const taskUpdates: Array<Record<string, unknown>> = [];
  const service = new KnowledgeService(
    {
      knowledgeFile: {
        updateMany: async () => ({ count: 0 }),
        findUnique: async () => ({
          id: "knowledge-file-a",
          parseStatus: "cancelled",
        }),
      },
      task: {
        updateMany: async (input: Record<string, unknown>) => {
          taskUpdates.push(input);
          return { count: 1 };
        },
      },
    } as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
  );

  const result = await service.parseQueuedFile(
    {
      knowledgeBaseId: "kb-a",
      knowledgeFileId: "knowledge-file-a",
      fileId: "file-a",
      taskId: "task-a",
    },
    0,
    3,
  );

  assert.deepEqual(result, {
    skipped: true,
    reason: "cancelled",
  });
  assert.equal(taskUpdates.length, 1);
  assert.deepEqual(
    (taskUpdates[0]?.data as Record<string, unknown>).status,
    "cancelled",
  );
});

test("media asset listing stays tenant-scoped and previews storage content", async () => {
  const asset = {
    id: "asset-image",
    appId: "app-a",
    tenantId: "tenant-a",
    bucket: "openmole-media",
    objectKey: "knowledge/app-a/tenant-a/hero.png",
    fileName: "hero.png",
    mimeType: "image/png",
    sizeBytes: 12,
    status: "active",
    deletedAt: null,
  };
  const service = new KnowledgeService(
    {
      fileAsset: {
        findMany: async () => [asset],
        count: async () => 1,
        findUnique: async () => asset,
      },
    } as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {
      download: async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "image/png" },
        }),
    } as never,
  );

  const page = await service.mediaAssets({}, tenantContext);
  assert.equal(page.total, 1);
  assert.equal(page.items[0]?.id, asset.id);

  const content = await service.mediaAssetContent(asset.id, tenantContext);
  assert.equal(content.contentType, "image/png");
  assert.deepEqual([...content.body], [1, 2, 3]);
  await assert.rejects(
    service.mediaAssetContent(asset.id, {
      ...tenantContext,
      tenantId: "tenant-b",
    }),
    /outside tenant context/,
  );
});
