import { apiDownload, apiRequest } from "../../api";
import { ActiveContext } from "../../types";
import {
  KnowledgeBaseSummary,
  KnowledgeBatchUploadResponse,
  KnowledgeChunksResponse,
  KnowledgeDeleteResponse,
  KnowledgeFileDetail,
  KnowledgeFilesResponse,
  KnowledgeIntegrityResponse,
  KnowledgeIndexRebuildResponse,
  KnowledgeIndexVersionsResponse,
  KnowledgeMediaAssetsResponse,
  KnowledgeRetryResponse,
  KnowledgeUploadResponse,
  KnowledgeUsageResponse,
  PublicKnowledgeBaseInput,
  PublicKnowledgeDocument,
  PublicKnowledgeDocumentDeleteResponse,
  PublicKnowledgeDocumentInput,
  PublicKnowledgeDocumentsResponse,
  PublicKnowledgeDocumentUpdateInput,
  PublicKnowledgeDocumentVersion,
  PublicKnowledgeUsageResponse,
  RagConfigResponse,
  RagConfigSaveInput,
  RagDebugQueryInput,
  RagDebugResult,
} from "../../types/rag";

function queryString(
  values: Record<string, string | number | boolean | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : "";
}

export function getRagConfig(
  context?: ActiveContext,
  filters: {
    appId?: string;
    tenantId?: string;
    knowledgeBaseId?: string;
  } = {},
) {
  return apiRequest<RagConfigResponse>(
    `/admin/v1/ai/rag/config${queryString(filters)}`,
    { context },
  );
}

