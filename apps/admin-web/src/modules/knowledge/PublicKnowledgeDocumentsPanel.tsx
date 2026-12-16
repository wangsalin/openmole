import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Archive,
  Eye,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  archivePublicKnowledgeDocument,
  createPublicKnowledgeDocument,
  deletePublicKnowledgeDocument,
  listPublicKnowledgeDocuments,
  publishPublicKnowledgeDocument,
  updatePublicKnowledgeDocument,
} from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { formatCell } from '../../shared/utils/format';
import {
  KnowledgeBaseSummary,
  PublicKnowledgeDocument,
  PublicKnowledgeDocumentInput,
  PublicKnowledgeDocumentUpdateInput,
} from '../../types/rag';
import { PublicKnowledgeDocumentDrawer } from './PublicKnowledgeDocumentDrawer';
import { PublicKnowledgeVersionsDrawer } from './PublicKnowledgeVersionsDrawer';

const DOCUMENT_PAGE_SIZE = 10;

const documentStatusLabels: Record<string, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

function documentStatusTone(status?: string) {
  if (status === 'published') return 'badge-success';
  if (status === 'draft') return 'badge-warning';
  return 'badge-neutral';
}

type DocumentDrawerState =
  | { mode: 'create' }
  | { mode: 'view' | 'edit'; item: PublicKnowledgeDocument };

