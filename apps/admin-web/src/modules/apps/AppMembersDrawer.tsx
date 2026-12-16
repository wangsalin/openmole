import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  addAppMember,
  listAppMemberRoles,
  listAppMembers,
  updateAppMember,
} from '../../api';
import { ActiveContext, AppMember } from '../../types';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';

const statusLabel: Record<string, string> = {
  active: '已启用',
  inactive: '已停用',
  disabled: '已禁用',
  archived: '已归档',
};

export function AppMembersDrawer({
  app,
  context,
  onClose,
}: {
  app: Record<string, unknown>;
  context?: ActiveContext;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const appId = String(app.id);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [toast, setToast] = useState<string>();

  const rolesQuery = useQuery({
    queryKey: ['app-member-roles', appId, context],
    queryFn: ({ signal }) => listAppMemberRoles(appId, context, signal),
  });
  const membersQuery = useQuery({
    queryKey: ['app-members', appId, page, pageSize, context],
    queryFn: ({ signal }) => listAppMembers(appId, page, pageSize, context, signal),
  });

  const invalidateMembers = () =>
    queryClient.invalidateQueries({ queryKey: ['app-members', appId] });

  const addMember = useMutation({
    mutationFn: (input: { email: string; roleId: string }) =>
      addAppMember(appId, input, context),
    onSuccess: async () => {
      setEmail('');
      setRoleId('');
      setPage(1);
      setToast('应用成员已添加');
      await invalidateMembers();
    },
  });
  const updateMember = useMutation({
    mutationFn: (input: { membershipId: string; status?: string; roleId?: string }) =>
      updateAppMember(appId, input.membershipId, {
        status: input.status,
        roleId: input.roleId,
      }, context),
    onSuccess: async (_, input) => {
      setToast(input.status === 'active' ? '应用成员已恢复' : input.status ? '应用成员已停用' : '应用成员角色已更新');
      await invalidateMembers();
    },
  });

  const members = membersQuery.data?.items ?? [];
  const roles = rolesQuery.data ?? [];
  const selectedRoleId = roleId || roles[0]?.id || '';
  const isBusy = addMember.isPending || updateMember.isPending;

  const changeRole = (member: AppMember, nextRoleId: string) => {
    if (!nextRoleId || nextRoleId === member.roleId) return;
    const roleName =
      roles.find((role) => role.id === nextRoleId)?.name ??
      nextRoleId;
    if (
      !confirmDangerAction(
        `确认将该成员角色改为“${roleName}”？修改后会立即撤销其现有登录会话。`,
      )
    ) {
      return;
    }
    updateMember.mutate({ membershipId: member.id, roleId: nextRoleId });
  };

  const toggleMember = (member: AppMember) => {
    const restoring = member.status !== 'active';
    const label = member.user?.email ?? member.userId;
    if (
      !confirmDangerAction(
        restoring
          ? `确认恢复成员“${label}”？恢复后需要重新登录。`
          : `确认停用成员“${label}”？停用后会立即撤销其现有登录会话。`,
      )
    ) {
      return;
    }
    updateMember.mutate({
      membershipId: member.id,
      status: restoring ? 'active' : 'inactive',
    });
  };

  return (
    <DrawerFrame
      title="应用成员"
      subtitle={String(app.name ?? appId)}
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
    >
      <div className="members-content">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
        {rolesQuery.error ? <ErrorBanner error={rolesQuery.error} /> : null}
        {membersQuery.error ? <ErrorBanner error={membersQuery.error} /> : null}
        {addMember.error ? <ErrorBanner error={addMember.error} /> : null}
        {updateMember.error ? <ErrorBanner error={updateMember.error} /> : null}

        <form
          className="inline-form app-member-form"
          onSubmit={(event) => {
            event.preventDefault();
            addMember.mutate({
              email: email.trim(),
              roleId: selectedRoleId,
            });
          }}
        >
          <label>
            已有用户邮箱
            <input
              required
              type="email"
              autoComplete="email"
              placeholder="user@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            应用角色
            <select
              required
              value={selectedRoleId}
              disabled={rolesQuery.isLoading || !roles.length}
              onChange={(event) => setRoleId(event.target.value)}
            >
              {roles.length ? null : <option value="">暂无可用应用角色</option>}
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name} ({role.roleKey})
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary-button"
            type="submit"
            disabled={isBusy || !selectedRoleId || !email.trim()}
          >
            {addMember.isPending ? '添加中' : '添加成员'}
          </button>
          <p className="field-help app-member-form-help">
            仅可绑定已存在且状态正常的账号。应用角色由角色管理中的 app 数据范围角色提供。
          </p>
        </form>

        <div className="app-member-table-head">
          <div>
            <strong>成员清单</strong>
            <span>
              {membersQuery.data?.total !== undefined
                ? `共 ${membersQuery.data.total} 人`
                : `本页 ${members.length} 人`}
            </span>
          </div>
          <span className="field-help">角色或状态变更会立即撤销该成员的旧会话</span>
        </div>

        {membersQuery.isLoading ? (
          <div className="empty-state">正在加载应用成员…</div>
        ) : membersQuery.isError ? null : members.length ? (
          <div className="table-wrap">
            <table className="app-member-table">
              <thead>
                <tr>
                  <th>用户</th>
                  <th>角色</th>
                  <th>状态</th>
                  <th>加入时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <div className="app-member-identity">
                        <strong>{member.user?.displayName || member.user?.email || member.userId}</strong>
                        <span>{member.user?.email ?? member.userId}</span>
                      </div>
                    </td>
                    <td>
                      <select
                        aria-label={`修改 ${member.user?.email ?? member.userId} 的角色`}
                        value={member.roleId}
                        disabled={isBusy || roles.length === 0}
                        onChange={(event) => changeRole(member, event.target.value)}
                      >
                        {roles.map((role) => (
                          <option key={role.id} value={role.id}>
                            {role.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span
                        className={`status-badge ${
                          member.status === 'active' ? 'badge-success' : 'badge-neutral'
                        }`}
                      >
                        {statusLabel[member.status] ?? member.status}
                      </span>
                    </td>
                    <td>
                      {member.createdAt
                        ? new Date(member.createdAt).toLocaleDateString('zh-CN')
                        : '—'}
                    </td>
                    <td>
                      <button
                        className={member.status === 'active' ? 'danger-link' : 'ghost-button'}
                        type="button"
                        disabled={isBusy}
                        onClick={() => toggleMember(member)}
                      >
                        {member.status === 'active' ? '停用' : '恢复'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">当前应用还没有绑定成员</div>
        )}

        {!rolesQuery.isLoading && !roles.length ? (
          <div className="empty-state app-member-empty-roles">
            当前应用没有可用的应用级角色。请先在角色管理中创建 dataScope 为 app 的角色。
          </div>
        ) : null}

        <PaginationBar
          page={membersQuery.data?.page ?? page}
          itemCount={members.length}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          onPageChange={setPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          disablePrev={page <= 1 || membersQuery.isFetching}
          disableNext={
            membersQuery.data?.hasMore === false ||
            members.length < pageSize ||
            membersQuery.isFetching
          }
          showCount
        />
      </div>
    </DrawerFrame>
  );
}
