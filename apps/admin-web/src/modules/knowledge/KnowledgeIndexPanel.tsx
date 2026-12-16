import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  listKnowledgeIndexVersions,
  rebuildKnowledgeIndex,
} from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { formatCell } from '../../shared/utils/format';
import {
  KnowledgeIndexStatus,
  KnowledgeIndexVersion,
} from '../../types/rag';
import './rag-index.css';
import './knowledge-ios.css';

const statusLabels: Record<KnowledgeIndexStatus, string> = {
  pending: '待执行',
  running: '重建中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

function statusTone(status: KnowledgeIndexStatus) {
  if (status === 'succeeded') return 'badge-success';
  if (status === 'failed') return 'badge-danger';
  if (status === 'pending' || status === 'running') return 'badge-warning';
  return 'badge-neutral';
}

function VersionCard({ item }: { item: KnowledgeIndexVersion }) {
  return (
    <article className="knowledge-index-card">
      <div className="knowledge-index-card-head">
        <div>
          <strong>v{item.version}</strong>
          <span>知识库索引重建</span>
        </div>
        <span className={`status-badge ${statusTone(item.status)}`}>
          {statusLabels[item.status] ?? item.status}
        </span>
      </div>
      <div className="knowledge-index-meta">
        <span>
          <b>Chunk</b>
          {item.chunkCount}
        </span>
        <span>
          <b>创建</b>
          {formatCell(item.createdAt)}
        </span>
        <span>
          <b>开始</b>
          {formatCell(item.startedAt)}
        </span>
        <span>
          <b>完成</b>
          {formatCell(item.completedAt)}
        </span>
      </div>
      {item.taskId ? (
        <small className="knowledge-index-task">任务 {item.taskId}</small>
      ) : null}
      {item.errorMessage ? (
        <div className="knowledge-index-error">
          <strong>重建失败信息</strong>
          <pre>{item.errorMessage}</pre>
        </div>
      ) : null}
    </article>
  );
}

export function KnowledgeIndexPanel({
  knowledgeBaseId,
}: {
  knowledgeBaseId: string;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRebuild = permissions.can('knowledge.index.rebuild');
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState<string>();
  const versions = useQuery({
    queryKey: [
      'knowledge-index-versions',
      auth.activeContext,
      knowledgeBaseId,
      status,
    ],
    queryFn: () =>
      listKnowledgeIndexVersions(knowledgeBaseId, auth.activeContext, {
        status: status || undefined,
        page: 1,
        pageSize: 10,
      }),
    enabled: Boolean(knowledgeBaseId),
  });
  const rebuild = useMutation({
    mutationFn: () =>
      rebuildKnowledgeIndex(knowledgeBaseId, auth.activeContext),
    onSuccess: async (result) => {
      setMessage(
        `已提交索引重建任务，版本 v${result.indexVersion.version} 进入队列。`,
      );
      await queryClient.invalidateQueries({
        queryKey: [
          'knowledge-index-versions',
          auth.activeContext,
          knowledgeBaseId,
        ],
      });
    },
  });

  const latest = versions.data?.latest ?? null;
  const lastSucceeded = versions.data?.lastSucceeded ?? null;
  const rebuildInProgress =
    latest?.status === 'pending' || latest?.status === 'running';

  return (
    <section className="panel knowledge-index-panel">
      <div className="panel-heading knowledge-index-heading">
        <div>
          <h2>
            <History size={18} />
            索引重建版本
          </h2>
          <p>
            每次重建都会生成递增版本记录，保留状态、Chunk
            数量和脱敏失败信息，便于运营追踪。
          </p>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={!canRebuild || rebuild.isPending || rebuildInProgress}
          title={
            !canRebuild
              ? '缺少 knowledge.index.rebuild 权限'
              : rebuildInProgress
                ? '已有重建任务待执行或运行中'
                : undefined
          }
          onClick={() => {
            rebuild.reset();
            rebuild.mutate();
          }}
        >
          <RefreshCw size={16} />
          {rebuild.isPending
            ? '提交中…'
            : rebuildInProgress
              ? '重建进行中'
              : '重建索引'}
        </button>
      </div>
      {!canRebuild ? (
        <p className="permission-note">
          当前角色缺少 knowledge.index.rebuild
          权限，只能查看历史版本。
        </p>
      ) : null}
      {rebuild.error ? <ErrorBanner error={rebuild.error} /> : null}
      {message ? (
        <SuccessBanner message={message} onClose={() => setMessage(undefined)} />
      ) : null}
      <div className="knowledge-index-summary">
        <div className="knowledge-index-summary-card">
          <span>最新版本</span>
          <strong>{latest ? `v${latest.version}` : '—'}</strong>
          <small>
            {latest ? (
              <span className={`status-badge ${statusTone(latest.status)}`}>
                {statusLabels[latest.status] ?? latest.status}
              </span>
            ) : (
              '暂无重建记录'
            )}
          </small>
        </div>
        <div className="knowledge-index-summary-card">
          <span>最近成功版本</span>
          <strong>
            {lastSucceeded ? `v${lastSucceeded.version}` : '—'}
          </strong>
          <small>
            {lastSucceeded
              ? `${lastSucceeded.chunkCount} 个 Chunk · ${formatCell(
                  lastSucceeded.completedAt,
                )}`
              : '尚无成功重建记录'}
          </small>
        </div>
      </div>
      <div className="knowledge-index-filter">
        <label>
          重建状态
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">全部状态</option>
            {(
              Object.keys(statusLabels) as KnowledgeIndexStatus[]
            ).map((value) => (
              <option value={value} key={value}>
                {statusLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <span>最多显示最近 10 条版本记录</span>
      </div>
      {versions.error ? <ErrorBanner error={versions.error} /> : null}
      {versions.isLoading ? (
        <div className="empty-state">正在读取索引重建历史…</div>
      ) : versions.data?.items.length ? (
        <div className="knowledge-index-list">
          {versions.data.items.map((item) => (
            <VersionCard item={item} key={item.id} />
          ))}
        </div>
      ) : (
        <div className="empty-state">
          当前筛选条件下没有索引重建记录。首次重建后会生成 v1。
        </div>
      )}
    </section>
  );
}
