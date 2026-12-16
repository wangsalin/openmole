export type RagScope = "platform" | "tenant" | "knowledge_base";
export type RagStatus = "active" | "inactive" | "disabled" | "archived";
export type KnowledgeParseStatus =
  "pending" | "running" | "succeeded" | "failed" | "cancelled";
export type KnowledgeIndexStatus = KnowledgeParseStatus;

export interface RagConfigValues {
  chunkSize: number;
  overlap: number;
  topK: number;
  minScore: number;
  rerank: boolean;
  searchDepth: number;
}

export interface RagConfigRecord {
  id: string;
  appId: string;
  tenantId?: string | null;
  knowledgeBaseId?: string | null;
  name: string;
  topK: number;
  scoreThreshold?: number | string | null;
  status: string;
  config?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RagConfigResponse {
  scope: {
    appId: string;
    tenantId: string | null;
    knowledgeBaseId?: string;
  };
  effective: RagConfigValues;
  layers: RagScope[];
  records: {
    platform?: RagConfigRecord | null;
    tenant?: RagConfigRecord | null;
    knowledgeBase?: RagConfigRecord | null;
  };
}

export interface RagConfigSaveInput extends Partial<RagConfigValues> {
  scope: RagScope;
  appId?: string;
  tenantId?: string;
  knowledgeBaseId?: string;
  name?: string;
  status?: RagStatus;
}

export interface RagDebugQueryInput {
  appId?: string;
  tenantId?: string;
  knowledgeBaseId?: string;
  query: string;
  topK?: number;
  minScore?: number;
  rerank?: boolean;
  searchDepth?: number;
}

export interface RagSource {
  citationId?: string;
  sourceType?: "knowledge_file" | "public_document" | "unknown" | string;
  sourceId?: string | null;
  title?: string | null;
  knowledgeBaseId?: string | null;
  knowledgeFileId?: string | null;
  publicDocumentId?: string | null;
  chunkId?: string | null;
  chunkIndex?: number | null;
  content: string;
  score: number;
  metadata?: unknown;
  fileName?: string | null;
  mimeType?: string | null;
  locator?: {
    kind: string;
    chunkIndex?: number | null;
  } | null;
  publicDocumentTitle?: string | null;
  publicDocumentSlug?: string | null;
  publicDocumentVersion?: number | null;
  publicDocumentStatus?: string | null;
}

export interface RagCitation {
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
  locator: {
    kind: string;
    chunkIndex: number | null;
  };
  publicDocumentVersion: number | null;
  publicDocumentSlug: string | null;
  mimeType: string | null;
}

export interface RagDebugResult {
  id: string;
  scope: RagConfigResponse["scope"];
  effectiveConfig: RagConfigValues;
  candidateCount: number;
  hitCount: number;
  latencyMs: number;
  sources: RagSource[];
  citations?: RagCitation[];
  answer?: string;
}

export interface KnowledgeBaseSummary {
  id: string;
  appId: string;
  tenantId?: string | null;
  name: string;
  description?: string | null;
  visibility?: string;
  status?: string;
  config?: Record<string, unknown> | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface KnowledgeIndexVersion {
  id: string;
  appId: string;
  tenantId?: string | null;
  knowledgeBaseId: string;
  version: number;
  status: KnowledgeIndexStatus;
  chunkCount: number;
  errorMessage?: string | null;
  taskId?: string | null;
  createdBy?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface KnowledgeIndexVersionsResponse
  extends KnowledgePage<KnowledgeIndexVersion> {
  latest: KnowledgeIndexVersion | null;
  lastSucceeded: KnowledgeIndexVersion | null;
}

export interface KnowledgeIndexRebuildResponse {
  jobId?: string | number;
  taskId: string;
  indexVersion: KnowledgeIndexVersion;
}

export interface KnowledgeFileAsset {
  id: string;
  appId: string;
  tenantId?: string | null;
  bucket: string;
  objectKey: string;
  fileName: string;
  mimeType?: string | null;
  sizeBytes: number;
  hash?: string | null;
  status?: string;
  metadata?: unknown;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface KnowledgeFile {
  id: string;
  appId: string;
  tenantId?: string | null;
  knowledgeBaseId: string;
  fileId: string;
  parseStatus: KnowledgeParseStatus;
  errorMessage?: string | null;
  createdAt?: string;
  updatedAt?: string;
  file?: KnowledgeFileAsset | null;
}

export interface KnowledgeFileDetail {
  knowledgeFile: KnowledgeFile;
  file?: KnowledgeFileAsset | null;
  chunks: KnowledgeChunk[];
  chunksTruncated: boolean;
}

export interface KnowledgeChunk {
  id: string;
  appId: string;
  tenantId?: string | null;
  knowledgeBaseId: string;
  knowledgeFileId?: string | null;
  chunkIndex: number;
  content: string;
  metadata?: unknown;
  createdAt?: string;
}

export interface KnowledgePage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export type KnowledgeFilesResponse = KnowledgePage<KnowledgeFile>;
export type KnowledgeChunksResponse = KnowledgePage<KnowledgeChunk>;
export type KnowledgeMediaAssetsResponse = KnowledgePage<KnowledgeFileAsset>;

export interface KnowledgeUploadResponse {
  file: KnowledgeFileAsset;
  knowledgeFile: KnowledgeFile;
  taskId: string;
  jobId?: string | number;
}

export type KnowledgeBatchUploadStatus = "created" | "rejected" | "failed";

export interface KnowledgeBatchUploadItem {
  fileName: string;
  status: KnowledgeBatchUploadStatus;
  fileId: string | null;
  reason: {
    code: string;
    message: string;
  } | null;
}

export interface KnowledgeBatchUploadResponse {
  items: KnowledgeBatchUploadItem[];
  totals: {
    accepted: number;
    rejected: number;
    failed: number;
  };
}

export interface KnowledgeRetryResponse {
  knowledgeFileId: string;
  taskId: string;
  jobId?: string | number;
  parseStatus: KnowledgeParseStatus;
}

export interface KnowledgeDeleteResponse {
  deleted: true;
  knowledgeFileId: string;
  fileId: string;
  objectDeleted: boolean;
}

export type KnowledgeIntegrityStatus =
  "present" | "missing" | "embedded" | "unsupported" | "error";

export interface KnowledgeIntegrityItem {
  knowledgeFileId: string;
  fileId: string;
  fileName?: string | null;
  status: KnowledgeIntegrityStatus;
  detail?: string;
}

export interface KnowledgeIntegrityResponse {
  scanned: number;
  limit: number;
  truncated: boolean;
  counts: Partial<Record<KnowledgeIntegrityStatus, number>>;
  items: KnowledgeIntegrityItem[];
}

export interface KnowledgeUsageBase {
  id: string;
  name?: string | null;
  count: number;
}

export interface KnowledgeUsageFile {
  knowledgeFileId: string;
  fileId?: string | null;
  fileName?: string | null;
  count: number;
}

export interface KnowledgeColdFile {
  knowledgeFileId: string;
  fileId?: string | null;
  fileName?: string | null;
}

export interface KnowledgeMiss {
  id: string;
  query: string;
  knowledgeBaseId?: string | null;
  createdAt: string;
}

export interface KnowledgeUsageResponse {
  total: number;
  sampled: number;
  sampleTruncated: boolean;
  hits: number;
  misses: number;
  hitRate: number;
  avgLatencyMs: number;
  p95LatencyMs?: number | null;
  topKnowledgeBases: KnowledgeUsageBase[];
  topFiles: KnowledgeUsageFile[];
  coldFiles: KnowledgeColdFile[];
  recentMisses: KnowledgeMiss[];
}

export interface PublicKnowledgeBaseInput {
  appId?: string;
  name: string;
  description?: string;
  config?: Record<string, unknown>;
  status?: RagStatus;
}

export type PublicKnowledgeDocumentStatus =
  "draft" | "published" | "archived";

export interface PublicKnowledgeDocument {
  id: string;
  appId: string;
  knowledgeBaseId: string;
  title: string;
  slug?: string | null;
  summary?: string | null;
  content: string;
  status: PublicKnowledgeDocumentStatus;
  version: number;
  publishedAt?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface PublicKnowledgeDocumentVersion {
  id: string;
  documentId: string;
  version: number;
  title: string;
  summary?: string | null;
  content: string;
  createdBy?: string | null;
  createdAt?: string;
}

export type PublicKnowledgeDocumentsResponse =
  KnowledgePage<PublicKnowledgeDocument>;

export interface PublicKnowledgeDocumentInput {
  appId?: string;
  title: string;
  slug?: string;
  summary?: string;
  content: string;
  status?: PublicKnowledgeDocumentStatus;
}

export interface PublicKnowledgeDocumentUpdateInput {
  title?: string;
  slug?: string | null;
  summary?: string;
  content?: string;
  status?: PublicKnowledgeDocumentStatus;
}

export interface PublicKnowledgeDocumentDeleteResponse {
  deleted: true;
  id: string;
}

export interface PublicKnowledgeUsageTopDocument {
  documentId: string;
  title?: string | null;
  slug?: string | null;
  status?: string | null;
  version?: number | null;
  hits: number;
}

export interface PublicKnowledgeUsageRecentHit {
  id: string;
  queryLogId: string;
  query: string;
  tenantId?: string | null;
  userId?: string | null;
  documentId: string;
  documentTitle?: string | null;
  chunkId?: string | null;
  score: number;
  latencyMs?: number | null;
  createdAt: string;
}

export interface PublicKnowledgeUsageResponse {
  knowledgeBaseId: string;
  totalQueries: number;
  sampledQueries: number;
  sampleTruncated: boolean;
  hitQueries: number;
  hitRate: number;
  publicChunkHits: number;
  topDocuments: PublicKnowledgeUsageTopDocument[];
  recentHits: PublicKnowledgeUsageRecentHit[];
}