export function listKnowledgeIndexVersions(
  knowledgeBaseId: string,
  context?: ActiveContext,
  filters: {
    status?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  return apiRequest<KnowledgeIndexVersionsResponse>(
    `/admin/v1/knowledge-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/index-versions${queryString(filters)}`,
    { context },
  );
}

export function rebuildKnowledgeIndex(
  knowledgeBaseId: string,
  context?: ActiveContext,
) {
  return apiRequest<KnowledgeIndexRebuildResponse>(
    `/admin/v1/knowledge-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/rebuild-index`,
    {
      method: "POST",
      context,
    },
  );
}

export function saveRagConfig(
  input: RagConfigSaveInput,
  context?: ActiveContext,
) {
  return apiRequest<{
    scope: string;
    config: RagConfigResponse["effective"];
    record: RagConfigResponse["records"]["platform"];
  }>("/admin/v1/ai/rag/config", {
    method: "PATCH",
    body: JSON.stringify(input),
    context,
  });
}

export function debugRagQuery(
  input: RagDebugQueryInput,
  context?: ActiveContext,
) {
  return apiRequest<RagDebugResult>("/admin/v1/ai/rag/debug-query", {
    method: "POST",
    body: JSON.stringify(input),
    context,
  });
}

export async function listKnowledgeBases(
  context?: ActiveContext,
  filters: {
    q?: string;
    status?: string;
    knowledgeBaseId?: string;
  } = {},
) {
  const data = await apiRequest<
    KnowledgeBaseSummary[] | { items: KnowledgeBaseSummary[] }
  >(
    `/admin/v1/knowledge-bases${queryString({
      ...filters,
      page: 1,
      pageSize: 200,
    })}`,
    { context },
  );
  return Array.isArray(data) ? data : data.items;
}

export function listKnowledgeFiles(
  context?: ActiveContext,
  filters: {
    knowledgeBaseId?: string;
    parseStatus?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  return apiRequest<KnowledgeFilesResponse>(
    `/admin/v1/knowledge-files${queryString(filters)}`,
    { context },
  );
}

export function listKnowledgeMediaAssets(
  context?: ActiveContext,
  filters: {
    kind?: "image" | "video" | "audio" | "";
    q?: string;
    mimeType?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  return apiRequest<KnowledgeMediaAssetsResponse>(
    `/admin/v1/knowledge/media-assets${queryString(filters)}`,
    { context },
  );
}

export function downloadKnowledgeMediaAsset(
  id: string,
  context?: ActiveContext,
) {
  return apiDownload(
    `/admin/v1/knowledge/media-assets/${encodeURIComponent(id)}/content`,
    { context },
  );
}

export function getKnowledgeFile(
  id: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<KnowledgeFileDetail>(
    `/admin/v1/knowledge-files/${encodeURIComponent(id)}`,
    { context, signal },
  );
}

export function uploadKnowledgeFile(
  knowledgeBaseId: string,
  file: File,
  context?: ActiveContext,
  notes?: string,
) {
  const body = new FormData();
  body.set("file", file);
  if (notes?.trim()) body.set("notes", notes.trim());
  return apiRequest<KnowledgeUploadResponse>(
    `/admin/v1/knowledge-bases/${encodeURIComponent(knowledgeBaseId)}/files/upload`,
    {
      method: "POST",
      body,
      context,
    },
  );
}

export function uploadKnowledgeFilesBatch(
  knowledgeBaseId: string,
  files: File[],
  context?: ActiveContext,
  notes?: string,
  signal?: AbortSignal,
) {
  const body = new FormData();
  for (const file of files) body.append("files", file);
  if (notes?.trim()) body.set("notes", notes.trim());
  return apiRequest<KnowledgeBatchUploadResponse>(
    `/admin/v1/knowledge-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/files/batch`,
    {
      method: "POST",
      body,
      context,
      signal,
    },
  );
}

export function retryKnowledgeFile(
  id: string,
  context?: ActiveContext,
  reason?: string,
) {
  return apiRequest<KnowledgeRetryResponse>(
    `/admin/v1/knowledge-files/${encodeURIComponent(id)}/retry`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
      context,
    },
  );
}

export function deleteKnowledgeFile(
  id: string,
  reason: string,
  context?: ActiveContext,
) {
  return apiRequest<KnowledgeDeleteResponse>(
    `/admin/v1/knowledge-files/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      body: JSON.stringify({ reason }),
      context,
    },
  );
}

export function listKnowledgeChunks(
  context?: ActiveContext,
  filters: {
    knowledgeBaseId?: string;
    knowledgeFileId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  return apiRequest<KnowledgeChunksResponse>(
    `/admin/v1/knowledge-chunks${queryString(filters)}`,
    { context },
  );
}

export function inspectKnowledgeIntegrity(
  context?: ActiveContext,
  filters: { limit?: number } = {},
) {
  return apiRequest<KnowledgeIntegrityResponse>(
    `/admin/v1/knowledge/integrity${queryString(filters)}`,
    { context },
  );
}

export function getKnowledgeUsage(
  context?: ActiveContext,
  filters: { from?: string; to?: string } = {},
) {
  return apiRequest<KnowledgeUsageResponse>(
    `/admin/v1/ai/knowledge-usage${queryString(filters)}`,
    { context },
  );
}

export async function listPublicKnowledgeBases(context?: ActiveContext) {
  const data = await apiRequest<
    KnowledgeBaseSummary[] | { items: KnowledgeBaseSummary[] }
  >("/admin/v1/knowledge/public-bases", { context });
  return Array.isArray(data) ? data : data.items;
}

export function createPublicKnowledgeBase(
  input: PublicKnowledgeBaseInput,
  context?: ActiveContext,
) {
  return apiRequest<KnowledgeBaseSummary>("/admin/v1/knowledge/public-bases", {
    method: "POST",
    body: JSON.stringify(input),
    context,
  });
}

export function updatePublicKnowledgeBase(
  id: string,
  input: Partial<Omit<PublicKnowledgeBaseInput, "appId">>,
  context?: ActiveContext,
) {
  return apiRequest<KnowledgeBaseSummary>(
    `/admin/v1/knowledge/public-bases/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
      context,
    },
  );
}

export async function listPublicKnowledgeDocuments(
  knowledgeBaseId: string,
  context?: ActiveContext,
  filters: {
    q?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const data = await apiRequest<
    PublicKnowledgeDocumentsResponse | PublicKnowledgeDocument[]
  >(
    `/admin/v1/knowledge/public-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/documents${queryString(filters)}`,
    { context },
  );
  if (!Array.isArray(data)) return data;
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  return {
    items: data,
    page,
    pageSize,
    total: data.length,
    hasMore: false,
  } satisfies PublicKnowledgeDocumentsResponse;
}

export function createPublicKnowledgeDocument(
  knowledgeBaseId: string,
  input: PublicKnowledgeDocumentInput,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/documents`,
    {
      method: "POST",
      body: JSON.stringify(input),
      context,
    },
  );
}

export function getPublicKnowledgeDocument(
  id: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(id)}`,
    { context, signal },
  );
}

export function updatePublicKnowledgeDocument(
  id: string,
  input: PublicKnowledgeDocumentUpdateInput,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
      context,
    },
  );
}

export function deletePublicKnowledgeDocument(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocumentDeleteResponse>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      context,
    },
  );
}

export function publishPublicKnowledgeDocument(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(
      id,
    )}/publish`,
    {
      method: "POST",
      context,
    },
  );
}

export function archivePublicKnowledgeDocument(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(
      id,
    )}/archive`,
    {
      method: "POST",
      context,
    },
  );
}

export function listPublicKnowledgeDocumentVersions(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocumentVersion[]>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(
      id,
    )}/versions`,
    { context },
  );
}

export function restorePublicKnowledgeDocumentVersion(
  id: string,
  version: number,
  context?: ActiveContext,
) {
  return apiRequest<PublicKnowledgeDocument>(
    `/admin/v1/knowledge/public-documents/${encodeURIComponent(
      id,
    )}/versions/${version}/restore`,
    {
      method: "POST",
      context,
    },
  );
}

export function getPublicKnowledgeDocumentUsage(
  knowledgeBaseId: string,
  context?: ActiveContext,
  filters: { from?: string; to?: string } = {},
) {
  return apiRequest<PublicKnowledgeUsageResponse>(
    `/admin/v1/knowledge/public-bases/${encodeURIComponent(
      knowledgeBaseId,
    )}/documents/usage${queryString(filters)}`,
    { context },
  );
}
