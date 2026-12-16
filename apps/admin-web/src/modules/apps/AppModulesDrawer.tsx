import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  listAppModules,
  listTenantModules,
  toggleAppModule,
  toggleTenantModule,
} from '../../api';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { PreSaveChecklist, PreSaveCheckItem } from '../../shared/ui/PreSaveChecklist';
import { ActiveContext, ResolvedModuleState } from '../../types';

const disabledReasonLabel: Record<string, string> = {
  profile_disabled: '当前 Profile 禁用',
  app_disabled: '应用级已停用',
  tenant_disabled: '租户级已停用',
  dependency_disabled: '依赖模块未启用',
};

export function ModuleTogglePanel({
  scope,
  appId,
  tenantId,
  context,
}: {
  scope: 'app' | 'tenant';
  appId: string;
  tenantId?: string;
  context?: ActiveContext;
}) {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const canUpdate = permissions.can(
    scope === 'app' ? 'app.update' : 'tenant.update',
  );
  const [draftEnabled, setDraftEnabled] = useState<Record<string, boolean>>({});
  const [savedMsg, setSavedMsg] = useState<string>();

  const query = useQuery({
    queryKey: ['module-registry', scope, appId, tenantId ?? null, context],
    queryFn: () =>
      scope === 'app'
        ? listAppModules(appId, context)
        : listTenantModules(appId, tenantId!, context),
    enabled: Boolean(appId && (scope === 'app' || tenantId)),
  });

  const modules = query.data?.items ?? [];
  const profile = query.data?.profile;
  const currentFlag = (mod: ResolvedModuleState) =>
    scope === 'app' ? mod.appEnabled : mod.tenantEnabled;

  const dirtyEntries = modules.filter(
    (mod) =>
      draftEnabled[mod.id] !== undefined && draftEnabled[mod.id] !== currentFlag(mod),
  );

  const checklistItems: PreSaveCheckItem[] = dirtyEntries.map((mod) => {
    const nextEnabled = draftEnabled[mod.id]!;
    if (!nextEnabled) {
      const enabledDependents = modules.filter(
        (other) =>
          (draftEnabled[other.id] ?? currentFlag(other)) &&
          other.dependencies?.includes(mod.id),
      );
      if (enabledDependents.length) {
        return {
          id: mod.id,
          label: `停用 ${mod.name}`,
          detail: `以下已启用模块依赖它，停用后将一并失效：${enabledDependents.map((d) => d.name).join('、')}`,
          status: 'warn',
        };
      }
      return {
        id: mod.id,
        label: `停用 ${mod.name}`,
        detail: '将隐藏关联菜单并拒绝接口访问，历史数据会保留。',
        status: 'pass',
      };
    }
    const missingDeps = (mod.dependencies ?? []).filter(
      (depId) => !(draftEnabled[depId] ?? modules.find((m) => m.id === depId)?.effectiveEnabled ?? true),
    );
    if (missingDeps.length) {
      return {
        id: mod.id,
        label: `启用 ${mod.name}`,
        detail: `缺少前置依赖模块：${missingDeps.join(', ')}`,
        status: 'block',
      };
    }
    return {
      id: mod.id,
      label: `启用 ${mod.name}`,
      detail: '依赖满足，保存后菜单将立即可用。',
      status: 'pass',
    };
  });
  const hasBlocker = checklistItems.some((item) => item.status === 'block');

  const saveMutation = useMutation({
    mutationFn: async () => {
      for (const mod of dirtyEntries) {
        const nextEnabled = draftEnabled[mod.id]!;
        if (scope === 'app') {
          await toggleAppModule(appId, mod.id, nextEnabled, context);
        } else {
          await toggleTenantModule(appId, tenantId!, mod.id, nextEnabled, context);
        }
      }
    },
    onSuccess: async () => {
      setDraftEnabled({});
      setSavedMsg('模块启停配置已保存，侧栏菜单已同步刷新');
      await queryClient.invalidateQueries({ queryKey: ['module-registry'] });
      await queryClient.invalidateQueries({ queryKey: ['menus'] });
    },
  });

  if (query.isError) return <ErrorBanner error={query.error} />;
  if (query.isLoading) return <div className="empty-state">正在加载模块清单…</div>;

  return (
    <ExplicitSaveSection
      title={
        scope === 'app'
          ? `应用模块开关${profile ? ` (${profile})` : ''}`
          : `租户模块覆盖${profile ? ` (${profile})` : ''}`
      }
      description="切换开关不会静默提交，请确认依赖关系后点击“保存模块配置”。停用模块将隐藏对应菜单并拦截接口（HTTP 403 MODULE_DISABLED）。"
      dirty={dirtyEntries.length > 0}
      saving={saveMutation.isPending}
      disabled={!canUpdate || hasBlocker}
      saveLabel="保存模块配置"
      error={saveMutation.error}
      savedMessage={savedMsg}
      onClearSaved={() => setSavedMsg(undefined)}
      onReset={() => setDraftEnabled({})}
      onSave={() => saveMutation.mutate()}
    >
      {!canUpdate ? (
        <p className="permission-note">
          当前角色缺少 {scope === 'app' ? 'app.update' : 'tenant.update'}{' '}
          权限，模块配置为只读。
        </p>
      ) : null}
      <div className="module-toggle-grid">
        {modules.map((mod) => {
          const checked = draftEnabled[mod.id] ?? currentFlag(mod);
          const locked =
            mod.canDisable === false ||
            !mod.profileEnabled ||
            (scope === 'tenant' && !mod.appEnabled);
          return (
            <div key={mod.id} className="module-toggle-card">
              <div className="module-toggle-head">
                <div>
                  <strong>{mod.name}</strong>
                  <div className="module-toggle-meta">
                    <span>ID: {mod.id}</span>
                    <span>分类: {mod.category}</span>
                  </div>
                </div>
                <label className="checkbox-row" style={{ minHeight: 'auto' }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!canUpdate || locked || saveMutation.isPending}
                    onChange={(event) => {
                      if (!canUpdate) return;
                      setDraftEnabled((prev) => ({
                        ...prev,
                        [mod.id]: event.target.checked,
                      }));
                    }}
                  />
                  <span>{checked ? '启用' : '停用'}</span>
                </label>
              </div>
              {mod.description ? <p className="module-toggle-desc">{mod.description}</p> : null}
              <div className="module-toggle-meta">
                {mod.effectiveEnabled ? (
                  <span className="status-badge badge-success">生效中</span>
                ) : (
                  <span className="status-badge badge-neutral">
                    {(mod.disabledReason && disabledReasonLabel[mod.disabledReason]) || '已停用'}
                  </span>
                )}
                {mod.canDisable === false ? (
                  <span className="status-badge badge-neutral">核心必选</span>
                ) : null}
                {mod.dependencies?.length ? (
                  <span>依赖: {mod.dependencies.join(', ')}</span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {checklistItems.length ? (
        <div style={{ marginTop: 12 }}>
          <PreSaveChecklist
            title="变更影响检查"
            subtitle="保存前校验模块依赖与菜单可见性影响"
            items={checklistItems}
          />
        </div>
      ) : null}
    </ExplicitSaveSection>
  );
}

export function AppModulesDrawer({
  app,
  context,
  onClose,
}: {
  app: Record<string, unknown>;
  context?: ActiveContext;
  onClose(): void;
}) {
  const appId = String(app.id);
  return (
    <DrawerFrame
      title="应用模块配置"
      subtitle={String(app.name ?? appId)}
      panelClassName="drawer-panel wide-drawer"
      onClose={onClose}
    >
      <div className="members-content">
        <ModuleTogglePanel scope="app" appId={appId} context={context} />
      </div>
    </DrawerFrame>
  );
}
