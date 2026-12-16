import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArchiveRestore,
  ShieldAlert,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  createUser,
  deleteUser,
  listUsers,
  resendUserEmailVerification,
  restoreUser,
  updateUser,
} from '../../api/modules/users';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { resourceConfigs, statusOptions } from '../../shared/config/resources';
import { DataTable, type DataTableSort } from '../../shared/ui/DataTable';
import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { ResourceDrawer } from '../../shared/ui/ResourceDrawer';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { tableSortToQuery } from '../../shared/ui/tableViewPreferences';
import { compactValues } from '../../shared/utils/format';
import { AdminUser } from '../../types/users';

const PAGE_SIZE = 20;
const userEndpoint = '/admin/v1/users';
const userConfig = resourceConfigs[userEndpoint];
const USER_ALL_COLUMNS = [
  'email',
  'displayName',
  'phone',
  'emailVerifiedAt',
  'status',
  'lastLoginAt',
  'createdAt',
  'updatedAt',
];
const USER_RECOVERY_ALL_COLUMNS = [...USER_ALL_COLUMNS, 'deletedAt'];
const USER_PREFERRED_COLUMNS = [
  'email',
  'displayName',
  'phone',
  'emailVerifiedAt',
  'status',
  'lastLoginAt',
  'createdAt',
];
const USER_RECOVERY_PREFERRED_COLUMNS = [
  'email',
  'displayName',
  'phone',
  'emailVerifiedAt',
  'status',
  'lastLoginAt',
  'deletedAt',
  'createdAt',
];
const USER_SORTABLE_COLUMNS = [
  'email',
  'displayName',
  'status',
  'lastLoginAt',
  'createdAt',
  'updatedAt',
];
const USER_STATUS_FILTERS = new Set([
  'active',
  'inactive',
  'disabled',
  'archived',
]);

function DeleteUserDrawer({
  user,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  user: AdminUser;
  pending: boolean;
  error: unknown;
  onClose(): void;
  onSubmit(reason: string): void;
}) {
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const invalid = reason.trim().length < 3 || reason.trim().length > 500;

  return (
    <DrawerFrame
      title="删除用户"
      subtitle={user.displayName || user.email || user.id}
      role="dialog"
      ariaModal
      ariaLabel="删除用户"
      closeAriaLabel="关闭删除用户确认"
      closeDisabled={pending}
      closeAutoFocus
      onEscape={pending ? undefined : onClose}
      onClose={onClose}
    >
      <form
        className="resource-form"
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          if (!invalid) onSubmit(reason.trim());
        }}
      >
        <section className="danger-zone">
          <div className="danger-zone-head">
            <h3>
              <ShieldAlert size={18} /> 软删除账号
            </h3>
            <p>
              用户会被移入回收站，现有会话立即撤销，成员关系暂时保留。恢复后需要重新登录。
            </p>
          </div>
          <label>
            删除原因
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={4}
              value={reason}
              disabled={pending}
              placeholder="说明删除原因，至少 3 个字符"
              onChange={(event) => setReason(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          </label>
          {touched && invalid ? (
            <p className="field-error">删除原因需为 3 至 500 个字符。</p>
          ) : null}
          {error ? <ErrorBanner error={error} /> : null}
          <div className="danger-zone-actions">
            <button
              type="submit"
              className="danger-button"
              disabled={pending || invalid}
            >
              <Trash2 size={16} />
              {pending ? '删除中…' : '确认删除'}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={pending}
              onClick={onClose}
            >
              取消
            </button>
          </div>
        </section>
      </form>
    </DrawerFrame>
  );
}

