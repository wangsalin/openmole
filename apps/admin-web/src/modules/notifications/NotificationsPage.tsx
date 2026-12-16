import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Bell,
  CheckCheck,
  Clock,
  Eye,
  Megaphone,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  archiveAnnouncement,
  createAnnouncement,
  getManagedAnnouncement,
  listManagedAnnouncements,
  listNotificationTemplates,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  publishAnnouncement,
  updateAnnouncement,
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
  AnnouncementInput,
  AnnouncementUpdateInput,
  ManagedAnnouncement,
  NotificationItem,
  NotificationLevel,
  NotificationScope,
} from '../../types/notification';
import { NotificationDeliveriesPanel } from './NotificationDeliveriesPanel';
import { NotificationTemplatesPanel } from './NotificationTemplatesPanel';
import { MarkdownPreview } from './MarkdownPreview';
import { markdownToPlainText } from './markdownPreviewModel';
import './notifications-ios.css';

const levelLabels: Record<NotificationLevel, string> = {
  info: '信息',
  success: '成功',
  warning: '提醒',
  critical: '重要',
};

const statusLabels: Record<string, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

const scopeLabels: Record<NotificationScope, string> = {
  platform: '平台全局',
  app: '当前应用',
  tenant: '当前租户',
};

function formatDateTime(value?: string | Date | null): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '-' : formatCell(value.toISOString());
  }
  return formatCell(value);
}

function parseAnnouncementDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isFutureDateTime(value?: string | null): boolean {
  const date = parseAnnouncementDate(value);
  return Boolean(date && date.getTime() > Date.now());
}

function announcementScheduleTime(
  item: Pick<ManagedAnnouncement, 'startsAt' | 'publishedAt' | 'scheduledFor'>,
): Date | null {
  const candidates = [item.scheduledFor, item.publishedAt, item.startsAt]
    .map(parseAnnouncementDate)
    .filter((value): value is Date => Boolean(value));
  if (!candidates.length) return null;
  return new Date(Math.max(...candidates.map((value) => value.getTime())));
}

function isScheduledAnnouncement(
  item: Pick<
    ManagedAnnouncement,
    'status' | 'startsAt' | 'publishedAt' | 'scheduledFor'
  >,
): boolean {
  if (item.status !== 'published') return false;
  const scheduledAt = announcementScheduleTime(item);
  return Boolean(scheduledAt && scheduledAt.getTime() > Date.now());
}

function announcementStatusLabel(
  item: Pick<
    ManagedAnnouncement,
    'status' | 'startsAt' | 'publishedAt' | 'scheduledFor'
  >,
): string {
  if (isScheduledAnnouncement(item)) return '定时发布';
  return statusLabels[item.status] ?? item.status;
}

function announcementStatusClass(
  item: Pick<
    ManagedAnnouncement,
    'status' | 'startsAt' | 'publishedAt' | 'scheduledFor'
  >,
): string {
  if (isScheduledAnnouncement(item)) return 'badge-warning';
  if (item.status === 'published') return 'badge-success';
  if (item.status === 'draft') return 'badge-warning';
  return 'badge-neutral';
}

function announcementDeliveryLabel(
  item: Pick<
    ManagedAnnouncement,
    | 'status'
    | 'startsAt'
    | 'publishedAt'
    | 'scheduledFor'
    | 'emailEnabled'
  >,
): string {
  if (item.status === 'archived') {
    return item.emailEnabled ? '已归档，未发送任务已取消' : '已归档，仅站内通知';
  }
  if (!item.emailEnabled) return '仅站内通知';
  if (isScheduledAnnouncement(item)) return '到点发送邮件';
  if (item.status === 'published') return '已触发邮件投递';
  return '发布时发送邮件';
}

function announcementDeliveryClass(
  item: Pick<
    ManagedAnnouncement,
    'status' | 'startsAt' | 'publishedAt' | 'scheduledFor' | 'emailEnabled'
  >,
): string {
  if (item.status === 'archived' || !item.emailEnabled) return 'badge-neutral';
  if (isScheduledAnnouncement(item)) return 'badge-warning';
  if (item.status === 'published') return 'badge-success';
  return 'badge-neutral';
}

