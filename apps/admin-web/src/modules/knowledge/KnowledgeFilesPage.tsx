import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DatabaseZap,
  FileSearch,
  Film,
  Images,
  Music2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  downloadKnowledgeMediaAsset,
  getKnowledgeFile,
  inspectKnowledgeIntegrity,
  listKnowledgeBases,
  listKnowledgeChunks,
  listKnowledgeFiles,
  listKnowledgeMediaAssets,
  deleteKnowledgeFile,
  retryKnowledgeFile,
} from "../../api/modules/rag";
import { useAuth } from "../../AuthContext";
import { usePermissions } from "../../shared/permissions/PermissionContext";
import { AccessState } from "../../shared/ui/AccessState";
import { DangerConfirmDialog } from "../../shared/ui/DangerConfirmDialog";
import { DrawerFrame } from "../../shared/ui/DrawerFrame";
import { ErrorBanner } from "../../shared/ui/ErrorBanner";
import { Page } from "../../shared/ui/Page";
import { PaginationBar } from "../../shared/ui/PaginationBar";
import { SuccessBanner } from "../../shared/ui/SuccessBanner";
import { formatCell } from "../../shared/utils/format";
import {
  KnowledgeChunk,
  KnowledgeFile,
  KnowledgeFileAsset,
  KnowledgeIntegrityResponse,
  KnowledgeIntegrityStatus,
} from "../../types/rag";
import { KnowledgeUploadDrawer } from "./KnowledgeUploadDrawer";
import "./knowledge-ios.css";

const PAGE_SIZE = 20;
const statusOptions = [
  ["", "全部状态"],
  ["pending", "待解析"],
  ["running", "解析中"],
  ["succeeded", "已完成"],
  ["failed", "失败"],
  ["cancelled", "已取消"],
] as const;

const parseStatusLabels: Record<string, string> = Object.fromEntries(
  statusOptions.slice(1).map(([value, label]) => [value, label]),
);

const integrityStatusLabels: Record<KnowledgeIntegrityStatus, string> = {
  present: "对象存在",
  missing: "对象缺失",
  embedded: "内嵌内容",
  unsupported: "无法探测",
  error: "探测失败",
};

function statusTone(status: string) {
  if (status === "succeeded" || status === "present" || status === "embedded") {
    return "badge-success";
  }
  if (status === "failed" || status === "error" || status === "missing") {
    return "badge-danger";
  }
  if (status === "running" || status === "unsupported") {
    return "badge-warning";
  }
  return "badge-neutral";
}

function formatBytes(value?: number) {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return "—";
  }
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function ChunkCard({ chunk }: { chunk: KnowledgeChunk }) {
  return (
    <article className="knowledge-chunk-card">
      <div className="knowledge-chunk-head">
        <strong>Chunk #{chunk.chunkIndex}</strong>
        <span className="status-badge badge-neutral">{chunk.id}</span>
      </div>
      <p>{chunk.content}</p>
      <small>
        {chunk.knowledgeFileId ?? "无关联文件"} · {formatCell(chunk.createdAt)}
      </small>
    </article>
  );
}

