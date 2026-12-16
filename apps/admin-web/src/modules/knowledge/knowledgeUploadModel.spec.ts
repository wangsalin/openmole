import assert from 'node:assert/strict';
import test from 'node:test';
import type { KnowledgeBatchUploadResponse } from '../../types/rag';
import {
  applyKnowledgeUploadResponse,
  createKnowledgeUploadItems,
  describeKnowledgeUploadReason,
  knowledgeUploadUnfinishedCount,
  markKnowledgeUploadItems,
  pendingKnowledgeUploadItems,
  retryableKnowledgeUploadItems,
  validateKnowledgeUploadFile,
  validateKnowledgeUploadSelection,
} from './knowledgeUploadModel';

test('knowledge upload validation enforces supported types and 20 MB files', () => {
  assert.equal(
    validateKnowledgeUploadFile({ name: 'guide.md', size: 1024 }),
    undefined,
  );
  assert.match(
    validateKnowledgeUploadFile({ name: 'archive.zip', size: 1024 }) ?? '',
    /仅支持/,
  );
  assert.match(
    validateKnowledgeUploadFile({ name: 'empty.txt', size: 0 }) ?? '',
    /不能为空/,
  );
  assert.match(
    validateKnowledgeUploadFile({
      name: 'large.pdf',
      size: 20 * 1024 * 1024 + 1,
    }) ?? '',
    /20 MB/,
  );
});

test('knowledge upload selection keeps the batch and aggregate limits', () => {
  const existing = createKnowledgeUploadItems(
    [
      new File(['a'], 'one.txt', { type: 'text/plain' }),
      new File(['b'], 'two.txt', { type: 'text/plain' }),
    ],
    (() => {
      let id = 0;
      return () => `existing-${++id}`;
    })(),
  );
  assert.match(
    validateKnowledgeUploadSelection(
      Array.from({ length: 9 }, (_, index) => ({
        name: `${index}.txt`,
        size: 1,
      })),
      existing,
    ) ?? '',
    /最多同时保留 10 个/,
  );
  assert.match(
    validateKnowledgeUploadSelection(
      [{ name: 'huge.txt', size: 100 * 1024 * 1024 }],
      existing,
    ) ?? '',
    /100 MB/,
  );
});

test('knowledge upload queue marks client-invalid files without sending them', () => {
  let id = 0;
  const items = createKnowledgeUploadItems(
    [
      new File(['ok'], 'guide.txt', { type: 'text/plain' }),
      new File(['bad'], 'payload.exe', {
        type: 'application/octet-stream',
      }),
    ],
    () => `item-${++id}`,
  );
  assert.equal(items[0]?.status, 'queued');
  assert.equal(items[1]?.status, 'rejected');
  assert.equal(items[1]?.retryable, false);
  assert.deepEqual(
    pendingKnowledgeUploadItems(items).map((item) => item.id),
    ['item-1'],
  );
});

test('knowledge upload response supports partial success and retryable failures', () => {
  let id = 0;
  const items = createKnowledgeUploadItems(
    [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
      new File(['c'], 'c.txt', { type: 'text/plain' }),
      new File(['d'], 'd.txt', { type: 'text/plain' }),
    ],
    () => `item-${++id}`,
  );
  const response: KnowledgeBatchUploadResponse = {
    items: [
      {
        fileName: 'a.txt',
        status: 'created',
        fileId: 'file-a',
        reason: null,
      },
      {
        fileName: 'b.txt',
        status: 'rejected',
        fileId: null,
        reason: {
          code: 'KNOWLEDGE_FILE_DUPLICATE',
          message: 'duplicate',
        },
      },
      {
        fileName: 'c.txt',
        status: 'failed',
        fileId: null,
        reason: {
          code: 'KNOWLEDGE_FILE_UPLOAD_FAILED',
          message: 'failed',
        },
      },
      {
        fileName: 'd.txt',
        status: 'created',
        fileId: 'file-d',
        reason: null,
      },
    ],
    totals: { accepted: 2, rejected: 1, failed: 1 },
  };
  const result = applyKnowledgeUploadResponse(
    items,
    items.map((item) => item.id),
    response,
  );
  assert.equal(result[0]?.status, 'created');
  assert.equal(result[0]?.fileId, 'file-a');
  assert.equal(result[1]?.status, 'rejected');
  assert.match(result[1]?.reason ?? '', /已存在/);
  assert.equal(result[2]?.status, 'failed');
  assert.equal(result[2]?.retryable, true);
  assert.equal(knowledgeUploadUnfinishedCount(result), 2);
  assert.deepEqual(
    retryableKnowledgeUploadItems(result).map((item) => item.file.name),
    ['c.txt'],
  );

  const cancelled = markKnowledgeUploadItems(result, ['item-3'], {
    status: 'cancelled',
    reason: '上传已取消，可重试未完成文件。',
    retryable: true,
  });
  assert.equal(cancelled[2]?.status, 'cancelled');
  assert.equal(cancelled[2]?.retryable, true);
  assert.match(
    describeKnowledgeUploadReason('KNOWLEDGE_FILE_TOO_LARGE'),
    /20 MB/,
  );
});
