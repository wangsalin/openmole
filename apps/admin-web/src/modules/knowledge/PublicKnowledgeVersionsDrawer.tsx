import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { listPublicKnowledgeDocumentVersions, restorePublicKnowledgeDocumentVersion } from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { formatCell } from '../../shared/utils/format';
import {
  PublicKnowledgeDocument,
  PublicKnowledgeDocumentVersion,
} from '../../types/rag';

export function PublicKnowledgeVersionsDrawer({
  document,
  canRestore,
  onClose,
  onRestored,
}: {
  document: PublicKnowledgeDocument;
  canRestore: boolean;
  onClose(): void;
  onRestored(version: number): void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [restoreTarget, setRestoreTarget] =
    useState<PublicKnowledgeDocumentVersion>();

  const versions = useQuery({
    queryKey: [
      'public-knowledge-document-versions',
      document.id,
      auth.activeContext,
    ],
    queryFn: () =>
      listPublicKnowledgeDocumentVersions(document.id, auth.activeContext),
  });

  const restore = useMutation({
    mutationFn: (version: number) =>
      restorePublicKnowledgeDocumentVersion(
        document.id,
        version,
        auth.activeContext,
      ),
    onSuccess: async (_result, version) => {
      setRestoreTarget(undefined);
      await queryClient.invalidateQueries({
        queryKey: ['public-knowledge-document-versions', document.id],
      });
      onRestored(version);
    },
  });

  const items = Array.isArray(versions.data) ? versions.data : [];

  return (
    <>
      <DrawerFrame
        title="版本历史"
        subtitle={document.title}
        panelClassName="drawer-panel wide-drawer public-document-drawer"
        role="dialog"
        ariaModal
        ariaLabel="公共文档版本历史"
        closeAriaLabel="关闭版本历史"
        closeAutoFocus
        onEscape={restore.isPending ? undefined : onClose}
        onClose={onClose}
      >
        <div className="knowledge-detail-body public-version-body">
          <div className="public-document-note">
            每次发布都会保存版本快照。恢复历史版本会把文档内容替换为该快照并转为草稿，需要重新发布后才会进入召回索引。
          </div>
          {versions.error ? (
            <section className="public-version-error">
              <ErrorBanner error={versions.error} />
              <button
                type="button"
                className="ghost-button"
                onClick={() => void versions.refetch()}
              >
                重新加载版本
              </button>
            </section>
          ) : null}
          {versions.isLoading ? (
            <div className="empty-state">正在加载版本历史…</div>
          ) : null}
          {!versions.isLoading && !versions.error && items.length === 0 ? (
            <div className="empty-state">
              该文档尚未发布过，暂无版本快照。发布后会自动生成 v1。
            </div>
          ) : null}
          {items.length ? (
            <div className="public-version-list">
              {items.map((version, index) => {
                const currentPublished =
                  document.status === 'published' &&
                  version.version === document.version;
                return (
                  <article
                    className="public-version-card"
                    key={version.id ?? version.version}
                  >
                    <div className="public-version-head">
                      <div className="public-version-title">
                        <strong>v{version.version}</strong>
                        {currentPublished ? (
                          <span className="status-badge badge-success">
                            当前线上版本
                          </span>
                        ) : index === 0 ? (
                          <span className="status-badge badge-neutral">
                            最新快照
                          </span>
                        ) : null}
                      </div>
                      <span>{formatCell(version.createdAt)}</span>
                    </div>
                    <h4>{version.title}</h4>
                    {version.summary ? <p>{version.summary}</p> : null}
                    <pre className="public-version-content">
                      {version.content}
                    </pre>
                    <div className="public-version-footer">
                      <span>
                        {version.createdBy
                          ? `操作人：${version.createdBy}`
                          : '未记录操作人'}
                      </span>
                      {canRestore ? (
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => {
                            restore.reset();
                            setRestoreTarget(version);
                          }}
                        >
                          <RotateCcw size={14} />
                          恢复此版本
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}
          <div className="drawer-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={restore.isPending}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </div>
      </DrawerFrame>
      <DangerConfirmDialog
        open={Boolean(restoreTarget)}
        title="恢复历史版本"
        description={`确认将“${document.title}”恢复到 v${restoreTarget?.version ?? ''}？当前内容将被该快照覆盖，文档会转为草稿，重新发布后才会生效。`}
        confirmLabel="确认恢复"
        tone="primary"
        pending={restore.isPending}
        error={restore.error}
        onCancel={() => {
          if (restore.isPending) return;
          restore.reset();
          setRestoreTarget(undefined);
        }}
        onConfirm={() => {
          if (restoreTarget) restore.mutate(restoreTarget.version);
        }}
      />
    </>
  );
}
