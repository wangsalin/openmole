import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock3,
  Laptop,
  ShieldAlert,
  ShieldOff,
  UserRound,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import {
  listSessions,
  revokeAllSessions,
  revokeSession,
} from '../../api/modules/auth-admin';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { formatCell } from '../../shared/utils/format';
import {
  AdminSession,
  SessionListFilters,
  SessionStatusFilter,
} from '../../types/auth-admin';

const PAGE_SIZE = 20;

const filterFields: FieldConfig[] = [
  { key: 'userId', label: '用户 ID', placeholder: '完整用户 ID' },
  { key: 'appId', label: 'App ID', placeholder: '当前工作区或指定 App' },
  { key: 'tenantId', label: 'Tenant ID', placeholder: '当前工作区或指定 Tenant' },
];

const statusMeta: Record<
  AdminSession['status'],
  { label: string; className: string }
> = {
  active: { label: '活跃', className: 'badge-success' },
  revoked: { label: '已撤销', className: 'badge-neutral' },
  expired: { label: '已过期', className: 'badge-warning' },
  stale: { label: '陈旧', className: 'badge-danger' },
};

function compactFilters(filters: SessionListFilters): SessionListFilters {
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined && value !== ''),
  ) as SessionListFilters;
}

function SessionDetailDrawer({
  session,
  onClose,
}: {
  session: AdminSession;
  onClose(): void;
}) {
  return (
    <DrawerFrame
      title="会话详情"
      subtitle={session.isCurrent ? '当前登录会话' : session.id}
      role="dialog"
      ariaModal
      ariaLabel="登录会话详情"
      closeAriaLabel="关闭会话详情"
      onEscape={onClose}
      onClose={onClose}
      closeAutoFocus
    >
      <div className="auth-session-detail">
        <section>
          <h3>用户</h3>
          <div className="auth-detail-list">
            <span>显示名</span>
            <strong>{session.user?.displayName || session.user?.email || '—'}</strong>
            <span>邮箱</span>
            <strong>{session.user?.email ?? '—'}</strong>
            <span>用户 ID</span>
            <code>{session.userId}</code>
            <span>用户状态</span>
            <strong>{session.user?.status ?? '—'}</strong>
          </div>
        </section>
        <section>
          <h3>工作区</h3>
          <div className="auth-detail-list">
            <span>App ID</span>
            <code>{session.appId ?? '平台级'}</code>
            <span>Tenant ID</span>
            <code>{session.tenantId ?? '无租户上下文'}</code>
            <span>认证版本</span>
            <strong>v{session.authVersion}</strong>
          </div>
        </section>
        <section>
          <h3>安全上下文</h3>
          <div className="auth-detail-list">
            <span>状态</span>
            <strong>
              <span className={`status-badge ${statusMeta[session.status].className}`}>
                {statusMeta[session.status].label}
              </span>
            </strong>
            <span>IP 地址</span>
            <code>{session.ip || '未记录'}</code>
            <span>User Agent</span>
            <code className="auth-user-agent">{session.userAgent || '未记录'}</code>
            <span>创建时间</span>
            <strong>{formatCell(session.createdAt)}</strong>
            <span>最近活动</span>
            <strong>{formatCell(session.lastSeenAt)}</strong>
            <span>会话过期</span>
            <strong>{formatCell(session.expiresAt)}</strong>
            <span>续期凭据过期</span>
            <strong>{formatCell(session.refreshExpiresAt ?? session.expiresAt)}</strong>
            <span>最近轮换</span>
            <strong>{session.refreshRotatedAt ? formatCell(session.refreshRotatedAt) : '尚未轮换'}</strong>
            {session.revokedAt ? (
              <>
                <span>撤销时间</span>
                <strong>{formatCell(session.revokedAt)}</strong>
                <span>撤销原因</span>
                <strong>{session.revokedReason || '—'}</strong>
              </>
            ) : null}
          </div>
        </section>
      </div>
    </DrawerFrame>
  );
}

