import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, Plus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  addSupportComment,
  createSupportTicket,
  getSupportTicket,
  listResource,
  listSupportTickets,
  transitionSupportTicket,
} from '../../api';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DataTable } from '../../shared/ui/DataTable';
import {
  DangerZone,
  DetailDrawer,
  DetailDrawerTab,
  useDrawerUrlState,
} from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { HeroBanner } from '../../shared/ui/HeroBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues, formatCell } from '../../shared/utils/format';
import './support-ios.css';

const ticketStatusLabels: Record<string, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
};

const priorityLabels: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export function SupportPage({ title }: { title: string }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const drawerUrl = useDrawerUrlState({ defaultTab: 'detail' });
  const canRead = permissions.can('support.ticket.read');
  const canCreate = permissions.can('support.ticket.create');
  const canAssign = permissions.can('support.ticket.assign');
  const canResolve = permissions.can('support.ticket.resolve');
  const canClose = permissions.can('support.ticket.close');
  const canReopen = permissions.can('support.ticket.reopen');
  const canComment = permissions.can('support.comment.create');

  const [statusTab, setStatusTab] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryDraft, setCategoryDraft] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [toast, setToast] = useState<string>();

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    title: '',
    category: '',
    description: '',
    priority: 'medium',
    tenantId: auth.activeContext?.tenantId ?? '',
  });
  const [assigneeId, setAssigneeId] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [isInternalComment, setIsInternalComment] = useState(false);
  const [closeConfirmTicketId, setCloseConfirmTicketId] = useState<string>();

  const filters = useMemo(
    () =>
      compactValues({
        status: statusTab === 'all' ? '' : statusTab,
        priority: priorityFilter,
        category: categoryFilter,
        search: searchTerm.trim(),
        page: String(page),
        pageSize: String(pageSize),
      }),
    [categoryFilter, page, pageSize, priorityFilter, searchTerm, statusTab],
  );

  const ticketsQuery = useQuery({
    queryKey: ['support-tickets', auth.activeContext, filters],
    queryFn: ({ signal }) => listSupportTickets(auth.activeContext, filters, signal),
    enabled: canRead,
  });

  const tenantsQuery = useQuery({
    queryKey: ['support-tenants', auth.activeContext],
    queryFn: () => listResource<Record<string, unknown>>('/admin/v1/tenants', auth.activeContext),
    enabled: canRead && canCreate && createOpen && !auth.activeContext?.tenantId,
    retry: false,
  });

  const selectedId = drawerUrl.selectedId;
  const detailQuery = useQuery({
    queryKey: ['support-ticket-detail', selectedId, auth.activeContext],
    queryFn: () => getSupportTicket(selectedId!, auth.activeContext),
    enabled: canRead && Boolean(selectedId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createSupportTicket(
        {
          title: createForm.title.trim(),
          description: createForm.description.trim(),
          category: createForm.category.trim() || undefined,
          priority: createForm.priority,
          tenantId: createForm.tenantId.trim() || undefined,
        },
        auth.activeContext,
      ),
    onSuccess: async (created) => {
      setCreateOpen(false);
      setCreateForm({
        title: '',
        category: '',
        description: '',
        priority: 'medium',
        tenantId: auth.activeContext?.tenantId ?? '',
      });
      setToast('工单已创建');
      await queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
      if (created?.id) drawerUrl.openDrawer(created.id, 'detail');
    },
  });

  const transitionMutation = useMutation({
    mutationFn: (input: {
      ticketId: string;
      action: 'assign' | 'resolve' | 'close' | 'reopen';
      payload?: Record<string, unknown>;
    }) =>
      transitionSupportTicket(input.ticketId, input.action, input.payload ?? {}, auth.activeContext),
    onSuccess: async (_data, variables) => {
      setCloseConfirmTicketId(undefined);
      setAssigneeId('');
      setResolutionNote('');
      setToast('工单状态已更新');
      await queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
      await queryClient.invalidateQueries({ queryKey: ['support-ticket-detail', variables.ticketId] });
    },
  });

  const commentMutation = useMutation({
    mutationFn: (ticketId: string) =>
      addSupportComment(
        ticketId,
        { body: commentBody.trim(), isInternal: isInternalComment },
        auth.activeContext,
      ),
    onSuccess: async (_data, ticketId) => {
      setCommentBody('');
      setIsInternalComment(false);
      setToast('回复已添加');
      await queryClient.invalidateQueries({ queryKey: ['support-ticket-detail', ticketId] });
      await queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
    },
  });

  const tickets = ticketsQuery.data?.items ?? [];
  const counts = ticketsQuery.data?.counts ?? {};
  const ticket = detailQuery.data ?? tickets.find((item) => item.id === selectedId);

  const openCount = counts.open ?? 0;
  const inProgressCount = counts.in_progress ?? 0;
  const resolvedCount = counts.resolved ?? 0;
  const closedCount = counts.closed ?? 0;
  const totalCount = counts.all ?? ticketsQuery.data?.total ?? tickets.length;

  const tableRows = useMemo(
    () =>
      tickets.map((item) => ({
        ...item,
        priorityLabel: priorityLabels[item.priority] ?? item.priority,
        assigneeDisplay:
          item.assignee?.displayName ?? item.assignee?.email ?? item.assigneeUserId ?? '未指派',
      })) as unknown as Record<string, unknown>[],
    [tickets],
  );

  if (!canRead) {
    return (
      <AccessState
        title={title}
        message="当前角色缺少 support.ticket.read 权限。"
      />
    );
  }

  const drawerTabs: DetailDrawerTab[] = ticket
    ? [
        {
          key: 'detail',
          label: '工单详情与流转',
          content: (
            <div className="drawer-tab-section">
              {transitionMutation.error ? <ErrorBanner error={transitionMutation.error} /> : null}
              <div className="summary-kv-grid">
                <div className="summary-kv-card">
                  <span>工单编号</span>
                  <strong>{ticket.ticketNo ?? ticket.id}</strong>
                </div>
                <div className="summary-kv-card">
                  <span>状态</span>
                  <strong>{ticketStatusLabels[ticket.status] ?? ticket.status}</strong>
                </div>
                <div className="summary-kv-card">
                  <span>优先级</span>
                  <strong>{priorityLabels[ticket.priority] ?? ticket.priority}</strong>
                </div>
                <div className="summary-kv-card">
                  <span>处理人</span>
                  <strong>
                    {ticket.assignee?.displayName ??
                      ticket.assignee?.email ??
                      ticket.assigneeUserId ??
                      '未指派'}
                  </strong>
                </div>
              </div>

              <div className="panel ticket-description-panel">
                <strong>问题描述</strong>
                <p>
                  {ticket.description || '无详细描述'}
                </p>
              </div>

              <div className="detail-list ticket-detail-list">
                <div className="detail-row">
                  <span>提交人</span>
                  <strong>
                    {ticket.creator?.displayName ??
                      ticket.creator?.email ??
                      ticket.creatorUserId ??
                      '—'}
                  </strong>
                </div>
                <div className="detail-row">
                  <span>分类</span>
                  <strong>{ticket.category ?? '—'}</strong>
                </div>
                <div className="detail-row">
                  <span>租户 ID</span>
                  <strong>{ticket.tenantId}</strong>
                </div>
                <div className="detail-row">
                  <span>创建时间</span>
                  <strong>{formatCell(ticket.createdAt)}</strong>
                </div>
                <div className="detail-row">
                  <span>解决时间</span>
                  <strong>{formatCell(ticket.resolvedAt)}</strong>
                </div>
                <div className="detail-row">
                  <span>关闭时间</span>
                  <strong>{formatCell(ticket.closedAt)}</strong>
                </div>
              </div>

              {ticket.status !== 'closed' && (canAssign || canResolve) ? (
                <div className="panel ticket-transition-panel">
                  <strong>指派与流转</strong>
                  {canAssign ? (
                    <form
                      className="inline-form ticket-transition-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        transitionMutation.mutate({
                          ticketId: ticket.id,
                          action: 'assign',
                          payload: assigneeId.trim()
                            ? { assigneeMembershipId: assigneeId.trim() }
                            : {},
                        });
                      }}
                    >
                      <label>
                        指派成员 ID（留空则指派给自己）
                        <input
                          type="text"
                          placeholder="输入成员 ID 或留空"
                          value={assigneeId}
                          onChange={(event) => setAssigneeId(event.target.value)}
                        />
                      </label>
                      <button
                        type="submit"
                        className="secondary-button"
                        disabled={transitionMutation.isPending}
                      >
                        指派处理
                      </button>
                    </form>
                  ) : null}

                  {canResolve &&
                  (ticket.status === 'open' || ticket.status === 'in_progress') ? (
                    <form
                      className="inline-form ticket-transition-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        transitionMutation.mutate({
                          ticketId: ticket.id,
                          action: 'resolve',
                          payload: resolutionNote.trim()
                            ? { resolutionNote: resolutionNote.trim() }
                            : {},
                        });
                      }}
                    >
                      <label>
                        解决说明（选填）
                        <input
                          type="text"
                          placeholder="填写处理方案或说明"
                          value={resolutionNote}
                          onChange={(event) => setResolutionNote(event.target.value)}
                        />
                      </label>
                      <button
                        type="submit"
                        className="primary-button"
                        disabled={transitionMutation.isPending}
                      >
                        标记已解决
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </div>
          ),
        },
        {
          key: 'comments',
          label: `沟通记录 (${ticket.comments?.length ?? ticket.commentCount ?? 0})`,
          content: (
            <div className="drawer-tab-section">
              {commentMutation.error ? <ErrorBanner error={commentMutation.error} /> : null}
              {canComment ? (
                <form
                  className="ticket-comment-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!commentBody.trim()) return;
                    commentMutation.mutate(ticket.id);
                  }}
                >
                  <label className="modal-field">
                    <span>添加回复</span>
                    <textarea
                      rows={3}
                      placeholder="输入工单处理进展或回复内容…"
                      value={commentBody}
                      onChange={(event) => setCommentBody(event.target.value)}
                    />
                  </label>
                  <div className="ticket-comment-composer-actions">
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={isInternalComment}
                        onChange={(event) => setIsInternalComment(event.target.checked)}
                      />
                      <span>仅内部备注</span>
                    </label>
                    <button
                      type="submit"
                      className="primary-button"
                      disabled={commentMutation.isPending || !commentBody.trim()}
                    >
                      <MessageSquarePlus size={15} />
                      {commentMutation.isPending ? '发送中…' : '发送回复'}
                    </button>
                  </div>
                </form>
              ) : (
                <p className="field-help">当前角色仅可查看沟通记录，缺少 support.comment.create 权限。</p>
              )}

              {ticket.comments?.length ? (
                <div className="ticket-timeline">
                  {ticket.comments.map((comment) => (
                    <article
                      key={comment.id}
                      className={`ticket-comment${comment.isInternal ? ' is-internal' : ''}`}
                    >
                      <div className="ticket-comment-head">
                        <strong>
                          {comment.author?.displayName ??
                            comment.author?.email ??
                            comment.authorUserId ??
                            '成员'}
                          {comment.isInternal ? '（内部备注）' : ''}
                        </strong>
                        <span>{formatCell(comment.createdAt)}</span>
                      </div>
                      <p>{comment.body}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">暂无回复记录</div>
              )}
            </div>
          ),
        },
      ]
    : [];

  return (
    <div className="support-page support-ios">
      <HeroBanner
        eyebrow="业务模块 · Support"
        title={title}
        description="按租户隔离的通用工单支持中心，支持优先级筛选、指派流转、评论时间线与审计追踪。"
        statusLabel={
          openCount + inProgressCount > 0 ? `${openCount + inProgressCount} 个待处理工单` : '队列已清空'
        }
        statusTone={openCount > 0 ? 'attention' : 'normal'}
        actions={
          <>
            <button type="button" className="ghost-button" onClick={() => void ticketsQuery.refetch()}>
              <RefreshCw size={15} />
              刷新
            </button>
            {canCreate ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  createMutation.reset();
                  setCreateForm((prev) => ({
                    ...prev,
                    tenantId: auth.activeContext?.tenantId ?? prev.tenantId,
                  }));
                  setCreateOpen(true);
                }}
              >
                <Plus size={15} />
                新建工单
              </button>
            ) : null}
          </>
        }
        kpis={[
          {
            key: 'all',
            label: '全部工单',
            value: totalCount,
            active: statusTab === 'all',
            onClick: () => {
              setStatusTab('all');
              setPage(1);
            },
          },
          {
            key: 'open',
            label: '待处理',
            value: openCount,
            tone: openCount > 0 ? 'warning' : 'neutral',
            active: statusTab === 'open',
            onClick: () => {
              setStatusTab('open');
              setPage(1);
            },
          },
          {
            key: 'in_progress',
            label: '处理中',
            value: inProgressCount,
            active: statusTab === 'in_progress',
            onClick: () => {
              setStatusTab('in_progress');
              setPage(1);
            },
          },
          {
            key: 'resolved',
            label: '已解决',
            value: resolvedCount,
            tone: 'success',
            active: statusTab === 'resolved',
            onClick: () => {
              setStatusTab('resolved');
              setPage(1);
            },
          },
        ]}
      />

      <section className="panel">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}

        <StatusTabs
          ariaLabel="工单状态筛选"
          activeKey={statusTab}
          onChange={(next) => {
            setStatusTab(next);
            setPage(1);
          }}
          tabs={[
            { key: 'all', label: '全部', count: counts.all },
            { key: 'open', label: '待处理', count: openCount, tone: 'warning' },
            { key: 'in_progress', label: '处理中', count: inProgressCount },
            { key: 'resolved', label: '已解决', count: resolvedCount, tone: 'success' },
            { key: 'closed', label: '已关闭', count: closedCount, tone: 'neutral' },
          ]}
        />

        <form
          className="filter-bar"
          onSubmit={(event) => {
            event.preventDefault();
            setSearchTerm(searchDraft);
            setCategoryFilter(categoryDraft.trim());
            setPage(1);
          }}
        >
          <label>
            <span>搜索工单</span>
            <input
              type="text"
              placeholder="工单号 / 标题 / 描述关键字"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
            />
          </label>
          <label>
            <span>优先级</span>
            <select
              value={priorityFilter}
              onChange={(event) => {
                setPriorityFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部</option>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
              <option value="urgent">紧急</option>
            </select>
          </label>
          <label>
            <span>分类</span>
            <input
              type="text"
              placeholder="如 billing / access"
              value={categoryDraft}
              onChange={(event) => setCategoryDraft(event.target.value)}
            />
          </label>
          <div className="filter-actions">
            <button type="submit" className="primary-button">
              筛选
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setSearchDraft('');
                setSearchTerm('');
                setCategoryDraft('');
                setCategoryFilter('');
                setPriorityFilter('');
                setStatusTab('all');
                setPage(1);
              }}
            >
              重置
            </button>
          </div>
        </form>

        {ticketsQuery.error ? <ErrorBanner error={ticketsQuery.error} /> : null}

        <DataTable
          rows={tableRows}
          loading={ticketsQuery.isLoading}
          preferredColumns={[
            'ticketNo',
            'title',
            'category',
            'priorityLabel',
            'status',
            'assigneeDisplay',
            'commentCount',
            'createdAt',
          ]}
          statusLabels={ticketStatusLabels}
          onView={(row) => drawerUrl.openDrawer(String(row.id), 'detail')}
        />

        <PaginationBar
          page={page}
          itemCount={tickets.length}
          showCount={ticketsQuery.isSuccess}
          pageSize={pageSize}
          pageSizeOptions={[20, 50, 100]}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          disablePrev={page === 1 || ticketsQuery.isFetching}
          disableNext={
            ticketsQuery.isFetching ||
            (ticketsQuery.data?.hasMore !== undefined
              ? !ticketsQuery.data.hasMore
              : tickets.length < pageSize)
          }
        />
      </section>

      {createOpen && canCreate ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="新建工单"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !createMutation.isPending) setCreateOpen(false);
          }}
        >
          <form
            className="modal-card"
            onSubmit={(event) => {
              event.preventDefault();
              createMutation.mutate();
            }}
          >
            <div className="modal-header">
              <h3>新建工单</h3>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭弹窗"
                onClick={() => setCreateOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              {createMutation.error ? <ErrorBanner error={createMutation.error} /> : null}
              <label className="modal-field">
                <span>工单标题 *</span>
                <input
                  required
                  type="text"
                  placeholder="简要概括问题"
                  value={createForm.title}
                  onChange={(event) => setCreateForm({ ...createForm, title: event.target.value })}
                  autoFocus
                />
              </label>
              {!auth.activeContext?.tenantId ? (
                <label className="modal-field">
                  <span>所属租户 *</span>
                  {tenantsQuery.data?.length ? (
                    <select
                      required
                      value={createForm.tenantId}
                      onChange={(event) =>
                        setCreateForm({ ...createForm, tenantId: event.target.value })
                      }
                    >
                      <option value="">请选择租户</option>
                      {tenantsQuery.data.map((tenant) => (
                        <option key={String(tenant.id)} value={String(tenant.id)}>
                          {String(tenant.name ?? tenant.id)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      type="text"
                      placeholder="输入租户 ID"
                      value={createForm.tenantId}
                      onChange={(event) =>
                        setCreateForm({ ...createForm, tenantId: event.target.value })
                      }
                    />
                  )}
                </label>
              ) : null}
              <div className="support-ticket-form-grid">
                <label className="modal-field">
                  <span>优先级</span>
                  <select
                    value={createForm.priority}
                    onChange={(event) =>
                      setCreateForm({ ...createForm, priority: event.target.value })
                    }
                  >
                    <option value="low">低</option>
                    <option value="medium">中</option>
                    <option value="high">高</option>
                    <option value="urgent">紧急</option>
                  </select>
                </label>
                <label className="modal-field">
                  <span>分类（选填）</span>
                  <input
                    type="text"
                    placeholder="如 billing / access"
                    value={createForm.category}
                    onChange={(event) =>
                      setCreateForm({ ...createForm, category: event.target.value })
                    }
                  />
                </label>
              </div>
              <label className="modal-field">
                <span>问题描述 *</span>
                <textarea
                  required
                  rows={4}
                  placeholder="描述复现步骤、期望结果或错误上下文…"
                  value={createForm.description}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, description: event.target.value })
                  }
                />
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="ghost-button"
                disabled={createMutation.isPending}
                onClick={() => setCreateOpen(false)}
              >
                取消
              </button>
              <button type="submit" className="primary-button" disabled={createMutation.isPending}>
                {createMutation.isPending ? '创建中…' : '提交工单'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {selectedId ? (
        <DetailDrawer
          title={ticket ? ticket.title : '工单详情'}
          subtitle={ticket?.ticketNo ? `${ticket.ticketNo} · ID: ${selectedId}` : `ID: ${selectedId}`}
          wide
          syncUrl
          entityId={selectedId}
          tabs={drawerTabs}
          activeTab={drawerUrl.activeTab}
          onTabChange={drawerUrl.setTab}
          onClose={drawerUrl.closeDrawer}
          dangerZone={
            ticket && (ticket.status !== 'closed' ? canClose : canReopen) ? (
              <DangerZone
                title="工单状态控制"
                description="关闭后的工单需通过“重新打开”操作恢复为处理队列。"
              >
                {ticket.status !== 'closed' ? (
                  <button
                    type="button"
                    className="danger-button"
                    disabled={transitionMutation.isPending}
                    onClick={() => setCloseConfirmTicketId(ticket.id)}
                  >
                    关闭工单
                  </button>
                ) : canReopen ? (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={transitionMutation.isPending}
                    onClick={() =>
                      transitionMutation.mutate({ ticketId: ticket.id, action: 'reopen' })
                    }
                  >
                    重新打开工单
                  </button>
                ) : null}
              </DangerZone>
            ) : undefined
          }
        />
      ) : null}

      <DangerConfirmDialog
        open={canClose && Boolean(closeConfirmTicketId)}
        title="确认关闭工单"
        description="关闭后该工单将归档到已关闭列表，如有需要可重新打开。"
        confirmLabel="确认关闭"
        pending={transitionMutation.isPending}
        error={transitionMutation.error}
        onCancel={() => setCloseConfirmTicketId(undefined)}
        onConfirm={(reason) => {
          if (!closeConfirmTicketId) return;
          transitionMutation.mutate({
            ticketId: closeConfirmTicketId,
            action: 'close',
            payload: reason ? { reason } : {},
          });
        }}
      />
    </div>
  );
}
