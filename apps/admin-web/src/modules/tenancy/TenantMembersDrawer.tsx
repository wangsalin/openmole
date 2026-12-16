import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createResource, listResource, runResourceAction } from '../../api';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { confirmDangerAction } from '../../shared/ui/DangerConfirm';
import { DataTable } from '../../shared/ui/DataTable';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { compactValues } from '../../shared/utils/format';
import { ActiveContext } from '../../types';

export function TenantMembersDrawer({
  tenant,
  context,
  onClose,
}: {
  tenant: Record<string, unknown>;
  context?: ActiveContext;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const tenantId = String(tenant.id);
  const canReadMembers = permissions.can('tenant.member.read');
  const canCreateMember = permissions.can('tenant.member.create');
  const canDisableMember = permissions.can('tenant.member.disable');
  const canReadRoles = permissions.can('permission.role.read');
  const [values, setValues] = useState<Record<string, string>>({
    email: '',
    displayName: '',
    password: '',
    roleId: '',
  });
  const members = useQuery({
    queryKey: ['tenant-members', tenantId, context],
    queryFn: () => listResource<Record<string, unknown>>(`/admin/v1/tenants/${tenantId}/members`, context),
    enabled: canReadMembers,
  });
  const roles = useQuery({
    queryKey: ['tenant-roles', tenantId, context],
    queryFn: () => listResource<Record<string, unknown>>(`/admin/v1/tenants/${tenantId}/roles`, context),
    enabled: canCreateMember && canReadRoles,
  });
  const addMember = useMutation({
    mutationFn: () =>
      createResource(
        `/admin/v1/tenants/${tenantId}/members`,
        compactValues({ ...values, email: values.email.trim() }),
        context,
      ),
    onSuccess: async () => {
      setValues({ email: '', displayName: '', password: '', roleId: '' });
      await queryClient.invalidateQueries({ queryKey: ['tenant-members', tenantId] });
    },
  });
  const disableMember = useMutation({
    mutationFn: (membershipId: string) => {
      if (!confirmDangerAction('确认禁用该成员？')) return Promise.resolve(undefined);
      return runResourceAction(`/admin/v1/tenants/${tenantId}/members/${membershipId}/disable`, context);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tenant-members', tenantId] });
    },
  });

  return (
    <DrawerFrame
      title="租户成员"
      subtitle={String(tenant.name ?? tenantId)}
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
    >
      <div className="members-content">
        {addMember.error ? <ErrorBanner error={addMember.error} /> : null}
        {disableMember.error ? <ErrorBanner error={disableMember.error} /> : null}
        {canCreateMember ? (
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              addMember.mutate();
            }}
          >
            <label>
              邮箱
              <input
                required
                type="email"
                value={values.email}
                onChange={(event) => setValues({ ...values, email: event.target.value })}
              />
            </label>
            <label>
              姓名
              <input
                value={values.displayName}
                onChange={(event) => setValues({ ...values, displayName: event.target.value })}
              />
            </label>
            <label>
              初始密码
              <input
                type="password"
                minLength={8}
                autoComplete="new-password"
                value={values.password}
                onChange={(event) => setValues({ ...values, password: event.target.value })}
              />
              <small className="field-help">新账号须填写至少 8 个字符。关联已有账号时留空。</small>
            </label>
            <label>
              角色
              <select
                required
                value={values.roleId}
                disabled={!canReadRoles}
                onChange={(event) => setValues({ ...values, roleId: event.target.value })}
              >
                <option value="">请选择</option>
                {(roles.data ?? []).map((role) => (
                  <option key={String(role.id)} value={String(role.id)}>
                    {String(role.name ?? role.roleKey ?? role.id)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="primary-button"
              type="submit"
              disabled={addMember.isPending || !canReadRoles}
            >
              {addMember.isPending ? '添加中' : '添加成员'}
            </button>
          </form>
        ) : null}
        {canCreateMember && !canReadRoles ? (
          <p className="permission-note">
            当前角色缺少 permission.role.read 权限，无法读取可分配角色。
          </p>
        ) : null}
        {!canReadMembers ? (
          <p className="permission-note">
            当前角色缺少 tenant.member.read 权限，无法查看租户成员。
          </p>
        ) : (
          <DataTable
            rows={members.data ?? []}
            loading={members.isLoading}
            preferredColumns={['userId', 'roleId', 'status', 'createdAt']}
            actions={
              canDisableMember
                ? [
                    {
                      label: '禁用',
                      tone: 'danger',
                      onClick: (row) => disableMember.mutate(String(row.id)),
                    },
                  ]
                : undefined
            }
          />
        )}
      </div>
    </DrawerFrame>
  );
}
