import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  apiRequest,
  createResource,
  listResourcePage,
  replaceResource,
} from "../../api";
import { useAuth } from "../../AuthContext";
import { resourceConfigs } from "../../shared/config/resources";
import { usePermissions } from "../../shared/permissions/PermissionContext";
import { AccessState } from "../../shared/ui/AccessState";
import { DataTable } from "../../shared/ui/DataTable";
import { DrawerFrame } from "../../shared/ui/DrawerFrame";
import { ErrorBanner } from "../../shared/ui/ErrorBanner";
import { Page } from "../../shared/ui/Page";
import { PaginationBar } from "../../shared/ui/PaginationBar";
import { ResourceDrawer } from "../../shared/ui/ResourceDrawer";
import { SuccessBanner } from "../../shared/ui/SuccessBanner";
import { ActiveContext } from "../../types";

export function RoleManagementPage({ context }: { context?: ActiveContext }) {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(1);
  const [detailRow, setDetailRow] = useState<Record<string, unknown>>();
  const [draft, setDraft] = useState<string[]>();
  const [toast, setToast] = useState<string>();
  const detailId = detailRow?.id ? String(detailRow.id) : undefined;
  const isPlatformAdmin = auth.roles.some(
    (role) =>
      role.roleKey === "platform_super_admin" && role.dataScope === "platform",
  );
  const isPlatformSuperAdmin =
    isPlatformAdmin || permissions.isPlatformSuperAdmin;
  const canReadRoles = permissions.can("permission.role.read");
  const canCreateRole =
    permissions.can("permission.role.create") && Boolean(context?.appId);
  const canEditGrants =
    permissions.can("permission.role.update") &&
    isPlatformSuperAdmin &&
    detailRow?.isBuiltin !== true;
  const pageSize = 20;
  const roles = useQuery({
    queryKey: ["resource", "/admin/v1/permission/roles", context, page],
    queryFn: () =>
      listResourcePage<Record<string, unknown>>(
        "/admin/v1/permission/roles",
        context,
        {
          page: String(page),
          pageSize: String(pageSize),
        },
      ),
    enabled: canReadRoles,
  });
  const permissionCatalog = useQuery({
    queryKey: ["active-permission-catalog", context],
    enabled: Boolean(
      detailId &&
        canEditGrants &&
        permissions.can("permission.permission.read"),
    ),
    queryFn: async ({ signal }) => {
      const catalog: Record<string, unknown>[] = [];
      for (let catalogPage = 1; ; catalogPage++) {
        const batch = await listResourcePage<Record<string, unknown>>(
          "/admin/v1/permission/permissions",
          context,
          {
            status: "active",
            pageSize: "100",
            page: String(catalogPage),
          },
          signal,
        );
        catalog.push(...batch.items);
        if (!batch.hasMore) return catalog;
      }
    },
  });
  const grants = useQuery({
    queryKey: ["role-permissions", String(detailRow?.id ?? ""), context],
    queryFn: () =>
      apiRequest<string[]>(
        `/admin/v1/permission/roles/${String(detailRow?.id ?? "")}/permissions`,
        { context },
      ),
    enabled: Boolean(detailId),
  });
  const saveRole = useMutation({
    mutationFn: (values: Record<string, string>) =>
      createResource(
        "/admin/v1/permission/roles",
        {
          roleKey: values.roleKey,
          name: values.name,
          description: values.description || undefined,
          appId: context?.appId,
          tenantId: context?.tenantId ?? undefined,
          dataScope: context?.tenantId ? "tenant" : "app",
        },
        context,
      ),
    onSuccess: async () => {
      setCreating(false);
      setPage(1);
      setToast("角色已创建");
      await queryClient.invalidateQueries({
        queryKey: ["resource", "/admin/v1/permission/roles"],
      });
    },
  });
  const saveGrants = useMutation({
    mutationFn: ({
      roleId,
      permissionIds,
    }: {
      roleId: string;
      permissionIds: string[];
    }) =>
      replaceResource(
        `/admin/v1/permission/roles/${encodeURIComponent(roleId)}/permissions`,
        { permissionIds },
        context,
      ),
    onSuccess: async (_result, { roleId }) => {
      setDetailRow(undefined);
      setDraft(undefined);
      setToast("权限已保存");
      await queryClient.invalidateQueries({
        queryKey: ["role-permissions", roleId],
      });
    },
  });
  const selectedPermissionIds = draft ?? grants.data ?? [];
  const permissionsReady =
    grants.isSuccess &&
    permissionCatalog.isSuccess &&
    !grants.isFetching &&
    !permissionCatalog.isFetching;

  if (!canReadRoles) {
    return (
      <AccessState
        title="无权查看角色管理"
        message="当前角色缺少 permission.role.read 权限。"
      />
    );
  }

  return (
    <Page
      title="角色管理"
      right={
        canCreateRole ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              saveRole.reset();
              setCreating(true);
            }}
          >
            新建角色
          </button>
        ) : undefined
      }
    >
      <section className="panel">
        {toast ? <SuccessBanner message={toast} /> : null}
        {roles.error ? <ErrorBanner error={roles.error} /> : null}
        <DataTable
          rows={roles.data?.items ?? []}
          loading={roles.isLoading}
          preferredColumns={
            resourceConfigs["/admin/v1/permission/roles"].columns
          }
          onView={(row) => {
            saveGrants.reset();
            setDraft(undefined);
            setDetailRow(row);
          }}
        />
        <PaginationBar
          className="drawer-actions"
          ariaLabel="角色列表分页"
          page={page}
          total={roles.data?.total}
          onPageChange={setPage}
          disablePrev={page === 1 || roles.isFetching}
          disableNext={
            roles.isFetching ||
            roles.data?.hasMore === false ||
            (!roles.data?.hasMore && roles.data?.items.length !== pageSize)
          }
        />
      </section>
      {creating ? (
        <ResourceDrawer
          config={resourceConfigs["/admin/v1/permission/roles"]}
          mode="create"
          saving={saveRole.isPending}
          error={saveRole.error}
          onClose={() => {
            if (!saveRole.isPending) setCreating(false);
          }}
          onSubmit={(values) => saveRole.mutate(values)}
        />
      ) : null}
      {detailRow ? (
        <DrawerFrame
          title={`${String(detailRow.name ?? "角色")}权限`}
          subtitle="授权由服务端按当前角色与操作人范围校验"
          panelClassName="drawer-panel role-permission-drawer"
          closeAriaLabel="关闭角色权限"
          closeDisabled={saveGrants.isPending}
          onClose={() => setDetailRow(undefined)}
        >
          {grants.error || permissionCatalog.error ? (
            <div>
              <ErrorBanner
                error={grants.error ?? permissionCatalog.error}
              />
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  if (grants.isError) void grants.refetch();
                  if (permissionCatalog.isError) {
                    void permissionCatalog.refetch();
                  }
                }}
              >
                重试
              </button>
            </div>
          ) : null}
          {saveGrants.error ? <ErrorBanner error={saveGrants.error} /> : null}
          <div className="permission-option-list">
            {grants.isPending ||
            (canEditGrants && permissionCatalog.isPending) ? (
              <p>正在读取权限…</p>
            ) : null}
            {!canEditGrants && grants.isSuccess ? (
              <p>已分配 {grants.data.length} 项权限。</p>
            ) : null}
            {(permissionCatalog.data ?? []).map((permission) => {
              const permissionId = String(permission.id);
              return (
                <label key={permissionId} className="permission-option">
                  <input
                    type="checkbox"
                    checked={selectedPermissionIds.includes(permissionId)}
                    disabled={
                      !canEditGrants ||
                      !permissionsReady ||
                      saveGrants.isPending
                    }
                    onChange={(event) =>
                      setDraft(
                        event.target.checked
                          ? [
                              ...new Set([
                                ...selectedPermissionIds,
                                permissionId,
                              ]),
                            ]
                          : selectedPermissionIds.filter(
                              (id) => id !== permissionId,
                            ),
                      )
                    }
                  />
                  <span>
                    <strong>
                      {String(permission.name ?? permission.permissionKey)}
                    </strong>
                    <small>{String(permission.permissionKey)}</small>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="drawer-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={saveGrants.isPending}
              onClick={() => setDetailRow(undefined)}
            >
              关闭
            </button>
            {canEditGrants && detailId ? (
              <button
                type="button"
                className="primary-button"
                disabled={!permissionsReady || !draft || saveGrants.isPending}
                onClick={() =>
                  saveGrants.mutate({
                    roleId: detailId,
                    permissionIds: selectedPermissionIds,
                  })
                }
              >
                {saveGrants.isPending ? "保存中" : "保存权限"}
              </button>
            ) : null}
          </div>
        </DrawerFrame>
      ) : null}
    </Page>
  );
}
