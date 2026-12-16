import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Eye,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  archiveNotificationTemplate,
  createNotificationTemplate,
  listNotificationTemplates,
  previewNotificationTemplate,
  updateNotificationTemplate,
} from '../../api/modules/notifications';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { HeroBanner } from '../../shared/ui/HeroBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { compactValues, formatCell } from '../../shared/utils/format';
import {
  NotificationScope,
  NotificationTemplate,
  NotificationTemplateInput,
  NotificationTemplateStatus,
  RenderedNotificationTemplate,
} from '../../types/notification';

const statusLabels: Record<NotificationTemplateStatus, string> = {
  active: '启用',
  inactive: '停用',
  archived: '已归档',
};

const scopeLabels: Record<NotificationScope, string> = {
  platform: '平台全局',
  app: '当前应用',
  tenant: '当前租户',
};

const emptyForm: NotificationTemplateInput = {
  templateKey: '',
  name: '',
  description: '',
  channel: 'email',
  subject: '[{{level}}] {{title}}',
  body: '{{title}}\n\n{{content}}\n\n本邮件由 {{appName}} 发送。',
  scope: 'tenant',
  status: 'active',
};

function statusTone(status: NotificationTemplateStatus) {
  if (status === 'active') return 'badge-success';
  if (status === 'inactive') return 'badge-warning';
  return 'badge-neutral';
}