export function UsersPage({ recovery = false }: { recovery?: boolean }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [draftFilters, setDraftFilters] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<DataTableSort>();
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [drawer, setDrawer] = useState<{
    mode: 'create' | 'edit';
    row?: AdminUser;
  }>();
  const [detailRow, setDetailRow] = useState<AdminUser>();
  const [deleteTarget, setDeleteTarget] = useState<AdminUser>();
  const [notice, setNotice] = useState<string>();
  const [localError, setLocalError] = useState<string>();
  const canCreate = permissions.can('identity.user.create');
  const canUpdate = permissions.can('identity.user.update');
  const canDelete = permissions.can('identity.user.delete');
  const canRestore = permissions.can('identity.user.restore');

  const query = useQuery({
    queryKey: [
      'users',
      auth.activeContext,
      recovery ? 'deleted' : 'active',
      filters,
      sort,
      page,
    ],
    queryFn: () =>
      listUsers(auth.activeContext, {
        page,
        pageSize: PAGE_SIZE,
        q: filters.q,
        status: filters.status,
        emailVerified:
          filters.emailVerified === 'true' ||
          filters.emailVerified === 'false'
            ? filters.emailVerified
            : undefined,
        deleted: recovery ? 'deleted' : 'active',
        ...tableSortToQuery(sort),
      }),
  });

  const rows = (query.data?.items ?? []) as unknown as Record<
    string,
    unknown
  >[];
  const drawerConfig = useMemo(() => {
    if (!userConfig || drawer?.mode !== 'create') return userConfig;
    return {
      ...userConfig,
      fields: userConfig.fields.map((field) =>
        field.key === 'password'
          ? {
              ...field,
              required: true,
              help: '创建账号时必须设置密码。',
            }
          : field,
      ),
    };
  }, [drawer?.mode]);

  async function refreshUsers() {
    await queryClient.invalidateQueries({ queryKey: ['users'] });
  }

  const saveMutation = useMutation({
    mutationFn: async (values: Record<string, string>) => {
      if (!userConfig) throw new Error('用户表单配置不可用');
      const payload = userConfig.transform
        ? userConfig.transform(values, drawer?.mode ?? 'create')
        : compactValues(values);
      if (drawer?.mode === 'edit' && drawer.row) {
        return updateUser(drawer.row.id, payload, auth.activeContext);
      }
      return createUser(payload, auth.activeContext);
    },
    onSuccess: async () => {
      setDrawer(undefined);
      setNotice(drawer?.mode === 'edit' ? '用户信息已更新' : '用户已创建');
      await refreshUsers();
    },
  });

  const statusMutation = useMutation({
    mutationFn: (user: AdminUser) =>
      updateUser(
        user.id,
        { status: user.status === 'active' ? 'disabled' : 'active' },
        auth.activeContext,
      ),
    onSuccess: async (_result, user) => {
      setNotice(
        user.status === 'active' ? '用户已停用，旧会话已失效' : '用户已启用',
      );
      await refreshUsers();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ user, reason }: { user: AdminUser; reason: string }) =>
      deleteUser(user.id, reason, auth.activeContext),
    onSuccess: async (result) => {
      setDeleteTarget(undefined);
      setNotice(
        result.idempotent
          ? '该用户已在回收站中'
          : `用户已移入回收站，撤销 ${result.revokedSessions} 个会话`,
      );
      if (query.data?.items.length === 1 && page > 1) {
        setPage(page - 1);
      }
      setSelectedUserIds([]);
      await refreshUsers();
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (user: AdminUser) =>
      restoreUser(user.id, auth.activeContext),
    onSuccess: async (result) => {
      setNotice(
        result.idempotent
          ? '该用户当前未处于删除状态'
          : '用户已恢复，请让用户重新登录',
      );
      if (query.data?.items.length === 1 && page > 1) {
        setPage(page - 1);
      }
      setSelectedUserIds([]);
      await refreshUsers();
    },
  });

  const emailVerificationMutation = useMutation({
    mutationFn: (user: AdminUser) =>
      resendUserEmailVerification(user.id, auth.activeContext),
    onSuccess: async (result, user) => {
      setNotice(
        result.alreadyVerified
          ? `用户 ${user.email || user.id} 的邮箱已经验证`
          : `验证邮件已发送至 ${user.email || user.id}`,
      );
      await refreshUsers();
    },
  });

  function switchView(nextRecovery: boolean) {
    setPage(1);
    setDraftFilters({});
    setFilters({});
    setSort(undefined);
    setSelectedUserIds([]);
    setLocalError(undefined);
    navigate(nextRecovery ? '/users/recovery' : '/users');
  }

  function requestDelete(user: AdminUser) {
    setLocalError(undefined);
    deleteMutation.reset();
    if (user.id === auth.user?.id) {
      setLocalError('不能删除当前登录账号，请使用另一个有权限的账号操作。');
      return;
    }
    setDeleteTarget(user);
  }

  function requestRestore(user: AdminUser) {
    setLocalError(undefined);
    if (!window.confirm(`确认恢复用户“${user.displayName || user.email || user.id}”？`)) {
      return;
    }
    restoreMutation.mutate(user);
  }

  const filterFields = [
    {
      key: 'q',
      label: '搜索',
      placeholder: '邮箱 / 姓名 / 手机号',
    },
    {
      key: 'status',
      label: '账号状态',
      type: 'select' as const,
      options: statusOptions,
    },
    {
      key: 'emailVerified',
      label: '邮箱验证',
      type: 'select' as const,
      options: [
        { label: '已验证', value: 'true' },
        { label: '未验证', value: 'false' },
      ],
    },
  ];
  const rowActions: Array<{
    label: string;
    tone?: 'danger' | 'primary';
    onClick(row: Record<string, unknown>): void;
  }> = recovery
    ? canRestore
      ? [
          {
            label: restoreMutation.isPending ? '恢复中…' : '恢复',
            tone: 'primary',
            onClick: (row) =>
              requestRestore(row as unknown as AdminUser),
          },
        ]
      : []
    : [
        ...(canUpdate
          ? [
              {
                label: statusMutation.isPending
                  ? '处理中…'
                  : '启用 / 停用',
                onClick: (row: Record<string, unknown>) => {
                  const user = row as unknown as AdminUser;
                  const action =
                    user.status === 'active' ? '停用' : '启用';
                  if (
                    window.confirm(
                      `确认${action}用户“${user.displayName || user.email || user.id}”？`,
                    )
                  ) {
                    statusMutation.mutate(user);
                  }
                },
              },
              {
                label: emailVerificationMutation.isPending
                  ? '发送中…'
                  : '重发验证邮件',
                onClick: (row: Record<string, unknown>) => {
                  const user = row as unknown as AdminUser;
                  if (!user.email) {
                    setLocalError('该用户没有可验证的邮箱地址。');
                    return;
                  }
                  if (user.emailVerifiedAt) {
                    setNotice(`用户 ${user.email} 的邮箱已经验证`);
                    return;
                  }
                  setLocalError(undefined);
                  emailVerificationMutation.mutate(user);
                },
              },
            ]
          : []),
        ...(canDelete
          ? [
              {
                label: '删除',
                tone: 'danger' as const,
                onClick: (row: Record<string, unknown>) =>
                  requestDelete(row as unknown as AdminUser),
              },
            ]
          : []),
      ];

  return (
    <Page
      title={recovery ? '用户回收站' : '用户管理'}
      description={
        recovery
          ? '查看已软删除账号并恢复。恢复不会自动重建停用的成员关系。'
          : '管理用户账号、启停状态与登录会话。删除账号会先进入回收站。'
      }
      right={
        !recovery && userConfig && canCreate ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              saveMutation.reset();
              setDrawer({ mode: 'create' });
            }}
          >
            <UserRound size={16} /> 新建用户
          </button>
        ) : undefined
      }
    >
      <section className="panel">
        <StatusTabs
          tabs={[
            {
              key: 'active',
              label: '活跃用户',
              count: query.data?.counts.active,
              tone: 'success',
            },
            {
              key: 'deleted',
              label: '回收站',
              count: query.data?.counts.deleted,
              tone: 'danger',
            },
          ]}
          activeKey={recovery ? 'deleted' : 'active'}
          onChange={(key) => switchView(key === 'deleted')}
          ariaLabel="用户列表视图"
        />
        {notice ? (
          <SuccessBanner message={notice} onClose={() => setNotice(undefined)} />
        ) : null}
        {recovery ? (
          <div className="recovery-banner" role="region" aria-label="用户回收站说明">
            <ArchiveRestore size={18} />
            <div>
              <strong>恢复账号不会恢复旧会话</strong>
              <span>
                用户需要重新登录；被停用的成员关系需要在租户成员页面重新启用。
              </span>
            </div>
          </div>
        ) : null}
        <FilterBar
          fields={filterFields}
          values={draftFilters}
          onChange={setDraftFilters}
          onApply={() => {
            setPage(1);
            setFilters(draftFilters);
            setSelectedUserIds([]);
          }}
          onReset={() => {
            setPage(1);
            setDraftFilters({});
            setFilters({});
            setSelectedUserIds([]);
          }}
        />
        {query.error ? <ErrorBanner error={query.error} /> : null}
        {localError ? (
          <div className="form-error" role="alert">
            {localError}
          </div>
        ) : null}
        {statusMutation.error ? <ErrorBanner error={statusMutation.error} /> : null}
        {restoreMutation.error ? <ErrorBanner error={restoreMutation.error} /> : null}
        {emailVerificationMutation.error ? (
          <ErrorBanner error={emailVerificationMutation.error} />
        ) : null}
        <DataTable
          rows={rows}
          loading={query.isLoading}
          tableId={recovery ? 'users-recovery' : 'users-active'}
          allColumns={
            recovery ? USER_RECOVERY_ALL_COLUMNS : USER_ALL_COLUMNS
          }
          preferredColumns={
            recovery
              ? USER_RECOVERY_PREFERRED_COLUMNS
              : USER_PREFERRED_COLUMNS
          }
          sortableColumns={USER_SORTABLE_COLUMNS}
          serverSort={sort}
          onServerSortChange={(nextSort) => {
            setSort(nextSort);
            setPage(1);
            setSelectedUserIds([]);
          }}
          selectable
          selectedRowIds={selectedUserIds}
          onSelectionChange={setSelectedUserIds}
          filterSnapshot={filters}
          onApplySavedView={(view) => {
            const nextFilters: Record<string, string> = {};
            if (view.filters.q) nextFilters.q = view.filters.q;
            if (
              view.filters.status &&
              USER_STATUS_FILTERS.has(view.filters.status)
            ) {
              nextFilters.status = view.filters.status;
            }
            if (
              view.filters.emailVerified === 'true' ||
              view.filters.emailVerified === 'false'
            ) {
              nextFilters.emailVerified = view.filters.emailVerified;
            }
            setDraftFilters(nextFilters);
            setFilters(nextFilters);
            setPage(1);
            setSelectedUserIds([]);
          }}
          exportFilename={recovery ? 'users-recovery' : 'users'}
          onView={(row) => setDetailRow(row as unknown as AdminUser)}
          onEdit={
            recovery || !canUpdate
              ? undefined
              : (row) => {
                  saveMutation.reset();
                  setDrawer({
                    mode: 'edit',
                    row: row as unknown as AdminUser,
                  });
                }
          }
          actions={rowActions.length ? rowActions : undefined}
        />
        <PaginationBar
          page={query.data?.page ?? page}
          pageSize={query.data?.pageSize ?? PAGE_SIZE}
          itemCount={rows.length}
          showCount
          disablePrev={page <= 1}
          disableNext={
            query.data?.hasMore === false ||
            (query.data?.total !== undefined &&
              page * PAGE_SIZE >= query.data.total)
          }
          onPageChange={(nextPage) => {
            setPage(nextPage);
            setSelectedUserIds([]);
          }}
        />
      </section>

      {drawer && drawerConfig ? (
        <ResourceDrawer
          config={drawerConfig}
          mode={drawer.mode}
          row={drawer.row as unknown as Record<string, unknown> | undefined}
          saving={saveMutation.isPending}
          error={saveMutation.error}
          onClose={() => setDrawer(undefined)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />
      ) : null}
      {detailRow ? (
        <DetailDrawer
          row={detailRow as unknown as Record<string, unknown>}
          title="用户详情"
          onClose={() => setDetailRow(undefined)}
        />
      ) : null}
      {deleteTarget ? (
        <DeleteUserDrawer
          user={deleteTarget}
          pending={deleteMutation.isPending}
          error={deleteMutation.error}
          onClose={() => {
            deleteMutation.reset();
            setDeleteTarget(undefined);
          }}
          onSubmit={(reason) =>
            deleteMutation.mutate({ user: deleteTarget, reason })
          }
        />
      ) : null}
    </Page>
  );
}