function FileDetailDrawer({
  file,
  onClose,
}: {
  file: KnowledgeFile;
  onClose(): void;
}) {
  const auth = useAuth();
  const detail = useQuery({
    queryKey: ["knowledge-file-detail", auth.activeContext, file.id],
    queryFn: ({ signal }) =>
      getKnowledgeFile(file.id, auth.activeContext, signal),
  });
  const knowledgeFile = detail.data?.knowledgeFile ?? file;
  const asset = detail.data?.file ?? file.file;

  return (
    <DrawerFrame
      title="知识文件详情"
      subtitle={asset?.fileName ?? knowledgeFile.id}
      panelClassName="drawer-panel knowledge-file-drawer"
      role="dialog"
      ariaModal
      ariaLabel="知识文件详情"
      closeAriaLabel="关闭文件详情"
      closeAutoFocus
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="knowledge-detail-body">
        {detail.error ? <ErrorBanner error={detail.error} /> : null}
        {detail.isLoading ? (
          <div className="empty-state">正在读取文件与 Chunk…</div>
        ) : null}
        <section>
          <h3>解析状态</h3>
          <div className="knowledge-kv">
            <span>状态</span>
            <strong>
              <span
                className={`status-badge ${statusTone(knowledgeFile.parseStatus)}`}
              >
                {parseStatusLabels[knowledgeFile.parseStatus] ??
                  knowledgeFile.parseStatus}
              </span>
            </strong>
            <span>知识库</span>
            <strong>{knowledgeFile.knowledgeBaseId}</strong>
            <span>知识文件 ID</span>
            <strong>{knowledgeFile.id}</strong>
            <span>文件资源 ID</span>
            <strong>{knowledgeFile.fileId}</strong>
            <span>更新时间</span>
            <strong>{formatCell(knowledgeFile.updatedAt)}</strong>
          </div>
          {knowledgeFile.errorMessage ? (
            <div className="knowledge-error-note">
              <strong>解析失败信息</strong>
              <pre>{knowledgeFile.errorMessage}</pre>
            </div>
          ) : null}
        </section>
        <section>
          <h3>文件资源</h3>
          <div className="knowledge-kv">
            <span>文件名</span>
            <strong>{asset?.fileName ?? "—"}</strong>
            <span>类型</span>
            <strong>{asset?.mimeType ?? "—"}</strong>
            <span>大小</span>
            <strong>{formatBytes(asset?.sizeBytes)}</strong>
            <span>Bucket</span>
            <strong>{asset?.bucket ?? "—"}</strong>
            <span>Object Key</span>
            <strong className="knowledge-break">
              {asset?.objectKey ?? "—"}
            </strong>
          </div>
        </section>
        <section>
          <div className="panel-heading">
            <div>
              <h3>Chunk 内容</h3>
              <p>最多展示 500 个 Chunk，按 chunkIndex 升序排列。</p>
            </div>
            <span className="status-badge badge-neutral">
              {detail.data?.chunks.length ?? 0} 个
            </span>
          </div>
          {detail.data?.chunksTruncated ? (
            <div className="knowledge-inline-warning">
              结果已截断，当前只展示前 500 个 Chunk。
            </div>
          ) : null}
          {detail.data?.chunks.length ? (
            <div className="knowledge-chunk-list">
              {detail.data.chunks.map((chunk) => (
                <ChunkCard chunk={chunk} key={chunk.id} />
              ))}
            </div>
          ) : detail.isLoading ? null : (
            <div className="empty-state">该文件还没有可展示的 Chunk。</div>
          )}
        </section>
      </div>
    </DrawerFrame>
  );
}

function mediaKind(asset: KnowledgeFileAsset) {
  const mimeType = asset.mimeType ?? "";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "file";
}

function MediaPreviewDrawer({
  asset,
  onClose,
}: {
  asset: KnowledgeFileAsset;
  onClose(): void;
}) {
  const auth = useAuth();
  const preview = useQuery({
    queryKey: ["knowledge-media-preview", auth.activeContext, asset.id],
    queryFn: () => downloadKnowledgeMediaAsset(asset.id, auth.activeContext),
  });
  const objectUrl = useMemo(
    () =>
      preview.data?.blob ? URL.createObjectURL(preview.data.blob) : undefined,
    [preview.data?.blob],
  );
  useEffect(
    () => () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
    [objectUrl],
  );
  const kind = mediaKind(asset);
  const renderable = Boolean(preview.data?.blob.type.startsWith(`${kind}/`));

  return (
    <DrawerFrame
      title="媒体资产预览"
      subtitle={asset.fileName}
      panelClassName="drawer-panel knowledge-media-drawer"
      closeAriaLabel="关闭媒体预览"
      closeAutoFocus
      onEscape={onClose}
      onClose={onClose}
    >
      {preview.error ? <ErrorBanner error={preview.error} /> : null}
      {preview.isLoading ? (
        <div className="empty-state">正在通过受保护接口读取对象存储…</div>
      ) : null}
      {objectUrl && renderable ? (
        <div className={`knowledge-media-preview knowledge-media-${kind}`}>
          {kind === "image" ? (
            <img src={objectUrl} alt={asset.fileName} />
          ) : kind === "video" ? (
            <video src={objectUrl} controls preload="metadata" />
          ) : (
            <audio src={objectUrl} controls preload="metadata" />
          )}
        </div>
      ) : preview.isSuccess ? (
        <div className="empty-state">
          当前演示数据未内置该媒体格式的可播放样本，可通过下方按钮下载原始文件。
        </div>
      ) : null}
      <div className="knowledge-kv">
        <span>媒体类型</span>
        <strong>{asset.mimeType ?? "—"}</strong>
        <span>文件大小</span>
        <strong>{formatBytes(asset.sizeBytes)}</strong>
        <span>存储桶</span>
        <strong>{asset.bucket}</strong>
        <span>对象 Key</span>
        <strong className="knowledge-break">{asset.objectKey}</strong>
        <span>创建时间</span>
        <strong>{formatCell(asset.createdAt)}</strong>
      </div>
      {objectUrl ? (
        <a
          className="secondary-button"
          href={objectUrl}
          download={asset.fileName}
        >
          下载原始文件
        </a>
      ) : null}
    </DrawerFrame>
  );
}

