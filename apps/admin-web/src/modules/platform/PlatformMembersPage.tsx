import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  addPlatformMember,
  listPlatformMemberRoles,
  listPlatformMembers,
  updatePlatformMember,
} from '../../api';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { PlatformMember } from '../../types';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';

const statusLabel: Record<string, string> = {
  active: '已启用',
  inactive: '已停用',
  disabled: '已禁用',
  archived: '已归档',
};

export function PlatformMembersPage() {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const canRead = permissions.can('app.read');
  const canUpdate = permissions.can('app.update');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState('active');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [toast, setToast] = useState<string>();

  const rolesQuery = useQuery({
    queryKey: ['platform-member-roles'],
    queryFn: ({ signal }) => listPlatformMemberRoles(signal),
    enabled: canRead,
  });
  const membersQuery = useQuery({
    queryKey: ['platform-members', page, pageSize, status],
    queryFn: ({ signal }) =>
      listPlatformMembers(page, pageSize, status || undefined, signal),
    enabled: canRead,
  });

  const invalidateMembers = () =>
    queryClient.invalidateQueries({ queryKey: ['platform-members'] });

  const addMember = useMutation({
    mutationFn: (input: { email: string; roleId: string }) => addPlatformMember(input),
    onSuccess: async () => {
      setEmail('');
      setRoleId('');
      setPage(1);
      setToast('平台成员已添加，现有会话不会受到影响');
      await invalidateMembers();
    },
  });

  const updateMember = useMutation({
    mutationFn: (input: { membershipId: string; status?: string; roleId?: string }) =>
      updatePlatformMember(input.membershipId, {
        status: input.status,
        roleId: input.roleId,
      }),
    onSuccess: async (_, input) => {
      setToast(
        input.status === 'active'
          ? '平台成员已恢复，需要重新登录'
          : input.status
            ? '平台成员已停用，旧会话已撤销'
            : '平台角色已更新，旧会话已撤销',
      );
      await invalidateMembers();
    },
  });

  const members = membersQuery.data?.items ?? [];
  const roles = rolesQuery.data ?? [];
  const selectedRoleId = roleId || roles[0]?.id || '';
  const isBusy = addMember.isPending || updateMember.isPending;
  const activeCount =
    status === 'active'
      ? (membersQuery.data?.total ?? members.length)
      : membersQuery.data?.counts?.active;

  if (!canRead) {
    return (
      <AccessState
        title="平台成员"
        message="当前角色缺少 app.read 权限。"
      />
    );
  }

  const changeRole = (member: PlatformMember, nextRoleId: string) => {
    if (!nextRoleId || nextRoleId === member.roleId) return;
    const roleName = roles.find((role) => role.id === nextRoleId)?.name ?? nextRoleId;
    if (
      !confirmDangerAction(
        `确认将平台成员“${member.user?.email ?? member.userId}”的角色改为“${roleName}”？修改后会立即撤销其现有登录会话。`,
      )
    ) {
      return;
    }
    updateMember.mutate({ membershipId: member.id, roleId: nextRoleId });
  };

  const toggleMember = (member: PlatformMember) => {
    const restoring = member.status !== 'active';
    const label = member.user?.email ?? member.userId;
    if (
      !confirmDangerAction(
        restoring
          ? `确认恢复平台成员“${label}”？恢复后需要重新登录。`
          : `确认停用平台成员“${label}”？停用后会立即撤销其现有登录会话。`,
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
    <Page
      title="平台成员"
      description="为平台超级管理员、运营和财务人员分配独立职责，避免共用超级管理员账号。"
      right={
        <button
          type="button"
          className="ghost-button"
          disabled={membersQuery.isFetching}
          onClick={() => void membersQuery.refetch()}
        >
          {membersQuery.isFetching ? '刷新中' : '刷新'}
        </button>
      }
    >
      <section className="panel platform-members-panel">
        {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
        {rolesQuery.error ? <ErrorBanner error={rolesQuery.error} /> : null}
        {membersQuery.error ? <ErrorBanner error={membersQuery.error} /> : null}
        {addMember.error ? <ErrorBanner error={addMember.error} /> : null}
        {updateMember.error ? <ErrorBanner error={updateMember.error} /> : null}

        <div className="platform-member-intro">
          <div>
            <strong>平台员工权限边界</strong>
            <p>
              运营角色负责租户与用户治理，财务角色负责订单与成本分析。两者均不能修改平台角色或权限。
            </p>
          </div>
          <div className="platform-member-kpis" aria-label="平台成员概览">
            <span>
              当前员工 <strong>{membersQuery.data?.total ?? members.length}</strong>
            </span>
            {activeCount !== undefined ? (
              <span>
                已启用 <strong>{activeCount}</strong>
              </span>
            ) : null}
            <span>
              平台角色 <strong>{roles.length}</strong>
            </span>
          </div>
        </div>

        {canUpdate ? (
          <form
            className="inline-form app-member-form platform-member-form"
            onSubmit={(event) => {
              event.preventDefault();
              addMember.mutate({
                email: email.trim().toLowerCase(),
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
                placeholder="staff@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label>
              平台角色
              <select
                required
                value={selectedRoleId}
                disabled={rolesQuery.isLoading || !roles.length}
                onChange={(event) => setRoleId(event.target.value)}
              >
                {roles.length ? null : <option value="">暂无可用平台角色</option>}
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
              {addMember.isPending ? '添加中' : '添加平台成员'}
            </button>
            <p className="field-help app-member-form-help">
              仅可绑定已存在且状态正常的账号。平台角色目录由部署种子和角色管理提供。
            </p>
          </form>
        ) : (
          <p className="field-help">当前角色仅可查看平台成员，缺少 app.update 权限。</p>
        )}

        <StatusTabs
          tabs={[
            { key: 'active', label: '已启用', tone: 'success' },
            { key: 'inactive', label: '已停用', tone: 'warning' },
            { key: '', label: '全部', tone: 'neutral' },
          ]}
          activeKey={status}
          onChange={(nextStatus) => {
            setStatus(nextStatus);
            setPage(1);
          }}
          ariaLabel="平台成员状态筛选"
          right={
            <span className="field-help">
              角色或状态变更会立即撤销该成员的旧会话
            </span>
          }
        />

        {membersQuery.isLoading ? (
          <div className="empty-state">正在加载平台成员…</div>
        ) : membersQuery.isError ? null : members.length ? (
          <div className="table-wrap">
            <table className="app-member-table platform-member-table">
              <thead>
                <tr>
                  <th>用户</th>
                  <th>平台角色</th>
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
                        <strong>
                          {member.user?.displayName || member.user?.email || member.userId}
                        </strong>
                        <span>{member.user?.email ?? member.userId}</span>
                      </div>
                    </td>
                    <td>
                      <select
                        aria-label={`修改 ${member.user?.email ?? member.userId} 的平台角色`}
                        value={member.roleId}
                        disabled={!canUpdate || isBusy || roles.length === 0}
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
                      {canUpdate ? (
                        <button
                          className={member.status === 'active' ? 'danger-link' : 'ghost-button'}
                          type="button"
                          disabled={isBusy}
                          onClick={() => toggleMember(member)}
                        >
                          {member.status === 'active' ? '停用' : '恢复'}
                        </button>
                      ) : (
                        <span className="field-help">只读</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            {status ? '当前状态下没有平台成员' : '还没有绑定任何平台员工'}
          </div>
        )}

        {!rolesQuery.isLoading && !roles.length ? (
          <div className="empty-state app-member-empty-roles">
            当前部署没有可用的平台角色。请先执行种子数据或创建 platform 数据范围角色。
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
      </section>
    </Page>
  );
}