function announcementPublishedLabel(
  item: Pick<
    ManagedAnnouncement,
    | 'status'
    | 'startsAt'
    | 'publishedAt'
    | 'archivedAt'
    | 'createdAt'
    | 'scheduledFor'
  >,
): string {
  if (isScheduledAnnouncement(item)) {
    return `定时于 ${formatDateTime(announcementScheduleTime(item))}`;
  }
  if (item.status === 'published') {
    return formatDateTime(item.publishedAt);
  }
  if (item.status === 'archived') {
    return `归档于 ${formatDateTime(item.archivedAt ?? item.publishedAt ?? item.createdAt)}`;
  }
  if (isFutureDateTime(item.startsAt)) {
    return `计划于 ${formatDateTime(item.startsAt)}（未发布）`;
  }
  return '尚未发布';
}

function toDateTimeLocalValue(value?: string | null): string | undefined {
  const date = parseAnnouncementDate(value);
  if (!date) return undefined;
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function toIsoDateTime(value?: string): string | null {
  return parseAnnouncementDate(value)?.toISOString() ?? null;
}

function createAnnouncementPayload(form: AnnouncementInput): AnnouncementInput {
  const startsAt = toIsoDateTime(form.startsAt);
  const expiresAt = toIsoDateTime(form.expiresAt);
  return {
    title: form.title,
    content: form.content,
    level: form.level,
    scope: form.scope,
    pinned: form.pinned,
    emailEnabled: Boolean(form.emailEnabled),
    templateId: form.templateId ?? null,
    ...(startsAt ? { startsAt } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
}

function updateAnnouncementPayload(
  form: AnnouncementInput,
): AnnouncementUpdateInput {
  return {
    title: form.title,
    content: form.content,
    level: form.level,
    scope: form.scope,
    pinned: form.pinned,
    emailEnabled: Boolean(form.emailEnabled),
    templateId: form.templateId ?? null,
    startsAt: toIsoDateTime(form.startsAt),
    expiresAt: toIsoDateTime(form.expiresAt),
  };
}

const emptyForm: AnnouncementInput = {
  title: '',
  content: '',
  level: 'info',
  scope: 'tenant',
  pinned: false,
  emailEnabled: false,
  templateId: undefined,
};

function levelTone(level: string) {
  if (level === 'critical') return 'badge-danger';
  if (level === 'warning') return 'badge-warning';
  if (level === 'success') return 'badge-success';
  return 'badge-neutral';
}

export function NotificationsPage({
  title,
  management = false,
  isPlatformSuperAdmin = false,
}: {
  title: string;
  management?: boolean;
  isPlatformSuperAdmin?: boolean;
}) {
  return (
    <div
      className={`notifications-page notifications-ios ${
        management ? 'notifications-management' : 'notifications-inbox'
      }`}
    >
      {management ? (
        <NotificationManagementCenter
          title={title}
          isPlatformSuperAdmin={isPlatformSuperAdmin}
        />
      ) : (
        <NotificationInboxPage title={title} />
      )}
    </div>
  );
}

function NotificationManagementCenter({
  title,
  isPlatformSuperAdmin,
}: {
  title: string;
  isPlatformSuperAdmin: boolean;
}) {
  const permissions = usePermissions();
  const canManage = permissions.can('notification.manage');
  const [section, setSection] = useState<'announcements' | 'templates' | 'deliveries'>(
    'announcements',
  );
  if (!canManage) {
    return (
      <AccessState
        title="无权管理通知"
        message="当前角色缺少 notification.manage 权限。"
      />
    );
  }
  return (
    <>
      <section className="panel notification-admin-nav">
        <StatusTabs
          ariaLabel="通知管理视图"
          tabs={[
            { key: 'announcements', label: '公告管理' },
            { key: 'templates', label: '邮件模板' },
            { key: 'deliveries', label: '投递记录' },
          ]}
          activeKey={section}
          onChange={(next) =>
            setSection(next as 'announcements' | 'templates' | 'deliveries')
          }
        />
      </section>
      {section === 'announcements' ? (
        <AnnouncementManagementPage
          title={title}
          isPlatformSuperAdmin={isPlatformSuperAdmin}
        />
      ) : section === 'templates' ? (
        <NotificationTemplatesPanel
          isPlatformSuperAdmin={isPlatformSuperAdmin}
        />
      ) : (
        <NotificationDeliveriesPanel />
      )}
    </>
  );
}

function NotificationInboxPage({ title }: { title: string }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRead = permissions.can('notification.read');
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<NotificationItem>();
  const [toast, setToast] = useState<string>();

  const query = useQuery({
    queryKey: [
      'notifications',
      'inbox',
      auth.activeContext,
      tab,
      search,
      page,
      pageSize,
    ],
    queryFn: ({ signal }) =>
      listNotifications(
        auth.activeContext,
        {
          page,
          pageSize,
          unread: tab === 'unread',
          search,
        },
        signal,
      ),
    enabled: canRead,
  });

  const refreshUnread = () =>
    queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });

  const readMutation = useMutation({
    mutationFn: (item: NotificationItem) =>
      markNotificationRead(item.id, auth.activeContext),
    onSuccess: async (_, item) => {
      setSelected({ ...item, read: true, readAt: new Date().toISOString() });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['notifications', 'inbox'] }),
        refreshUnread(),
      ]);
    },
  });

  const readAllMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(auth.activeContext),
    onSuccess: async (result) => {
      setToast(result.marked ? `已将 ${result.marked} 条通知标记为已读` : '没有未读通知');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['notifications', 'inbox'] }),
        refreshUnread(),
      ]);
    },
  });

  function openNotification(item: NotificationItem) {
    setSelected(item);
    if (!item.read) readMutation.mutate(item);
  }

  const counts = query.data?.counts;

  if (!canRead) {
    return (
      <AccessState
        title="无权查看通知"
        message="当前角色缺少 notification.read 权限。"
      />
    );
  }

  return (
    <>
      <HeroBanner
        eyebrow="站内消息"
        title={title}
        description="集中查看平台公告、应用通知与租户消息；已读状态按当前账号独立保存。"
        statusLabel={counts?.unread ? `${counts.unread} 条未读` : '全部已读'}
        statusTone={counts?.unread ? 'attention' : 'normal'}
        actions={
          <>
            <button
              type="button"
              className="ghost-button hero-ghost-button"
              disabled={!counts?.unread || readAllMutation.isPending}
              onClick={() => readAllMutation.mutate()}
            >
              <CheckCheck size={16} />
              全部已读
            </button>
            <button
              type="button"
              className="ghost-button hero-ghost-button"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw size={16} className={query.isFetching ? 'spin-icon' : undefined} />
              刷新
            </button>
          </>
        }
        kpis={[
          { key: 'all', label: '全部通知', value: counts?.all ?? 0 },
          { key: 'unread', label: '未读', value: counts?.unread ?? 0, tone: 'warning' },
          { key: 'pinned', label: '置顶', value: counts?.pinned ?? 0 },
        ]}
      />

      {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
      {readAllMutation.error ? <ErrorBanner error={readAllMutation.error} /> : null}

      <section className="panel notification-panel">
        <StatusTabs
          tabs={[
            { key: 'all', label: '全部', count: counts?.all },
            { key: 'unread', label: '未读', count: counts?.unread, tone: 'warning' },
          ]}
          activeKey={tab}
          onChange={(next) => {
            setTab(next as 'all' | 'unread');
            setPage(1);
          }}
          right={
            <form
              className="notification-search"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(searchDraft.trim());
                setPage(1);
              }}
            >
              <input
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="搜索标题或正文"
                aria-label="搜索通知"
              />
              <button type="submit" className="ghost-button">
                搜索
              </button>
            </form>
          }
        />

        {query.isError ? <ErrorBanner error={query.error} /> : null}
        {query.isPending ? <div className="empty-state">正在加载通知…</div> : null}
        {!query.isPending && !query.data?.items.length ? (
          <div className="empty-state notification-empty">
            <Bell size={30} />
            <strong>{tab === 'unread' ? '没有未读通知' : '暂无通知'}</strong>
            <span>平台或租户发布新公告后会显示在这里。</span>
          </div>
        ) : null}

        <div className="notification-list">
          {query.data?.items.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`notification-card${item.read ? '' : ' unread'}`}
              onClick={() => openNotification(item)}
            >
              <span className="notification-card-icon">
                {item.pinned ? <Pin size={18} /> : <Megaphone size={18} />}
              </span>
              <span className="notification-card-main">
                <span className="notification-card-meta">
                  <span className={`status-badge ${levelTone(item.level)}`}>
                    {levelLabels[item.level]}
                  </span>
                  <span>{scopeLabels[item.scope]}</span>
                  <span>{formatCell(item.publishedAt ?? item.createdAt)}</span>
                  {!item.read ? <strong className="notification-unread-dot">未读</strong> : null}
                </span>
                <strong>{item.title}</strong>
                <span className="notification-card-content">
                  {markdownToPlainText(item.content) || '暂无正文'}
                </span>
              </span>
            </button>
          ))}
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

      {selected ? (
        <DetailDrawer
          entityId={selected.id}
          title={selected.title}
          subtitle={`${scopeLabels[selected.scope]} · ${formatCell(selected.publishedAt ?? selected.createdAt)}`}
          statusLabels={statusLabels}
          onClose={() => setSelected(undefined)}
        >
          <article className="notification-detail">
            <div className="notification-detail-meta">
              <span className={`status-badge ${levelTone(selected.level)}`}>
                {levelLabels[selected.level]}
              </span>
              <span>{selected.pinned ? '已置顶' : '普通通知'}</span>
              <span>{selected.read ? '已读' : '未读'}</span>
            </div>
            <div className="notification-detail-content">
              <MarkdownPreview source={selected.content} />
            </div>
            {selected.expiresAt ? (
              <p>有效期至 {formatCell(selected.expiresAt)}</p>
            ) : null}
          </article>
        </DetailDrawer>
      ) : null}
    </>
  );
}