export function NotificationTemplatesPanel({
  isPlatformSuperAdmin,
}: {
  isPlatformSuperAdmin: boolean;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canManage = permissions.can('notification.manage');
  const [status, setStatus] = useState('all');
  const [scope, setScope] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<NotificationTemplate>();
  const [form, setForm] = useState<NotificationTemplateInput>(emptyForm);
  const [archiveTarget, setArchiveTarget] = useState<NotificationTemplate>();
  const [preview, setPreview] = useState<{
    template: NotificationTemplate;
    rendered: RenderedNotificationTemplate;
  }>();
  const [toast, setToast] = useState<string>();

  const filters = useMemo(
    () =>
      compactValues({
        status: status === 'all' ? '' : status,
        scope,
        search,
        page: String(page),
        pageSize: String(pageSize),
      }),
    [page, pageSize, scope, search, status],
  );

  const query = useQuery({
    queryKey: ['notifications', 'templates', auth.activeContext, filters],
    queryFn: ({ signal }) =>
      listNotificationTemplates(auth.activeContext, filters, signal),
    enabled: canManage,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      editing
        ? updateNotificationTemplate(editing.id, form, auth.activeContext)
        : createNotificationTemplate(form, auth.activeContext),
    onSuccess: async () => {
      setToast(editing ? '邮件模板已更新' : '邮件模板已创建');
      setFormOpen(false);
      setEditing(undefined);
      setForm(emptyForm);
      await queryClient.invalidateQueries({
        queryKey: ['notifications', 'templates'],
      });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (template: NotificationTemplate) =>
      archiveNotificationTemplate(template.id, auth.activeContext),
    onSuccess: async () => {
      setArchiveTarget(undefined);
      setToast('邮件模板已归档');
      await queryClient.invalidateQueries({
        queryKey: ['notifications', 'templates'],
      });
    },
  });

  const previewMutation = useMutation({
    mutationFn: (template: NotificationTemplate) =>
      previewNotificationTemplate(template.id, {}, auth.activeContext),
    onSuccess: (rendered, template) => {
      setPreview({ template, rendered });
    },
  });

  useEffect(() => {
    if (!formOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || saveMutation.isPending) return;
      setFormOpen(false);
      setEditing(undefined);
      setForm(emptyForm);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [formOpen, saveMutation.isPending]);

  function openCreate() {
    if (!canManage) return;
    setEditing(undefined);
    setForm({
      ...emptyForm,
      scope: auth.activeContext?.tenantId ? 'tenant' : 'app',
    });
    setFormOpen(true);
  }

  function openEdit(template: NotificationTemplate) {
    if (!canManage) return;
    setEditing(template);
    setForm({
      templateKey: template.templateKey,
      name: template.name,
      description: template.description ?? '',
      channel: 'email',
      subject: template.subject,
      body: template.body,
      scope: template.scope,
      status: template.status,
    });
    setFormOpen(true);
  }

  const counts = query.data?.counts;

  if (!canManage) {
    return (
      <AccessState
        title="无权管理通知模板"
        message="当前角色缺少 notification.manage 权限。"
      />
    );
  }

  return (
    <>
      <HeroBanner
        eyebrow="邮件模板"
        title="通知模板"
        description="为公告发布准备可复用的邮件标题与正文。模板只渲染公告、用户、应用和租户字段，变量值会进行 HTML 转义。"
        statusLabel={counts?.active ? `${counts.active} 个启用模板` : '暂无启用模板'}
        statusTone={counts?.active ? 'normal' : 'attention'}
        actions={
          <>
            {canManage ? (
              <button type="button" className="primary-button" onClick={openCreate}>
                <Plus size={16} />
                新建模板
              </button>
            ) : null}
            <button
              type="button"
              className="ghost-button hero-ghost-button"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw
                size={16}
                className={query.isFetching ? 'spin-icon' : undefined}
              />
              刷新
            </button>
          </>
        }
        kpis={[
          { key: 'all', label: '全部模板', value: counts?.all ?? 0 },
          {
            key: 'active',
            label: '启用',
            value: counts?.active ?? 0,
            tone: 'success',
          },
          {
            key: 'inactive',
            label: '停用',
            value: counts?.inactive ?? 0,
            tone: 'warning',
          },
          { key: 'archived', label: '已归档', value: counts?.archived ?? 0 },
        ]}
      />

      {toast ? (
        <SuccessBanner message={toast} onClose={() => setToast(undefined)} />
      ) : null}
      {saveMutation.error ? <ErrorBanner error={saveMutation.error} /> : null}
      {archiveMutation.error ? <ErrorBanner error={archiveMutation.error} /> : null}
      {previewMutation.error ? <ErrorBanner error={previewMutation.error} /> : null}

      <section className="panel">
        <StatusTabs
          tabs={[
            { key: 'all', label: '全部', count: counts?.all },
            { key: 'active', label: '启用', count: counts?.active, tone: 'success' },
            {
              key: 'inactive',
              label: '停用',
              count: counts?.inactive,
              tone: 'warning',
            },
            { key: 'archived', label: '已归档', count: counts?.archived },
          ]}
          activeKey={status}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
        />
        <div className="filter-bar notification-filter-bar">
          <label>
            可见范围
            <select
              value={scope}
              onChange={(event) => {
                setScope(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部范围</option>
              <option value="platform">平台全局</option>
              <option value="app">当前应用</option>
              <option value="tenant">当前租户</option>
            </select>
          </label>
          <label className="notification-search-field">
            搜索
            <input
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  setSearch(searchDraft.trim());
                  setPage(1);
                }
              }}
              placeholder="模板名称、标识或标题"
            />
          </label>
          <div className="filter-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                setSearch(searchDraft.trim());
                setPage(1);
              }}
            >
              查询
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setSearchDraft('');
                setSearch('');
                setScope('');
                setStatus('all');
                setPage(1);
              }}
            >
              重置
            </button>
          </div>
        </div>

        {query.isError ? <ErrorBanner error={query.error} /> : null}
        <div className="announcement-table-wrap">
          <table className="announcement-table">
            <thead>
              <tr>
                <th>模板</th>
                <th>范围</th>
                <th>状态</th>
                <th>邮件标题</th>
                <th>更新时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">正在加载模板…</div>
                  </td>
                </tr>
              ) : null}
              {!query.isPending && !query.data?.items.length ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">
                      <Mail size={28} />
                      暂无邮件模板，可新建一个公告模板后用于发布。
                    </div>
                  </td>
                </tr>
              ) : null}
              {query.data?.items.map((template) => (
                <tr key={template.id}>
                  <td>
                    <button
                      type="button"
                      className="announcement-title-button"
                      onClick={() => previewMutation.mutate(template)}
                    >
                      <Mail size={14} />
                      <span>{template.name}</span>
                    </button>
                    <span className="announcement-excerpt">
                      {template.templateKey}
                      {template.description ? ` · ${template.description}` : ''}
                    </span>
                  </td>
                  <td>{scopeLabels[template.scope]}</td>
                  <td>
                    <span className={`status-badge ${statusTone(template.status)}`}>
                      {statusLabels[template.status]}
                    </span>
                  </td>
                  <td className="announcement-excerpt">{template.subject}</td>
                  <td>{formatCell(template.updatedAt)}</td>
                  <td>
                    <div className="table-actions">
                      <button
                        type="button"
                        disabled={!canManage}
                        onClick={() => previewMutation.mutate(template)}
                      >
                        <Eye size={13} /> 预览
                      </button>
                      {canManage && template.canManage !== false ? (
                        <button type="button" onClick={() => openEdit(template)}>
                          <Pencil size={13} /> 编辑
                        </button>
                      ) : null}
                      {canManage &&
                      template.canManage !== false &&
                      template.status !== 'archived' ? (
                        <button
                          type="button"
                          className="danger-link"
                          onClick={() => setArchiveTarget(template)}
                        >
                          <Archive size={13} /> 归档
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          itemCount={query.data?.items.length}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          disablePrev={page <= 1}
          disableNext={!query.data?.hasMore}
          showCount
        />
      </section>

      {formOpen && canManage ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? '编辑邮件模板' : '新建邮件模板'}
        >
          <div className="modal-card announcement-form-modal">
            <div className="modal-header">
              <div>
                <h3>{editing ? '编辑邮件模板' : '新建邮件模板'}</h3>
                <p>正文使用纯文本，换行会自动转换为安全 HTML。</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭"
                onClick={() => setFormOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body announcement-form-grid">
              <label className="modal-field">
                <span>模板名称 *</span>
                <input
                  value={form.name}
                  maxLength={120}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  autoFocus
                />
              </label>
              <label className="modal-field">
                <span>模板标识 *</span>
                <input
                  value={form.templateKey}
                  maxLength={64}
                  placeholder="announcement.default"
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      templateKey: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="modal-field">
                <span>可见范围</span>
                <select
                  value={form.scope}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      scope: event.target.value as NotificationScope,
                    }))
                  }
                >
                  {auth.activeContext?.tenantId ? (
                    <option value="tenant">当前租户</option>
                  ) : null}
                  <option value="app">当前应用</option>
                  {isPlatformSuperAdmin ? (
                    <option value="platform">平台全局</option>
                  ) : null}
                </select>
              </label>
              <label className="modal-field">
                <span>状态</span>
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      status: event.target.value as NotificationTemplateStatus,
                    }))
                  }
                >
                  <option value="active">启用</option>
                  <option value="inactive">停用</option>
                </select>
              </label>
              <label className="modal-field announcement-title-field">
                <span>说明</span>
                <input
                  value={form.description ?? ''}
                  maxLength={500}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="modal-field announcement-content-field">
                <span>邮件标题 *</span>
                <input
                  value={form.subject}
                  maxLength={300}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      subject: event.target.value,
                    }))
                  }
                />
                <small>
                  可用变量：{'{{title}}'}、{'{{content}}'}、{'{{level}}'}、
                  {'{{userName}}'}、{'{{userEmail}}'}、{'{{appName}}'}、
                  {'{{tenantName}}'}
                </small>
              </label>
              <label className="modal-field announcement-content-field">
                <span>邮件正文 *</span>
                <textarea
                  rows={10}
                  value={form.body}
                  maxLength={50000}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      body: event.target.value,
                    }))
                  }
                />
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="ghost-button"
                disabled={saveMutation.isPending}
                onClick={() => setFormOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={
                  !form.name.trim() ||
                  !form.templateKey.trim() ||
                  !form.subject.trim() ||
                  !form.body.trim() ||
                  saveMutation.isPending
                }
                onClick={() => saveMutation.mutate()}
              >
                {saveMutation.isPending ? '保存中…' : '保存模板'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {preview ? (
        <DetailDrawer
          entityId={preview.template.id}
          title={preview.template.name}
          subtitle="安全渲染预览"
          onClose={() => setPreview(undefined)}
        >
          <article className="notification-detail">
            <div className="detail-list">
              <div className="detail-row">
                <span>邮件标题</span>
                <strong>{preview.rendered.subject}</strong>
              </div>
            </div>
            <pre className="notification-template-preview">
              {preview.rendered.text}
            </pre>
          </article>
        </DetailDrawer>
      ) : null}

      <DangerConfirmDialog
        open={Boolean(archiveTarget) && canManage}
        title="归档邮件模板"
        description={`归档后“${archiveTarget?.name ?? ''}”不能再用于新公告。已生成的投递任务仍保留原内容。`}
        confirmLabel="确认归档"
        pending={archiveMutation.isPending}
        error={archiveMutation.error}
        onCancel={() => setArchiveTarget(undefined)}
        onConfirm={() => archiveTarget && archiveMutation.mutate(archiveTarget)}
      />
    </>
  );
}
