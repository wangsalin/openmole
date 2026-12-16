import type { KnowledgeBatchUploadResponse } from '../../types/rag';

export const KNOWLEDGE_UPLOAD_MAX_FILES = 10;
export const KNOWLEDGE_UPLOAD_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.json',
] as const;

export type KnowledgeUploadItemStatus =
  | 'queued'
  | 'uploading'
  | 'created'
  | 'rejected'
  | 'failed'
  | 'cancelled';

export interface KnowledgeUploadQueueItem {
  id: string;
  file: File;
  status: KnowledgeUploadItemStatus;
  fileId: string | null;
  reason: string | null;
  retryable: boolean;
}

export interface KnowledgeUploadFileDescriptor {
  name: string;
  size: number;
}

const REASON_MESSAGES: Record<string, string> = {
  KNOWLEDGE_UPLOAD_FILES_REQUIRED: '请选择要上传的文件。',
  KNOWLEDGE_UPLOAD_TOO_MANY_FILES: '单次最多上传 10 个文件。',
  KNOWLEDGE_UPLOAD_TOTAL_SIZE_EXCEEDED: '待上传文件总大小不能超过 100 MB。',
  KNOWLEDGE_FILE_REQUIRED: '文件不能为空。',
  KNOWLEDGE_FILE_TYPE_UNSUPPORTED: '不支持该文件类型。',
  KNOWLEDGE_FILE_MIME_MISMATCH: '文件类型与扩展名不匹配。',
  KNOWLEDGE_FILE_TOO_LARGE: '单个文件不能超过 20 MB。',
  KNOWLEDGE_FILE_NAME_INVALID: '文件名无效，请重命名后重试。',
  KNOWLEDGE_FILE_SIGNATURE_INVALID: '文件内容与声明类型不匹配。',
  KNOWLEDGE_FILE_DUPLICATE: '该文件已存在于当前知识库。',
  KNOWLEDGE_FILE_INVALID: '文件未通过服务端校验。',
  KNOWLEDGE_FILE_PERSIST_FAILED: '文件记录保存失败，请重试。',
  KNOWLEDGE_FILE_UPLOAD_FAILED: '文件上传失败，请重试。',
  KNOWLEDGE_STORAGE_UNAVAILABLE: '对象存储暂不可用，请稍后重试。',
};

export function describeKnowledgeUploadReason(
  code: string | null | undefined,
  fallback = '文件未通过服务端校验，请检查后重新选择。',
) {
  if (!code) return fallback;
  return REASON_MESSAGES[code] ?? fallback;
}

export function validateKnowledgeUploadFile(
  file: KnowledgeUploadFileDescriptor,
) {
  const fileName = file.name.trim().toLowerCase();
  const extensionIndex = fileName.lastIndexOf('.');
  const extension =
    extensionIndex >= 0 ? fileName.slice(extensionIndex) : '';
  if (
    !KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS.includes(
      extension as (typeof KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS)[number],
    )
  ) {
    return '仅支持 PDF、DOCX、TXT、Markdown 和 JSON 文件。';
  }
  if (file.size <= 0) return '文件不能为空。';
  if (file.size > KNOWLEDGE_UPLOAD_MAX_FILE_BYTES) {
    return '单个文件不能超过 20 MB。';
  }
  return undefined;
}

function isPendingItem(item: KnowledgeUploadQueueItem) {
  return (
    item.status === 'queued' ||
    item.status === 'uploading' ||
    item.status === 'failed' ||
    item.status === 'cancelled'
  );
}

export function validateKnowledgeUploadSelection(
  files: KnowledgeUploadFileDescriptor[],
  existing: KnowledgeUploadQueueItem[],
) {
  const pending = existing.filter(isPendingItem);
  if (pending.length + files.length > KNOWLEDGE_UPLOAD_MAX_FILES) {
    return '最多同时保留 10 个待上传文件，请先移除部分文件。';
  }
  const pendingBytes = pending.reduce(
    (total, item) => total + item.file.size,
    0,
  );
  const selectedBytes = files.reduce(
    (total, item) => total + item.size,
    0,
  );
  const totalBytes = pendingBytes + selectedBytes;
  if (totalBytes > KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES) {
    return '待上传文件总大小不能超过 100 MB，请分批上传。';
  }
  return undefined;
}

export function createKnowledgeUploadItems(
  files: File[],
  createId: () => string,
): KnowledgeUploadQueueItem[] {
  return files.map((file) => {
    const validationError = validateKnowledgeUploadFile(file);
    return {
      id: createId(),
      file,
      status: validationError ? 'rejected' : 'queued',
      fileId: null,
      reason: validationError ?? null,
      retryable: false,
    };
  });
}

export function pendingKnowledgeUploadItems(
  items: KnowledgeUploadQueueItem[],
) {
  return items.filter((item) => item.status === 'queued');
}

export function retryableKnowledgeUploadItems(
  items: KnowledgeUploadQueueItem[],
) {
  return items.filter(
    (item) => item.status === 'failed' || item.status === 'cancelled',
  );
}

export function markKnowledgeUploadItems(
  items: KnowledgeUploadQueueItem[],
  targetIds: string[],
  update: Partial<
    Pick<KnowledgeUploadQueueItem, 'status' | 'reason' | 'retryable'>
  >,
) {
  const targets = new Set(targetIds);
  return items.map((item) =>
    targets.has(item.id) ? { ...item, ...update } : item,
  );
}

export function applyKnowledgeUploadResponse(
  items: KnowledgeUploadQueueItem[],
  targetIds: string[],
  response: KnowledgeBatchUploadResponse,
) {
  const outcomeById = new Map<
    string,
    KnowledgeBatchUploadResponse['items'][number]
  >();
  targetIds.forEach((id, index) => {
    const outcome = response.items[index];
    if (outcome) outcomeById.set(id, outcome);
  });

  return items.map((item) => {
    if (!targetIds.includes(item.id)) return item;
    const outcome = outcomeById.get(item.id);
    if (!outcome) {
      return {
        ...item,
        status: 'failed' as const,
        reason: '服务端未返回该文件的结果，请重试。',
        retryable: true,
      };
    }
    if (outcome.status === 'created') {
      return {
        ...item,
        status: 'created' as const,
        fileId: outcome.fileId,
        reason: null,
        retryable: false,
      };
    }
    if (outcome.status === 'rejected') {
      return {
        ...item,
        status: 'rejected' as const,
        fileId: null,
        reason: describeKnowledgeUploadReason(outcome.reason?.code),
        retryable: false,
      };
    }
    return {
      ...item,
      status: 'failed' as const,
      fileId: null,
      reason: describeKnowledgeUploadReason(
        outcome.reason?.code,
        '文件上传失败，请重试。',
      ),
      retryable: true,
    };
  });
}

export function knowledgeUploadUnfinishedCount(
  items: KnowledgeUploadQueueItem[],
) {
  return items.filter((item) => item.status !== 'created').length;
}