export function SessionsPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRevokePermission = permissions.can('auth.session.revoke');
  const [status, setStatus] = useState<SessionStatusFilter>('active');
  const [draftFilters, setDraftFilters] = useState<Record<string, string>>({});
  const [appliedFilters, setAppliedFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<AdminSession>();
  const [target, setTarget] = useState<
    { kind: 'one'; session: AdminSession } | { kind: 'all'; session: AdminSession }
  >();
  const [toast, setToast] = useState<string>();

  const filters: SessionListFilters = compactFilters({
    ...appliedFilters,
    status,
    page,
    pageSize,
  });
  const sessionsQuery = useQuery({
    queryKey: [
      'auth-sessions',
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
      filters,
    ],
    queryFn: () => listSessions(auth.activeContext, filters),
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });

  const revokeOne = useMutation({
    mutationFn: (sessionId: string) => revokeSession(sessionId, auth.activeContext),
    onSuccess: async () => {
      setTarget(undefined);
      setToast('会话已撤销，其现有 Token 将立即失效');
      await invalidate();
    },
  });
  const revokeAll = useMutation({
    mutationFn: (session: AdminSession) =>
      revokeAllSessions(
        {
          userId: session.userId,
          appId: appliedFilters.appId || auth.activeContext?.appId,
          tenantId: appliedFilters.tenantId || auth.activeContext?.tenantId || undefined,
        },
        auth.activeContext,
      ),
    onSuccess: async (result) => {
      setTarget(undefined);
      setToast(`已撤销该用户在当前范围内的 ${result.revokedCount} 个会话`);
      await invalidate();
    },
  });

  const rows = sessionsQuery.data?.items ?? [];
  const counts = sessionsQuery.data?.counts;
  const currentUserBulkDisabled = (session: AdminSession) =>
    session.userId === auth.user?.id;
  const currentWorkspace = [
    auth.activeContext?.appId ? `App ${auth.activeContext.appId}` : '平台',
    auth.activeContext?.tenantId ? `Tenant ${auth.activeContext.tenantId}` : '无租户',
  ].join(' / ');

  return (
    <Page
      title="会话管理"
      description={`查看并撤销登录会话。当前工作区：${currentWorkspace}。超级管理员筛选留空时查看全局，普通角色由服务端锁定当前 App / Tenant 范围。`}
      right={
        <button
          type="button"
          className="ghost-button"
          disabled={sessionsQuery.isFetching}
          onClick={() => void sessionsQuery.refetch()}
        >
          {sessionsQuery.isFetching ? '刷新中' : '刷新'}
        </button>
      }
    >
      <section className="panel auth-sessions-panel">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
        {sessionsQuery.error ? <ErrorBanner error={sessionsQuery.error} /> : null}
        {revokeOne.error ? <ErrorBanner error={revokeOne.error} /> : null}
        {revokeAll.error ? <ErrorBanner error={revokeAll.error} /> : null}

        <div className="auth-session-summary" aria-label="会话概览">
          <div>
            <Laptop size={18} />
            <span>活跃会话</span>
            <strong>{counts?.active ?? '—'}</strong>
          </div>
          <div>
            <ShieldAlert size={18} />
            <span>陈旧会话</span>
            <strong>{counts?.stale ?? '—'}</strong>
          </div>
          <div>
            <ShieldOff size={18} />
            <span>已撤销</span>
            <strong>{counts?.revoked ?? '—'}</strong>
          </div>
          <div>
            <Clock3 size={18} />
            <span>已过期</span>
            <strong>{counts?.expired ?? '—'}</strong>
          </div>
          <div>
            <Users size={18} />
            <span>当前页</span>
            <strong>{rows.length}</strong>
          </div>
        </div>

        <StatusTabs
          tabs={[
            { key: 'active', label: '活跃', count: counts?.active, tone: 'success' },
            { key: 'stale', label: '陈旧', count: counts?.stale, tone: 'danger' },
            { key: 'revoked', label: '已撤销', count: counts?.revoked, tone: 'neutral' },
            { key: 'expired', label: '已过期', count: counts?.expired, tone: 'warning' },
            { key: 'all', label: '全部', tone: 'neutral' },
          ]}
          activeKey={status}
          onChange={(next) => {
            setStatus(next as SessionStatusFilter);
            setPage(1);
          }}
          ariaLabel="会话状态筛选"
          right={<span className="field-help">“陈旧”表示用户认证版本已变化，Token 不再有效</span>}
        />

        <FilterBar
          fields={filterFields}
          values={draftFilters}
          onChange={setDraftFilters}
          onApply={() => {
            setAppliedFilters(compactFilters(draftFilters) as Record<string, string>);
            setPage(1);
          }}
          onReset={() => {
            setDraftFilters({});
            setAppliedFilters({});
            setPage(1);
          }}
        />

        {sessionsQuery.isLoading ? (
          <div className="empty-state">正在加载登录会话…</div>
        ) : sessionsQuery.isError ? null : rows.length ? (
          <div className="table-wrap">
            <table className="auth-session-table">
              <thead>
                <tr>
                  <th>用户</th>
                  <th>工作区</th>
                  <th>状态</th>
                  <th>客户端</th>
                  <th>最近活动 / 过期</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((session) => {
                  const canRevoke =
                    canRevokePermission &&
                    ['active', 'stale'].includes(session.status);
                  const meta = statusMeta[session.status];
                  return (
                    <tr key={session.id} className={session.status === 'stale' ? 'auth-session-stale' : ''}>
                      <td>
                        <button
                          type="button"
                          className="auth-session-user"
                          onClick={() => setSelected(session)}
                        >
                          <UserRound size={15} />
                          <span>
                            <strong>{session.user?.displayName || session.user?.email || session.userId}</strong>
                            <small>{session.user?.email || session.userId}</small>
                          </span>
                        </button>
                        {session.isCurrent ? <span className="status-badge badge-success">当前会话</span> : null}
                      </td>
                      <td>
                        <code title={session.appId ?? '平台级'}>{session.appId ?? '平台级'}</code>
                        <small className="auth-cell-note">
                          {session.tenantId ?? '无租户上下文'}
                        </small>
                      </td>
                      <td>
                        <span className={`status-badge ${meta.className}`}>{meta.label}</span>
                      </td>
                      <td>
                        <span>{session.ip || 'IP 未记录'}</span>
                        <small className="auth-cell-note auth-user-agent" title={session.userAgent ?? ''}>
                          {session.userAgent || 'UA 未记录'}
                        </small>
                      </td>
                      <td>
                        <span>{formatCell(session.lastSeenAt)}</span>
                        <small className="auth-cell-note">到期 {formatCell(session.expiresAt)}</small>
                      </td>
                      <td>
                        <div className="table-actions">
                          <button type="button" onClick={() => setSelected(session)}>
                            详情
                          </button>
                          {canRevoke ? (
                            <button
                              type="button"
                              className="danger-link"
                              disabled={session.isCurrent}
                              title={session.isCurrent ? '不能从此页面撤销当前登录会话' : undefined}
                              onClick={() => {
                                revokeOne.reset();
                                revokeAll.reset();
                                setTarget({ kind: 'one', session });
                              }}
                            >
                              撤销
                            </button>
                          ) : null}
                          {canRevokePermission ? (
                            <button
                              type="button"
                              className="danger-link"
                              disabled={currentUserBulkDisabled(session)}
                              title={
                                currentUserBulkDisabled(session)
                                  ? '请通过安全退出结束当前账号会话'
                                  : undefined
                              }
                              onClick={() => {
                                revokeOne.reset();
                                revokeAll.reset();
                                setTarget({ kind: 'all', session });
                              }}
                            >
                              撤销该用户
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">当前筛选条件下没有登录会话。</div>
        )}

        <PaginationBar
          page={sessionsQuery.data?.page ?? page}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          itemCount={rows.length}
          showCount
          disablePrev={page <= 1}
          disableNext={sessionsQuery.data?.hasMore === false}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
        />
      </section>

      {selected ? (
        <SessionDetailDrawer session={selected} onClose={() => setSelected(undefined)} />
      ) : null}

      <DangerConfirmDialog
        open={Boolean(target)}
        title={target?.kind === 'all' ? '撤销该用户会话' : '撤销登录会话'}
        description={
          target
            ? target.kind === 'all'
              ? `确认撤销用户“${target.session.user?.email || target.session.userId}”在当前工作区内的全部活跃会话？其现有 Token 会立即失效。`
              : `确认撤销“${target.session.user?.email || target.session.userId}”的这条登录会话？该 Token 会立即失效。`
            : ''
        }
        confirmLabel={target?.kind === 'all' ? '撤销全部会话' : '撤销会话'}
        pending={revokeOne.isPending || revokeAll.isPending}
        error={revokeOne.error ?? revokeAll.error}
        onCancel={() => {
          revokeOne.reset();
          revokeAll.reset();
          setTarget(undefined);
        }}
        onConfirm={() => {
          if (!target) return;
          if (target.kind === 'all') revokeAll.mutate(target.session);
          else revokeOne.mutate(target.session.id);
        }}
      />
    </Page>
  );
}