function AnnouncementManagementPage({
  title,
  isPlatformSuperAdmin,
}: {
  title: string;
  isPlatformSuperAdmin: boolean;
}) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canManage = permissions.can('notification.manage');
  const canPublish = permissions.can('notification.publish');
  const [status, setStatus] = useState('all');
  const [scope, setScope] = useState('');
  const [level, setLevel] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedAnnouncement>();
  const [form, setForm] = useState<AnnouncementInput>(emptyForm);
  const [contentMode, setContentMode] = useState<'edit' | 'preview'>('edit');
  const [selected, setSelected] = useState<ManagedAnnouncement>();
  const [archiveTarget, setArchiveTarget] = useState<ManagedAnnouncement>();
  const [toast, setToast] = useState<string>();

  const filters = useMemo(
    () =>
      compactValues({
        status: status === 'all' ? '' : status,
        scope,
        level,
        search,
        page: String(page),
        pageSize: String(pageSize),
      }),
    [level, page, pageSize, scope, search, status],
  );

  const query = useQuery({
    queryKey: ['notifications', 'manage', auth.activeContext, filters],
    queryFn: ({ signal }) =>
      listManagedAnnouncements(auth.activeContext, filters, signal),
    enabled: canManage,
    refetchInterval: (currentQuery) =>
      currentQuery.state.data?.items.some((item) =>
        isScheduledAnnouncement(item),
      )
        ? 30_000
        : false,
  });

  const templateQuery = useQuery({
    queryKey: ['notifications', 'templates', 'announcement-options', auth.activeContext],
    queryFn: ({ signal }) =>
      listNotificationTemplates(
        auth.activeContext,
        { status: 'active', channel: 'email', page: 1, pageSize: 100 },
        signal,
      ),
    enabled: canManage,
  });

  const detailQuery = useQuery({
    queryKey: ['notifications', 'manage-detail', selected?.id, auth.activeContext],
    queryFn: () => getManagedAnnouncement(selected!.id, auth.activeContext),
    enabled: Boolean(selected?.id && canManage),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      editing
        ? updateAnnouncement(
            editing.id,
            updateAnnouncementPayload(form),
            auth.activeContext,
          )
        : createAnnouncement(
            createAnnouncementPayload(form),
            auth.activeContext,
          ),
    onSuccess: async (saved) => {
      const wasEditing = Boolean(editing);
      closeForm();
      setSelected(saved);
      queryClient.setQueryData(
        ['notifications', 'manage-detail', saved.id, auth.activeContext],
        saved,
      );
      setToast(wasEditing ? '公告草稿已更新' : '公告草稿已创建');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['notifications', 'manage'] }),
        queryClient.invalidateQueries({
          queryKey: ['notifications', 'manage-detail'],
        }),
      ]);
    },
  });

  const publishMutation = useMutation({
    mutationFn: (item: ManagedAnnouncement) =>
      publishAnnouncement(item.id, auth.activeContext),
    onSuccess: async (saved) => {
      setSelected(saved);
      queryClient.setQueryData(
        ['notifications', 'manage-detail', saved.id, auth.activeContext],
        saved,
      );
      const scheduledAt =
        saved.scheduledFor ?? saved.publishedAt ?? saved.startsAt;
      if (saved.scheduled) {
        setToast(
          saved.emailEnabled
            ? `公告已定时，将于 ${formatDateTime(scheduledAt)} 自动发布并发送邮件`
            : `公告已定时，将于 ${formatDateTime(scheduledAt)} 自动发布`,
        );
      } else {
        setToast(
          saved.delivery?.queued
            ? `公告已发布，已生成并加入 ${saved.delivery.queued} 个邮件发送任务`
            : saved.emailEnabled
              ? '公告已发布，邮件任务已写入 Outbox，等待后台发送'
              : '公告已发布',
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['notifications', 'manage'] }),
        queryClient.invalidateQueries({
          queryKey: ['notifications', 'manage-detail'],
        }),
        queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] }),
      ]);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (item: ManagedAnnouncement) =>
      archiveAnnouncement(item.id, auth.activeContext),
    onSuccess: async (saved) => {
      setArchiveTarget(undefined);
      setSelected(saved);
      queryClient.setQueryData(
        ['notifications', 'manage-detail', saved.id, auth.activeContext],
        saved,
      );
      setToast(
        saved.emailEnabled
          ? '公告已归档，未发送的邮件任务已取消'
          : '公告已归档',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['notifications', 'manage'] }),
        queryClient.invalidateQueries({
          queryKey: ['notifications', 'manage-detail'],
        }),
        queryClient.invalidateQueries({ queryKey: ['notifications', 'inbox'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] }),
      ]);
    },
  });

  useEffect(() => {
    if (!formOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || saveMutation.isPending) return;
      setFormOpen(false);
      setEditing(undefined);
      setForm(emptyForm);
      setContentMode('edit');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [formOpen, saveMutation.isPending]);

  function closeForm() {
    setFormOpen(false);
    setEditing(undefined);
    setForm(emptyForm);
    setContentMode('edit');
  }

  function openCreate() {
    if (!canManage) return;
    setEditing(undefined);
    setForm({
      ...emptyForm,
      scope: auth.activeContext?.tenantId ? 'tenant' : 'app',
    });
    setContentMode('edit');
    setFormOpen(true);
  }

  function openEdit(item: ManagedAnnouncement) {
    if (!canManage || item.status !== 'draft') return;
    setEditing(item);
    setForm({
      title: item.title,
      content: item.content,
      level: item.level,
      scope: item.scope,
      pinned: item.pinned,
      emailEnabled: item.emailEnabled,
      templateId: item.notificationTemplateId ?? undefined,
      startsAt: toDateTimeLocalValue(item.startsAt),
      expiresAt: toDateTimeLocalValue(item.expiresAt),
    });
    setContentMode('edit');
    setFormOpen(true);
  }

  function submitForm() {
    saveMutation.mutate();
  }

  const counts = query.data?.counts;
  const selectedDetail = detailQuery.data ?? selected;
  const formScheduledAt = isFutureDateTime(form.startsAt)
    ? parseAnnouncementDate(form.startsAt)
    : null;

  return (
    <>
      <HeroBanner
        eyebrow="消息治理"
        title={title}
        description="创建草稿、设置可见范围与有效期、发布并归档公告。平台全局公告仅超级管理员可维护。"
        actions={
          canManage ? (
            <button type="button" className="primary-button" onClick={openCreate}>
              <Plus size={16} />
              新建公告
            </button>
          ) : undefined
        }
        kpis={[
          { key: 'all', label: '全部', value: counts?.all ?? 0 },
          { key: 'draft', label: '草稿', value: counts?.draft ?? 0, tone: 'warning' },
          { key: 'published', label: '已发布', value: counts?.published ?? 0, tone: 'success' },
          { key: 'archived', label: '已归档', value: counts?.archived ?? 0 },
        ]}
      />

      {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
      {saveMutation.error ? <ErrorBanner error={saveMutation.error} /> : null}
      {publishMutation.error ? <ErrorBanner error={publishMutation.error} /> : null}
      {archiveMutation.error ? <ErrorBanner error={archiveMutation.error} /> : null}
      {templateQuery.error ? <ErrorBanner error={templateQuery.error} /> : null}

      <section className="panel">
        <StatusTabs
          tabs={[
            { key: 'all', label: '全部', count: counts?.all },
            { key: 'draft', label: '草稿', count: counts?.draft, tone: 'warning' },
            { key: 'published', label: '已发布', count: counts?.published, tone: 'success' },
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
          <label>
            级别
            <select
              value={level}
              onChange={(event) => {
                setLevel(event.target.value);
                setPage(1);
              }}
            >
              <option value="">全部级别</option>
              <option value="info">信息</option>
              <option value="success">成功</option>
              <option value="warning">提醒</option>
              <option value="critical">重要</option>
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
              placeholder="标题或正文"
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
                setLevel('');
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
                <th>公告</th>
                <th>状态</th>
                <th>范围</th>
                <th>已读</th>
                <th>邮件</th>
                <th>发布时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <tr>
                  <td colSpan={7}><div className="empty-state">正在加载公告…</div></td>
                </tr>
              ) : null}
              {!query.isPending && !query.data?.items.length ? (
                <tr>
                  <td colSpan={7}><div className="empty-state">暂无公告</div></td>
                </tr>
              ) : null}
              {query.data?.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button
                      type="button"
                      className="announcement-title-button"
                      onClick={() => setSelected(item)}
                    >
                      {item.pinned ? <Pin size={14} /> : null}
                      <span>{item.title}</span>
                    </button>
                    <span className="announcement-excerpt">
                      {markdownToPlainText(item.content) || '暂无正文'}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`status-badge ${announcementStatusClass(item)}`}
                      title={
                        item.status !== 'draft'
                          ? '已发布或归档的公告不可直接编辑'
                          : undefined
                      }
                    >
                      {announcementStatusLabel(item)}
                    </span>
                  </td>
                  <td>{scopeLabels[item.scope]}</td>
                  <td className="tabular-nums">{item.readCount}</td>
                  <td>
                    <span
                      className={`status-badge ${announcementDeliveryClass(item)}`}
                    >
                      {announcementDeliveryLabel(item)}
                    </span>
                  </td>
                  <td>
                    {isScheduledAnnouncement(item) ? (
                      <span className="announcement-scheduled-time">
                        <Clock size={13} />
                        定时于 {formatDateTime(announcementScheduleTime(item))}
                      </span>
                    ) : (
                      announcementPublishedLabel(item)
                    )}
                  </td>
                  <td>
                    <div className="table-actions">
                      {canManage && item.canManage && item.status === 'draft' ? (
                        <button type="button" onClick={() => openEdit(item)}>
                          <Pencil size={13} /> 编辑
                        </button>
                      ) : null}
                      {canPublish && item.canManage && item.status === 'draft' ? (
                        <button type="button" onClick={() => publishMutation.mutate(item)}>
                          <Send size={13} />{' '}
                          {isFutureDateTime(item.startsAt) ? '定时发布' : '发布'}
                        </button>
                      ) : null}
                      {canManage && item.canManage && item.status !== 'archived' ? (
                        <button
                          type="button"
                          className="danger-link"
                          onClick={() => setArchiveTarget(item)}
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
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={editing ? '编辑公告' : '新建公告'}>
          <div className="modal-card announcement-form-modal">
            <div className="modal-header">
              <div>
                <h3>{editing ? '编辑公告' : '新建公告'}</h3>
                <p>
                  {editing
                    ? '草稿可继续修改；发布后正文与时间将锁定，不能直接编辑。'
                    : '草稿保存后需执行发布，用户端才会收到通知；正文支持 Markdown。'}
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="关闭" onClick={closeForm}>
                ×
              </button>
            </div>
            <div className="modal-body announcement-form-grid">
              <label className="modal-field announcement-title-field">
                <span>标题 *</span>
                <input
                  value={form.title}
                  maxLength={200}
                  onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                  autoFocus
                />
              </label>
              <label className="modal-field">
                <span>级别</span>
                <select
                  value={form.level}
                  onChange={(event) => setForm((current) => ({ ...current, level: event.target.value as NotificationLevel }))}
                >
                  {Object.entries(levelLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="modal-field">
                <span>可见范围</span>
                <select
                  value={form.scope}
                  onChange={(event) => setForm((current) => ({ ...current, scope: event.target.value as NotificationScope }))}
                >
                  {auth.activeContext?.tenantId ? <option value="tenant">当前租户</option> : null}
                  <option value="app">当前应用</option>
                  {isPlatformSuperAdmin ? <option value="platform">平台全局</option> : null}
                </select>
              </label>
              <label className="modal-field">
                <span>开始时间</span>
                <input
                  type="datetime-local"
                  value={form.startsAt ?? ''}
                  onChange={(event) => setForm((current) => ({ ...current, startsAt: event.target.value || undefined }))}
                />
                <small className="announcement-field-hint">
                  晚于当前时间时，将在到点后自动上线；启用邮件后也会到点发送。
                </small>
                {formScheduledAt ? (
                  <small className="announcement-schedule-notice">
                    <Clock size={12} />
                    将定时于 {formatDateTime(formScheduledAt)} 发布
                  </small>
                ) : null}
              </label>
              <label className="modal-field">
                <span>失效时间</span>
                <input
                  type="datetime-local"
                  value={form.expiresAt ?? ''}
                  onChange={(event) => setForm((current) => ({ ...current, expiresAt: event.target.value || undefined }))}
                />
              </label>
              <label className="checkbox-field announcement-email-field">
                <input
                  type="checkbox"
                  checked={Boolean(form.emailEnabled)}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      emailEnabled: event.target.checked,
                      templateId: event.target.checked
                        ? current.templateId
                        : undefined,
                    }))
                  }
                />
                发布后向可见范围内有邮箱的成员发送邮件
              </label>
              <label className="modal-field">
                <span>邮件模板</span>
                <select
                  value={form.templateId ?? ''}
                  disabled={!form.emailEnabled}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      templateId: event.target.value || undefined,
                    }))
                  }
                >
                  <option value="">使用公告默认内容</option>
                  {templateQuery.data?.items.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name} · {scopeLabels[template.scope]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="modal-field announcement-content-field">
                <div className="announcement-content-heading">
                  <span id="announcement-content-label">正文 *</span>
                  <div
                    className="announcement-content-mode"
                    role="group"
                    aria-label="正文视图"
                  >
                    <button
                      type="button"
                      aria-pressed={contentMode === 'edit'}
                      onClick={() => setContentMode('edit')}
                    >
                      <Pencil size={12} /> 编辑
                    </button>
                    <button
                      type="button"
                      aria-pressed={contentMode === 'preview'}
                      onClick={() => setContentMode('preview')}
                    >
                      <Eye size={12} /> 预览
                    </button>
                  </div>
                </div>
                {contentMode === 'edit' ? (
                  <textarea
                    rows={10}
                    value={form.content}
                    maxLength={10000}
                    aria-labelledby="announcement-content-label"
                    placeholder="支持 Markdown：标题、列表、引用、代码块、粗体、行内代码与 http/https 链接"
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        content: event.target.value,
                      }))
                    }
                  />
                ) : (
                  <div
                    className="announcement-markdown-preview"
                    aria-labelledby="announcement-content-label"
                  >
                    <MarkdownPreview source={form.content} />
                  </div>
                )}
                <small className="announcement-field-hint">
                  支持 Markdown；原始 HTML 会按文本显示，链接仅允许 http/https。
                </small>
              </div>
              <label className="checkbox-field announcement-pinned-field">
                <input
                  type="checkbox"
                  checked={form.pinned}
                  onChange={(event) => setForm((current) => ({ ...current, pinned: event.target.checked }))}
                />
                置顶显示
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="ghost-button" disabled={saveMutation.isPending} onClick={closeForm}>
                取消
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={!form.title.trim() || !form.content.trim() || saveMutation.isPending}
                onClick={submitForm}
              >
                {saveMutation.isPending ? '保存中…' : editing ? '保存草稿修改' : '保存草稿'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {selected && selectedDetail ? (
        <DetailDrawer
          entityId={selectedDetail.id}
          title={selectedDetail.title}
          subtitle={`${announcementStatusLabel(selectedDetail)} · ${scopeLabels[selectedDetail.scope]}${
            isScheduledAnnouncement(selectedDetail)
              ? selectedDetail.emailEnabled
                ? ' · 到点自动发布并发送邮件'
                : ' · 到点自动发布'
              : ''
          }`}
          onClose={() => setSelected(undefined)}
        >
          <article className="notification-detail">
            {detailQuery.isError ? <ErrorBanner error={detailQuery.error} /> : null}
            <div className="notification-detail-meta">
              <span className={`status-badge ${levelTone(selectedDetail.level)}`}>
                {levelLabels[selectedDetail.level]}
              </span>
              <span>{selectedDetail.readCount} 人已读</span>
              <span>{selectedDetail.pinned ? '已置顶' : '普通公告'}</span>
              {selectedDetail.status !== 'draft' ? (
                <span>正文已锁定，不可直接编辑</span>
              ) : null}
              {isScheduledAnnouncement(selectedDetail) ? (
                <span className="announcement-scheduled-time">
                  <Clock size={13} />
                  {formatDateTime(announcementScheduleTime(selectedDetail))} 自动发布
                </span>
              ) : null}
            </div>
            <div className="notification-detail-content">
              <MarkdownPreview source={selectedDetail.content} />
            </div>
            <div className="detail-list">
              <div className="detail-row">
                <span>开始时间</span>
                <strong>{formatDateTime(selectedDetail.startsAt)}</strong>
              </div>
              <div className="detail-row">
                <span>失效时间</span>
                <strong>{formatDateTime(selectedDetail.expiresAt)}</strong>
              </div>
              <div className="detail-row">
                <span>
                  {isScheduledAnnouncement(selectedDetail)
                    ? '计划发布时间'
                    : '发布时间'}
                </span>
                <strong>
                  {isScheduledAnnouncement(selectedDetail)
                    ? `定时于 ${formatDateTime(announcementScheduleTime(selectedDetail))}`
                    : formatDateTime(selectedDetail.publishedAt)}
                </strong>
              </div>
              <div className="detail-row">
                <span>邮件投递</span>
                <strong>{announcementDeliveryLabel(selectedDetail)}</strong>
              </div>
              <div className="detail-row">
                <span>更新时间</span>
                <strong>{formatDateTime(selectedDetail.updatedAt)}</strong>
              </div>
            </div>
          </article>
        </DetailDrawer>
      ) : null}

      <DangerConfirmDialog
        open={Boolean(archiveTarget) && canManage}
        title="归档公告"
        description={
          archiveTarget && isScheduledAnnouncement(archiveTarget)
            ? `归档后“${archiveTarget.title}”将立即撤回，并取消所有尚未发送的定时邮件任务；记录和已读数据会保留。`
            : archiveTarget &&
                archiveTarget.emailEnabled &&
                archiveTarget.status === 'published'
              ? `归档后“${archiveTarget.title}”将立即从用户通知中心消失，并取消尚未发送的邮件任务；记录和已读数据会保留。`
              : `归档后“${archiveTarget?.title ?? ''}”将立即从用户通知中心消失，记录和已读数据会保留。`
        }
        confirmLabel="确认归档"
        pending={archiveMutation.isPending}
        error={archiveMutation.error}
        onCancel={() => setArchiveTarget(undefined)}
        onConfirm={() => archiveTarget && archiveMutation.mutate(archiveTarget)}
      />
    </>
  );
}