function IntegrityResults({ result }: { result: KnowledgeIntegrityResponse }) {
  return (
    <section className="panel knowledge-integrity-panel">
      <div className="panel-heading">
        <div>
          <h2>完整性巡检结果</h2>
          <p>
            扫描 {result.scanned} 个文件，巡检上限 {result.limit}。
            {result.truncated
              ? " 已达到上限，本次结果可能未覆盖全部文件。"
              : " 已覆盖本次扫描范围。"}
          </p>
        </div>
      </div>
      <div className="knowledge-integrity-counts">
        {(
          Object.entries(integrityStatusLabels) as Array<
            [KnowledgeIntegrityStatus, string]
          >
        ).map(([status, label]) => (
          <div key={status}>
            <span>{label}</span>
            <strong>{result.counts[status] ?? 0}</strong>
          </div>
        ))}
      </div>
      {result.items.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>文件</th>
                <th>状态</th>
                <th>详情</th>
                <th>知识文件 ID</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => (
                <tr
                  key={item.knowledgeFileId}
                  className={
                    ["missing", "error"].includes(item.status)
                      ? "knowledge-row-danger"
                      : item.status === "unsupported"
                        ? "knowledge-row-warning"
                        : ""
                  }
                >
                  <td>{item.fileName ?? "—"}</td>
                  <td>
                    <span className={`status-badge ${statusTone(item.status)}`}>
                      {integrityStatusLabels[item.status]}
                    </span>
                  </td>
                  <td>{item.detail ?? "—"}</td>
                  <td className="knowledge-break">{item.knowledgeFileId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">当前范围内没有可巡检的知识文件。</div>
      )}
    </section>
  );
}

export function KnowledgeFilesPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canReadFiles = permissions.can("knowledge.file.read");
  const canReadChunks = permissions.can("knowledge.chunk.read");
  const canReadBases = permissions.can("knowledge.base.read");
  const canUpload = permissions.can("knowledge.file.upload");
  const canInspect = permissions.can("knowledge.integrity.read");
  const canRetry = permissions.can("knowledge.file.retry");
  const canDelete = permissions.can("knowledge.file.delete");
  const availableTabs: Array<"files" | "chunks" | "media"> = [
    ...(canReadFiles ? (["files", "media"] as const) : []),
    ...(canReadChunks ? (["chunks"] as const) : []),
  ];
  const [tab, setTab] = useState<"files" | "chunks" | "media">("files");
  const [knowledgeBaseId, setKnowledgeBaseId] = useState("");
  const [parseStatus, setParseStatus] = useState("");
  const [queryDraft, setQueryDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [chunkQueryDraft, setChunkQueryDraft] = useState("");
  const [chunkQueryText, setChunkQueryText] = useState("");
  const [chunkPage, setChunkPage] = useState(1);
  const [mediaKindFilter, setMediaKindFilter] = useState<
    "" | "image" | "video" | "audio"
  >("");
  const [mediaQueryDraft, setMediaQueryDraft] = useState("");
  const [mediaQuery, setMediaQuery] = useState("");
  const [mediaPage, setMediaPage] = useState(1);
  const [selectedFile, setSelectedFile] = useState<KnowledgeFile>();
  const [selectedMedia, setSelectedMedia] = useState<KnowledgeFileAsset>();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeFile>();
  const [actionMessage, setActionMessage] = useState<string>();

  const bases = useQuery({
    queryKey: ["knowledge-file-bases", auth.activeContext],
    queryFn: () => listKnowledgeBases(auth.activeContext),
    enabled: canReadBases,
  });
  const files = useQuery({
    queryKey: [
      "knowledge-files",
      auth.activeContext,
      knowledgeBaseId,
      parseStatus,
      query,
      page,
    ],
    queryFn: () =>
      listKnowledgeFiles(auth.activeContext, {
        knowledgeBaseId,
        parseStatus,
        q: query,
        page,
        pageSize: PAGE_SIZE,
      }),
    enabled: tab === "files" && canReadFiles,
  });
  const chunks = useQuery({
    queryKey: [
      "knowledge-chunks",
      auth.activeContext,
      knowledgeBaseId,
      chunkQueryText,
      chunkPage,
    ],
    queryFn: () =>
      listKnowledgeChunks(auth.activeContext, {
        knowledgeBaseId,
        q: chunkQueryText,
        page: chunkPage,
        pageSize: PAGE_SIZE,
      }),
    enabled: tab === "chunks" && canReadChunks,
  });
  const mediaAssets = useQuery({
    queryKey: [
      "knowledge-media-assets",
      auth.activeContext,
      mediaKindFilter,
      mediaQuery,
      mediaPage,
    ],
    queryFn: () =>
      listKnowledgeMediaAssets(auth.activeContext, {
        kind: mediaKindFilter,
        q: mediaQuery,
        page: mediaPage,
        pageSize: PAGE_SIZE,
      }),
    enabled: tab === "media" && canReadFiles,
  });
  useEffect(() => {
    if (!availableTabs.includes(tab) && availableTabs.length) {
      setTab(availableTabs[0]);
    }
  }, [availableTabs, tab]);
  const integrity = useMutation({
    mutationFn: () =>
      inspectKnowledgeIntegrity(auth.activeContext, { limit: 50 }),
  });
  const retry = useMutation({
    mutationFn: (file: KnowledgeFile) =>
      retryKnowledgeFile(file.id, auth.activeContext, "管理员手动重试解析"),
    onSuccess: async (result, file) => {
      setActionMessage(
        `文件“${file.file?.fileName ?? file.id}”已重新加入解析队列。`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["knowledge-files"] }),
        queryClient.invalidateQueries({ queryKey: ["knowledge-file-detail"] }),
      ]);
      if (result.parseStatus !== "pending") {
        setActionMessage("解析任务已提交，请刷新状态。");
      }
    },
  });
  const remove = useMutation({
    mutationFn: ({ file, reason }: { file: KnowledgeFile; reason: string }) =>
      deleteKnowledgeFile(file.id, reason, auth.activeContext),
    onSuccess: async (result, variables) => {
      setDeleteTarget(undefined);
      setSelectedFile(undefined);
      setActionMessage(
        result.objectDeleted
          ? `文件“${variables.file.file?.fileName ?? variables.file.id}”已删除，对象存储清理完成。`
          : `文件记录已删除，但对象存储清理失败，请联系运维检查孤儿对象。`,
      );
      await queryClient.invalidateQueries({ queryKey: ["knowledge-files"] });
    },
  });

  if (!availableTabs.length) {
    return (
      <AccessState
        title="无权查看知识资产"
        message="当前角色缺少 knowledge.file.read 与 knowledge.chunk.read 权限。"
      />
    );
  }

  const baseNames = new Map(
    (bases.data ?? []).map((base) => [base.id, base.name]),
  );

  function submitFileSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(queryDraft.trim());
  }

  function submitChunkSearch(event: FormEvent) {
    event.preventDefault();
    setChunkPage(1);
    setChunkQueryText(chunkQueryDraft.trim());
  }

  function submitMediaSearch(event: FormEvent) {
    event.preventDefault();
    setMediaPage(1);
    setMediaQuery(mediaQueryDraft.trim());
  }

  return (
    <Page
      title="知识资产与媒体治理"
      description="查看文件解析状态、检查 Chunk 内容、预览媒体资产，并对对象存储引用执行完整性巡检。"
      right={
        canUpload || canInspect ? (
          <div className="knowledge-page-actions">
            {canUpload ? (
              <div className="knowledge-upload-action">
                <button
                  type="button"
                  className="primary-button"
                  disabled={!canReadBases || !bases.data?.length}
                  title={
                    !canReadBases
                      ? "上传前需要 knowledge.base.read 权限以选择知识库"
                      : !bases.data?.length
                        ? "当前范围没有可用知识库"
                        : undefined
                  }
                  onClick={() => setUploadOpen(true)}
                >
                  <Upload size={16} />
                  上传文件
                </button>
                {!canReadBases ? (
                  <span className="knowledge-upload-hint" role="note">
                    缺少 knowledge.base.read，暂时无法选择知识库上传
                  </span>
                ) : null}
              </div>
            ) : null}
            {canInspect ? (
              <button
                type="button"
                className="ghost-button"
                disabled={integrity.isPending}
                onClick={() => integrity.mutate()}
              >
                <ShieldCheck size={16} />
                {integrity.isPending ? "巡检中…" : "运行完整性巡检"}
              </button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {actionMessage ? (
        <SuccessBanner
          message={actionMessage}
          onClose={() => setActionMessage(undefined)}
        />
      ) : null}
      {retry.error ? (
        <section className="panel">
          <ErrorBanner error={retry.error} />
        </section>
      ) : null}
      <section className="panel knowledge-files-panel">
        <div
          className="knowledge-tabs"
          role="tablist"
          aria-label="知识治理视图"
        >
          {canReadFiles ? (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "files"}
              className={tab === "files" ? "active" : ""}
              onClick={() => setTab("files")}
            >
              <FileSearch size={16} />
              文件清单
            </button>
          ) : null}
          {canReadChunks ? (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "chunks"}
              className={tab === "chunks" ? "active" : ""}
              onClick={() => setTab("chunks")}
            >
              <DatabaseZap size={16} />
              Chunk 检索
            </button>
          ) : null}
          {canReadFiles ? (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "media"}
              className={tab === "media" ? "active" : ""}
              onClick={() => setTab("media")}
            >
              <Images size={16} />
              媒体资产
            </button>
          ) : null}
        </div>

        <div className="knowledge-filter-row">
          {tab !== "media" && canReadBases ? (
            <label>
              知识库
              <select
                value={knowledgeBaseId}
                onChange={(event) => {
                  setKnowledgeBaseId(event.target.value);
                  setPage(1);
                  setChunkPage(1);
                }}
              >
                <option value="">全部知识库</option>
                {(bases.data ?? []).map((base) => (
                  <option value={base.id} key={base.id}>
                    {base.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {tab === "files" ? (
            <>
              <label>
                解析状态
                <select
                  value={parseStatus}
                  onChange={(event) => {
                    setParseStatus(event.target.value);
                    setPage(1);
                  }}
                >
                  {statusOptions.map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <form
                className="knowledge-search-form"
                onSubmit={submitFileSearch}
              >
                <label>
                  文件名
                  <input
                    value={queryDraft}
                    maxLength={120}
                    placeholder="搜索文件名"
                    onChange={(event) => setQueryDraft(event.target.value)}
                  />
                </label>
                <button type="submit" className="ghost-button">
                  搜索
                </button>
              </form>
            </>
          ) : tab === "chunks" ? (
            <form
              className="knowledge-search-form"
              onSubmit={submitChunkSearch}
            >
              <label>
                Chunk 内容
                <input
                  value={chunkQueryDraft}
                  maxLength={120}
                  placeholder="搜索 Chunk 文本"
                  onChange={(event) => setChunkQueryDraft(event.target.value)}
                />
              </label>
              <button type="submit" className="ghost-button">
                搜索
              </button>
            </form>
          ) : (
            <>
              <label>
                媒体类型
                <select
                  value={mediaKindFilter}
                  onChange={(event) => {
                    setMediaKindFilter(
                      event.target.value as "" | "image" | "video" | "audio",
                    );
                    setMediaPage(1);
                  }}
                >
                  <option value="">全部媒体</option>
                  <option value="image">图片</option>
                  <option value="video">视频</option>
                  <option value="audio">音频</option>
                </select>
              </label>
              <form
                className="knowledge-search-form"
                onSubmit={submitMediaSearch}
              >
                <label>
                  文件名
                  <input
                    value={mediaQueryDraft}
                    maxLength={120}
                    placeholder="搜索媒体文件名"
                    onChange={(event) => setMediaQueryDraft(event.target.value)}
                  />
                </label>
                <button type="submit" className="ghost-button">
                  搜索
                </button>
              </form>
            </>
          )}
        </div>
        {canReadBases && bases.error ? (
          <ErrorBanner error={bases.error} />
        ) : null}
      </section>

      {tab === "files" ? (
        <section className="panel knowledge-assets-panel">
          <div className="panel-heading">
            <div>
              <h2>知识文件</h2>
              <p>解析失败的文件会在列表中保留脱敏错误信息。</p>
            </div>
            <span className="status-badge badge-neutral">
              {files.data?.total ?? 0} 个
            </span>
          </div>
          {files.error ? <ErrorBanner error={files.error} /> : null}
          {files.isLoading ? (
            <div className="empty-state">正在加载知识文件…</div>
          ) : files.data?.items.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>文件</th>
                    <th>知识库</th>
                    <th>解析状态</th>
                    <th>大小</th>
                    <th>更新时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {files.data.items.map((file) => (
                    <tr key={file.id}>
                      <td>
                        <div className="knowledge-file-name">
                          <strong>{file.file?.fileName ?? "未命名文件"}</strong>
                          <span>{file.file?.mimeType ?? file.fileId}</span>
                          {file.errorMessage ? (
                            <small>{file.errorMessage}</small>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {baseNames.get(file.knowledgeBaseId) ??
                          file.knowledgeBaseId}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${statusTone(file.parseStatus)}`}
                        >
                          {parseStatusLabels[file.parseStatus] ??
                            file.parseStatus}
                        </span>
                      </td>
                      <td>{formatBytes(file.file?.sizeBytes)}</td>
                      <td>{formatCell(file.updatedAt ?? file.createdAt)}</td>
                      <td>
                        <div className="knowledge-row-actions">
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => setSelectedFile(file)}
                          >
                            详情
                          </button>
                          {canRetry &&
                          ["failed", "cancelled"].includes(
                            file.parseStatus,
                          ) ? (
                            <button
                              type="button"
                              className="ghost-button"
                              disabled={retry.isPending}
                              onClick={() => retry.mutate(file)}
                            >
                              <RotateCcw size={14} />
                              重试
                            </button>
                          ) : null}
                          {canDelete ? (
                            <button
                              type="button"
                              className="ghost-button danger-text"
                              disabled={
                                file.parseStatus === "running" || remove.isPending
                              }
                              onClick={() => {
                                remove.reset();
                                setDeleteTarget(file);
                              }}
                            >
                              <Trash2 size={14} />
                              删除
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">当前筛选条件下没有知识文件。</div>
          )}
          <PaginationBar
            page={files.data?.page ?? page}
            pageSize={files.data?.pageSize ?? PAGE_SIZE}
            itemCount={files.data?.items.length}
            showCount
            disablePrev={page <= 1}
            disableNext={files.data?.hasMore === false || files.isFetching}
            onPageChange={setPage}
          />
        </section>
      ) : tab === "chunks" ? (
        <section className="panel knowledge-assets-panel">
          <div className="panel-heading">
            <div>
              <h2>Chunk 检索</h2>
              <p>按内容搜索切片，核对索引内容和来源文件。</p>
            </div>
            <span className="status-badge badge-neutral">
              {chunks.data?.total ?? 0} 个
            </span>
          </div>
          {chunks.error ? <ErrorBanner error={chunks.error} /> : null}
          {chunks.isLoading ? (
            <div className="empty-state">正在加载 Chunk…</div>
          ) : chunks.data?.items.length ? (
            <div className="knowledge-chunk-list knowledge-chunk-list-page">
              {chunks.data.items.map((chunk) => (
                <ChunkCard chunk={chunk} key={chunk.id} />
              ))}
            </div>
          ) : (
            <div className="empty-state">当前筛选条件下没有 Chunk。</div>
          )}
          <PaginationBar
            page={chunks.data?.page ?? chunkPage}
            pageSize={chunks.data?.pageSize ?? PAGE_SIZE}
            itemCount={chunks.data?.items.length}
            showCount
            disablePrev={chunkPage <= 1}
            disableNext={chunks.data?.hasMore === false || chunks.isFetching}
            onPageChange={setChunkPage}
          />
        </section>
      ) : (
        <section className="panel knowledge-assets-panel">
          <div className="panel-heading">
            <div>
              <h2>媒体资产</h2>
              <p>
                图片、视频和音频通过受保护的对象存储接口读取，支持在线预览与原始文件下载。
              </p>
            </div>
            <span className="status-badge badge-neutral">
              {mediaAssets.data?.total ?? 0} 个
            </span>
          </div>
          {mediaAssets.error ? <ErrorBanner error={mediaAssets.error} /> : null}
          {mediaAssets.isLoading ? (
            <div className="empty-state">正在加载媒体资产…</div>
          ) : mediaAssets.data?.items.length ? (
            <div className="knowledge-media-grid">
              {mediaAssets.data.items.map((asset) => {
                const kind = mediaKind(asset);
                return (
                  <article className="knowledge-media-card" key={asset.id}>
                    <div
                      className={`knowledge-media-icon knowledge-media-${kind}`}
                    >
                      {kind === "image" ? (
                        <Images size={22} />
                      ) : kind === "video" ? (
                        <Film size={22} />
                      ) : (
                        <Music2 size={22} />
                      )}
                    </div>
                    <div className="knowledge-media-card-copy">
                      <strong>{asset.fileName}</strong>
                      <span>{asset.mimeType ?? "未知类型"}</span>
                      <small>
                        {formatBytes(asset.sizeBytes)} ·{" "}
                        {formatCell(asset.createdAt)}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => setSelectedMedia(asset)}
                    >
                      预览
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">当前筛选条件下没有媒体资产。</div>
          )}
          <PaginationBar
            page={mediaAssets.data?.page ?? mediaPage}
            pageSize={mediaAssets.data?.pageSize ?? PAGE_SIZE}
            itemCount={mediaAssets.data?.items.length}
            showCount
            disablePrev={mediaPage <= 1}
            disableNext={
              mediaAssets.data?.hasMore === false || mediaAssets.isFetching
            }
            onPageChange={setMediaPage}
          />
        </section>
      )}

      {canInspect && integrity.error ? (
        <section className="panel">
          <ErrorBanner error={integrity.error} />
        </section>
      ) : null}
      {canInspect && integrity.data ? (
        <IntegrityResults result={integrity.data} />
      ) : null}
      {selectedFile ? (
        <FileDetailDrawer
          file={selectedFile}
          onClose={() => setSelectedFile(undefined)}
        />
      ) : null}
      {selectedMedia ? (
        <MediaPreviewDrawer
          asset={selectedMedia}
          onClose={() => setSelectedMedia(undefined)}
        />
      ) : null}
      {uploadOpen && canUpload ? (
        <KnowledgeUploadDrawer
          bases={bases.data ?? []}
          defaultKnowledgeBaseId={knowledgeBaseId}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            setUploadOpen(false);
            setActionMessage("文件已上传，解析任务已进入队列。");
          }}
        />
      ) : null}
      <DangerConfirmDialog
        open={Boolean(deleteTarget) && canDelete}
        title="删除知识文件"
        description={`将删除“${deleteTarget?.file?.fileName ?? deleteTarget?.id ?? ""}”的 Chunk、知识文件记录，并清理对象存储。此操作会写入审计日志。`}
        confirmLabel="删除文件"
        requireReason
        pending={remove.isPending}
        error={remove.error}
        onCancel={() => {
          if (!remove.isPending) setDeleteTarget(undefined);
        }}
        onConfirm={(reason) => {
          if (!deleteTarget || !reason) return;
          remove.mutate({ file: deleteTarget, reason });
        }}
      />
    </Page>
  );
}