export function PublicKnowledgeDocumentsPanel({
  base,
  canUpdate,
  canPublish,
  onNotice,
}: {
  base: KnowledgeBaseSummary;
  canUpdate: boolean;
  canPublish: boolean;
  onNotice(message: string): void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [drawer, setDrawer] = useState<DocumentDrawerState>();
  const [versionsTarget, setVersionsTarget] =
    useState<PublicKnowledgeDocument>();
  const [publishTarget, setPublishTarget] =
    useState<PublicKnowledgeDocument>();
  const [archiveTarget, setArchiveTarget] =
    useState<PublicKnowledgeDocument>();
  const [deleteTarget, setDeleteTarget] =
    useState<PublicKnowledgeDocument>();

  const documents = useQuery({
    queryKey: [
      'public-knowledge-documents',
      base.id,
      auth.activeContext,
      { q: appliedSearch, status: statusFilter, page },
    ],
    queryFn: () =>
      listPublicKnowledgeDocuments(base.id, auth.activeContext, {
        q: appliedSearch || undefined,
        status: statusFilter || undefined,
        page,
        pageSize: DOCUMENT_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });

  const items = Array.isArray(documents.data?.items)
    ? documents.data.items
    : [];
  const total = documents.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / DOCUMENT_PAGE_SIZE));

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  async function refreshDocuments() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['public-knowledge-documents', base.id],
      }),
      queryClient.invalidateQueries({
        queryKey: ['public-knowledge-usage', base.id],
      }),
    ]);
  }

  const save = useMutation({
    mutationFn: ({
      item,
      input,
    }: {
      item?: PublicKnowledgeDocument;
      input: PublicKnowledgeDocumentInput | PublicKnowledgeDocumentUpdateInput;
    }) =>
      item
        ? updatePublicKnowledgeDocument(
            item.id,
            input as PublicKnowledgeDocumentUpdateInput,
            auth.activeContext,
          )
        : createPublicKnowledgeDocument(
            base.id,
            input as PublicKnowledgeDocumentInput,
            auth.activeContext,
          ),
    onSuccess: async (saved, variables) => {
      setDrawer(undefined);
      if (!variables.item) {
        onNotice('公共文档已创建为草稿，发布后才会进入公共召回索引');
      } else if (
        variables.item.status === 'published' &&
        saved.status === 'draft'
      ) {
        onNotice('公共文档已更新并转为草稿，请重新发布后生效');
      } else {
        onNotice('公共文档已更新');
      }
      await refreshDocuments();
    },
  });

  const publish = useMutation({
    mutationFn: (item: PublicKnowledgeDocument) =>
      publishPublicKnowledgeDocument(item.id, auth.activeContext),
    onSuccess: async (_saved, item) => {
      setPublishTarget(undefined);
      onNotice(`公共文档“${item.title}”已发布并重建公共召回索引`);
      await refreshDocuments();
    },
  });

  const archive = useMutation({
    mutationFn: (item: PublicKnowledgeDocument) =>
      archivePublicKnowledgeDocument(item.id, auth.activeContext),
    onSuccess: async (_saved, item) => {
      setArchiveTarget(undefined);
      onNotice(`公共文档“${item.title}”已归档并移出公共召回索引`);
      await refreshDocuments();
    },
  });

  const remove = useMutation({
    mutationFn: (item: PublicKnowledgeDocument) =>
      deletePublicKnowledgeDocument(item.id, auth.activeContext),
    onSuccess: async (_result, item) => {
      setDeleteTarget(undefined);
      queryClient.removeQueries({
        queryKey: ['public-knowledge-document-versions', item.id],
      });
      onNotice(`公共文档“${item.title}”已删除`);
      await refreshDocuments();
    },
  });

  function resetFilters() {
    setSearchDraft('');
    setAppliedSearch('');
    setStatusFilter('');
    setPage(1);
  }

  return (
    <div className="public-documents-panel">
      {!canUpdate ? (
        <div className="public-knowledge-inline-note">
          当前上下文仅可查看已发布的公共文档，创建、编辑、发布和版本恢复操作需要相应管理权限。
        </div>
      ) : null}
      {canUpdate && canPublish && base.status !== 'active' ? (
        <div className="public-knowledge-inline-note">
          当前公共知识库未上线，请先在公共知识库列表重新上线后再发布文档。
        </div>
      ) : null}

      <section className="panel knowledge-filter-panel">
        <form
          className="knowledge-filter-row public-doc-filter-form"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedSearch(searchDraft.trim());
            setPage(1);
          }}
        >
          <label>
            搜索文档
            <input
              value={searchDraft}
              placeholder="标题、摘要或正文"
              onChange={(event) => setSearchDraft(event.target.value)}
            />
          </label>
          <label>
            状态
            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="published">已发布</option>
              <option value="archived">已归档</option>
            </select>
          </label>
          <div className="knowledge-page-actions">
            <button type="submit" className="primary-button">
              查询
            </button>
            {appliedSearch || statusFilter ? (
              <button
                type="button"
                className="ghost-button"
                onClick={resetFilters}
              >
                重置
              </button>
            ) : null}
            <button
              type="button"
              className="ghost-button"
              disabled={documents.isFetching}
              onClick={() => void documents.refetch()}
            >
              <RefreshCw size={14} />
              {documents.isFetching ? '刷新中…' : '刷新'}
            </button>
          </div>
        </form>
      </section>

      {documents.error ? (
        <section className="panel">
          <ErrorBanner error={documents.error} />
          <button
            type="button"
            className="ghost-button"
            onClick={() => void documents.refetch()}
          >
            重试
          </button>
        </section>
      ) : null}

      <section className="panel public-doc-panel">
        <div className="panel-heading">
          <div>
            <h2>公共文档</h2>
            <p>发布后的文档会进入当前公共知识库的共享召回索引。</p>
          </div>
          <div className="public-doc-heading-actions">
            <span className="status-badge badge-neutral">{total} 篇</span>
            {canUpdate ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  save.reset();
                  setDrawer({ mode: 'create' });
                }}
              >
                <Plus size={15} />
                新建文档
              </button>
            ) : null}
          </div>
        </div>
        {documents.isLoading ? (
          <div className="empty-state">正在加载公共文档…</div>
        ) : items.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>文档</th>
                  <th>状态</th>
                  <th>版本</th>
                  <th>更新时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((document) => (
                  <tr key={document.id}>
                    <td>
                      <div className="public-doc-title">
                        <strong>{document.title}</strong>
                        <span>
                          {document.slug
                            ? `/${document.slug}`
                            : '未设置 slug'}
                        </span>
                        {document.summary ? (
                          <small>{document.summary}</small>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`status-badge ${documentStatusTone(
                          document.status,
                        )}`}
                      >
                        {documentStatusLabels[document.status] ??
                          document.status}
                      </span>
                    </td>
                    <td>
                      <div className="public-doc-version">
                        <strong>
                          {document.version
                            ? `v${document.version}`
                            : '未发布'}
                        </strong>
                        {document.publishedAt ? (
                          <span>{formatCell(document.publishedAt)}</span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      {formatCell(document.updatedAt ?? document.createdAt)}
                    </td>
                    <td>
                      <div className="public-doc-actions">
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => {
                            save.reset();
                            setDrawer({
                              mode: canUpdate ? 'edit' : 'view',
                              item: document,
                            });
                          }}
                        >
                          {canUpdate ? (
                            <Pencil size={14} />
                          ) : (
                            <Eye size={14} />
                          )}
                          {canUpdate ? '编辑' : '查看'}
                        </button>
                        {canUpdate ? (
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => setVersionsTarget(document)}
                          >
                            <History size={14} />
                            版本
                          </button>
                        ) : null}
                        {canPublish && document.status !== 'published' ? (
                          <button
                            type="button"
                            className="primary-button"
                            disabled={base.status !== 'active'}
                            title={
                              base.status !== 'active'
                                ? '请先上线公共知识库'
                                : undefined
                            }
                            onClick={() => {
                              publish.reset();
                              setPublishTarget(document);
                            }}
                          >
                            <Send size={14} />
                            发布
                          </button>
                        ) : null}
                        {canUpdate && document.status !== 'archived' ? (
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => {
                              archive.reset();
                              setArchiveTarget(document);
                            }}
                          >
                            <Archive size={14} />
                            归档
                          </button>
                        ) : null}
                        {canUpdate ? (
                          <button
                            type="button"
                            className="danger-button"
                            onClick={() => {
                              remove.reset();
                              setDeleteTarget(document);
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
          <div className="empty-state">
            {appliedSearch || statusFilter
              ? '当前筛选条件下没有公共文档。'
              : canUpdate
                ? '还没有公共文档，可新建第一篇共享文档。'
                : '该公共知识库还没有已发布的文档。'}
          </div>
        )}
        <PaginationBar
          page={Math.min(page, pageCount)}
          pageSize={DOCUMENT_PAGE_SIZE}
          itemCount={items.length}
          total={total}
          showCount
          disablePrev={page <= 1}
          disableNext={page >= pageCount}
          onPageChange={setPage}
        />
      </section>

      {drawer ? (
        <PublicKnowledgeDocumentDrawer
          key={drawer.mode === 'create' ? 'create' : drawer.item.id}
          baseName={base.name}
          item={drawer.mode === 'create' ? undefined : drawer.item}
          readOnly={drawer.mode === 'view'}
          saving={save.isPending}
          error={save.error}
          onClose={() => {
            if (save.isPending) return;
            save.reset();
            setDrawer(undefined);
          }}
          onCreate={(input) => save.mutate({ input })}
          onUpdate={(input) =>
            save.mutate({
              item: drawer.mode === 'create' ? undefined : drawer.item,
              input,
            })
          }
        />
      ) : null}

      {versionsTarget ? (
        <PublicKnowledgeVersionsDrawer
          document={versionsTarget}
          canRestore={canUpdate}
          onClose={() => setVersionsTarget(undefined)}
          onRestored={(version) => {
            setVersionsTarget(undefined);
            onNotice(
              `已恢复至版本 v${version}，文档现为草稿，请重新发布后生效`,
            );
            void refreshDocuments();
          }}
        />
      ) : null}

      <DangerConfirmDialog
        open={Boolean(publishTarget)}
        title="发布公共文档"
        description={`确认发布“${publishTarget?.title ?? ''}”？系统将生成版本 v${
          (publishTarget?.version ?? 0) + 1
        } 并重建当前公共知识库的召回索引。`}
        confirmLabel="确认发布"
        tone="primary"
        pending={publish.isPending}
        error={publish.error}
        onCancel={() => {
          if (publish.isPending) return;
          publish.reset();
          setPublishTarget(undefined);
        }}
        onConfirm={() => {
          if (publishTarget) publish.mutate(publishTarget);
        }}
      />
      <DangerConfirmDialog
        open={Boolean(archiveTarget)}
        title="归档公共文档"
        description={`确认归档“${archiveTarget?.title ?? ''}”？归档后文档会立即从公共召回索引移除，历史版本记录仍会保留。`}
        confirmLabel="确认归档"
        tone="danger"
        pending={archive.isPending}
        error={archive.error}
        onCancel={() => {
          if (archive.isPending) return;
          archive.reset();
          setArchiveTarget(undefined);
        }}
        onConfirm={() => {
          if (archiveTarget) archive.mutate(archiveTarget);
        }}
      />
      <DangerConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除公共文档"
        description={`确认删除“${deleteTarget?.title ?? ''}”？删除后文档将从列表和公共召回索引中移除，且无法在界面中恢复。`}
        confirmLabel="确认删除"
        tone="danger"
        pending={remove.isPending}
        error={remove.error}
        onCancel={() => {
          if (remove.isPending) return;
          remove.reset();
          setDeleteTarget(undefined);
        }}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget);
        }}
      />
    </div>
  );
}
