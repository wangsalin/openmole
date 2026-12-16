import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BarChart3,
  FileText,
  Globe2,
  Pencil,
  Power,
  Plus,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  createPublicKnowledgeBase,
  listPublicKnowledgeBases,
  updatePublicKnowledgeBase,
} from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import {
  createPermissionChecker,
  usePermissions,
} from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { formatCell } from '../../shared/utils/format';
import { SessionRole } from '../../types';
import { KnowledgeBaseSummary, RagStatus } from '../../types/rag';
import { PublicKnowledgeDocumentsPanel } from './PublicKnowledgeDocumentsPanel';
import { PublicKnowledgeUsagePanel } from './PublicKnowledgeUsagePanel';
import './publicKnowledge.css';
import './knowledge-ios.css';

const PAGE_SIZE = 12;

const statusLabels: Record<string, string> = {
  active: '已上线',
  inactive: '已下线',
  disabled: '已停用',
  archived: '已归档',
};

function isPlatformSuperAdminRole(role: SessionRole) {
  return (
    role.roleKey === 'platform_super_admin' &&
    role.dataScope === 'platform' &&
    (role.tenantId ?? null) === null
  );
}

function PublicBaseDrawer({
  item,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  item?: KnowledgeBaseSummary;
  saving: boolean;
  error: unknown;
  onClose(): void;
  onSubmit(input: {
    name: string;
    description?: string;
    config?: Record<string, unknown>;
  }): void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [configText, setConfigText] = useState(
    item?.config ? JSON.stringify(item.config, null, 2) : '',
  );
  const [touched, setTouched] = useState(false);
  const [configError, setConfigError] = useState<string>();

  function parseConfig() {
    if (!configText.trim()) return undefined;
    const parsed: unknown = JSON.parse(configText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('CONFIG_OBJECT_REQUIRED');
    }
    return parsed as Record<string, unknown>;
  }

  const nameError =
    name.trim().length === 0 || name.trim().length > 120
      ? '名称需为 1 至 120 个字符。'
      : undefined;
  const descriptionError =
    description.trim().length > 1000
      ? '描述不能超过 1000 个字符。'
      : undefined;

  return (
    <DrawerFrame
      title={item ? '编辑公共知识库' : '新建公共知识库'}
      subtitle="公共知识库对当前 App 内所有租户可见。"
      role="dialog"
      ariaModal
      ariaLabel={item ? '编辑公共知识库' : '新建公共知识库'}
      closeAriaLabel="关闭公共知识库编辑"
      closeDisabled={saving}
      closeAutoFocus
      onEscape={saving ? undefined : onClose}
      onClose={onClose}
    >
      <form
        className="resource-form public-base-form"
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          setConfigError(undefined);
          if (nameError || descriptionError) return;
          try {
            const config = parseConfig();
            onSubmit({
              name: name.trim(),
              description: description.trim() || undefined,
              config,
            });
          } catch (parseError) {
            setConfigError(
              parseError instanceof Error &&
                parseError.message === 'CONFIG_OBJECT_REQUIRED'
                ? '配置必须是 JSON 对象。'
                : '配置 JSON 格式不正确。',
            );
          }
        }}
      >
        <section className="public-base-scope-note">
          <Globe2 size={18} />
          <div>
            <strong>App 级公共资源</strong>
            <span>
              保存后租户可作为共享知识来源使用，租户管理员不能修改公共知识库。
            </span>
          </div>
        </section>
        <label>
          名称 *
          <input
            value={name}
            maxLength={120}
            disabled={saving}
            placeholder="例如：产品帮助中心"
            onChange={(event) => setName(event.target.value)}
            onBlur={() => setTouched(true)}
          />
          {touched && nameError ? (
            <span className="field-error">{nameError}</span>
          ) : null}
        </label>
        <label>
          描述
          <textarea
            rows={4}
            value={description}
            maxLength={1000}
            disabled={saving}
            placeholder="说明知识范围、维护责任和适用场景"
            onChange={(event) => setDescription(event.target.value)}
            onBlur={() => setTouched(true)}
          />
          <span className="field-help">
            {description.length}/1000 个字符
            {touched && descriptionError ? ` · ${descriptionError}` : ''}
          </span>
        </label>
        <label>
          配置 JSON
          <textarea
            className="code-textarea"
            rows={10}
            value={configText}
            disabled={saving}
            placeholder={'{\n  "chunkSize": 1000\n}'}
            onChange={(event) => {
              setConfigText(event.target.value);
              setConfigError(undefined);
            }}
          />
          <span className="field-help">
            可选。仅接受 JSON 对象；RAG 层级参数建议在 RAG 调优页面维护。
          </span>
        </label>
        {configError ? <p className="field-error">{configError}</p> : null}
        {error ? <ErrorBanner error={error} /> : null}
        <div className="drawer-actions">
          <button
            type="submit"
            className="primary-button"
            disabled={saving || Boolean(nameError) || Boolean(descriptionError)}
          >
            {saving ? '保存中…' : item ? '保存修改' : '创建公共知识库'}
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}

export interface PublicKnowledgePageProps {
  allowedPermissionKeys?: ReadonlySet<string>;
  isPlatformSuperAdmin?: boolean;
}

export function PublicKnowledgePage({
  allowedPermissionKeys,
  isPlatformSuperAdmin,
}: PublicKnowledgePageProps = {}) {
  const auth = useAuth();
  const contextPermissions = usePermissions();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [drawer, setDrawer] = useState<{
    mode: 'create' | 'edit';
    item?: KnowledgeBaseSummary;
  }>();
  const [statusTarget, setStatusTarget] = useState<{
    item: KnowledgeBaseSummary;
    status: RagStatus;
  }>();
  const [notice, setNotice] = useState<string>();
  const [selectedBase, setSelectedBase] = useState<{
    item: KnowledgeBaseSummary;
    contextKey: string;
  }>();
  const [workspaceTab, setWorkspaceTab] = useState<
    'documents' | 'analytics'
  >('documents');

  const isSuperAdmin =
    isPlatformSuperAdmin ??
    (contextPermissions.isPlatformSuperAdmin ||
      auth.roles.some((role) => isPlatformSuperAdminRole(role)));
  const effectivePermissions =
    allowedPermissionKeys === undefined && isPlatformSuperAdmin === undefined
      ? contextPermissions
      : createPermissionChecker({
          permissionKeys: allowedPermissionKeys,
          permissionSetProvided: allowedPermissionKeys !== undefined,
          isPlatformSuperAdmin:
            isPlatformSuperAdmin ?? contextPermissions.isPlatformSuperAdmin,
        });
  const hasPermission = (key: string) =>
    isSuperAdmin || effectivePermissions.can(key);
  const canRead = hasPermission('knowledge.public.read');
  const isPlatformStaff = auth.roles.some(
    (role) =>
      (role.dataScope === 'platform' ||
        Boolean(role.roleKey?.startsWith('platform_'))) &&
      (role.tenantId ?? null) === null,
  );
  const isAppScopeRole = auth.roles.some(
    (role) =>
      role.dataScope === 'app' &&
      (role.tenantId ?? null) === null &&
      (!role.appId || role.appId === auth.activeContext?.appId),
  );
  const canManagePublicScope =
    isSuperAdmin ||
    (Boolean(auth.activeContext?.appId) &&
      (isPlatformStaff ||
        (!auth.activeContext?.tenantId && isAppScopeRole)));
  const canUpdate =
    canManagePublicScope && hasPermission('knowledge.public.update');
  const canPublish =
    canManagePublicScope && hasPermission('knowledge.public.publish');
  const canViewAnalytics =
    canRead && hasPermission('knowledge.public.analytics.read');

  const bases = useQuery({
    queryKey: ['public-knowledge-bases', auth.activeContext],
    queryFn: () => listPublicKnowledgeBases(auth.activeContext),
    enabled: canRead,
  });

  useEffect(() => {
    if (!canViewAnalytics && workspaceTab === 'analytics') {
      setWorkspaceTab('documents');
    }
  }, [canViewAnalytics, workspaceTab]);

  const activeContextKey = `${auth.activeContext?.appId ?? ''}:${
    auth.activeContext?.tenantId ?? ''
  }`;
  const activeBase =
    selectedBase && selectedBase.contextKey === activeContextKey
      ? bases.data?.find((item) => item.id === selectedBase.item.id) ??
        selectedBase.item
      : undefined;

  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('zh-CN');
    return (bases.data ?? []).filter((item) => {
      if (status && item.status !== status) return false;
      if (!needle) return true;
      return [item.name, item.description]
        .filter(Boolean)
        .some((value) =>
          String(value).toLocaleLowerCase('zh-CN').includes(needle),
        );
    });
  }, [bases.data, search, status]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rows = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: ['public-knowledge-bases'],
    });
  }

  const save = useMutation({
    mutationFn: (input: {
      name: string;
      description?: string;
      config?: Record<string, unknown>;
    }) =>
      drawer?.mode === 'edit' && drawer.item
        ? updatePublicKnowledgeBase(
            drawer.item.id,
            input,
            auth.activeContext,
          )
        : createPublicKnowledgeBase(input, auth.activeContext),
    onSuccess: async () => {
      const edited = drawer?.mode === 'edit';
      setDrawer(undefined);
      setNotice(edited ? '公共知识库信息已更新' : '公共知识库已创建并上线');
      await refresh();
    },
  });

  const changeStatus = useMutation({
    mutationFn: ({
      item,
      status: nextStatus,
    }: {
      item: KnowledgeBaseSummary;
      status: RagStatus;
    }) =>
      updatePublicKnowledgeBase(
        item.id,
        { status: nextStatus },
        auth.activeContext,
      ),
    onSuccess: async (_result, variables) => {
      setStatusTarget(undefined);
      setNotice(
        variables.status === 'active'
          ? '公共知识库已重新上线'
          : '公共知识库已下线，租户将无法继续新增引用',
      );
      await refresh();
    },
  });

  function openWorkspace(
    base: KnowledgeBaseSummary,
    tab: 'documents' | 'analytics' = 'documents',
  ) {
    setNotice(undefined);
    setSelectedBase({ item: base, contextKey: activeContextKey });
    setWorkspaceTab(tab === 'analytics' && !canViewAnalytics ? 'documents' : tab);
  }

  function closeWorkspace() {
    setSelectedBase(undefined);
    setWorkspaceTab('documents');
  }

  if (!canRead) {
    return (
      <AccessState
        title="公共知识库"
        message="当前账号没有查看公共知识库的权限。"
      />
    );
  }

  const workspaceKey = `${activeBase?.id ?? ''}:${
    auth.activeContext?.appId ?? ''
  }:${auth.activeContext?.tenantId ?? ''}`;

  return (
    <Page
      title="公共知识库"
      description={
        activeBase
          ? '管理当前公共知识库的共享文档、发布版本与命中情况。'
          : '维护当前 App 内所有租户共享的知识来源，并控制上线状态。'
      }
      right={
        !activeBase && canUpdate ? (
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              save.reset();
              setDrawer({ mode: 'create' });
            }}
          >
            <Plus size={16} />
            新建公共知识库
          </button>
        ) : undefined
      }
    >
      {notice ? (
        <div className="success-banner" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(undefined)}>
            关闭
          </button>
        </div>
      ) : null}

      {activeBase ? (
        <>
          <section className="panel public-base-workspace-head">
            <button
              type="button"
              className="ghost-button public-back-button"
              onClick={closeWorkspace}
            >
              <ArrowLeft size={14} />
              返回公共知识库
            </button>
            <div className="public-base-workspace-title">
              <div className="public-base-name">
                <Globe2 size={18} />
                <div>
                  <h2>{activeBase.name}</h2>
                  <span>{activeBase.description || '暂无描述'}</span>
                </div>
              </div>
              <span
                className={`status-badge ${
                  activeBase.status === 'active'
                    ? 'badge-success'
                    : 'badge-neutral'
                }`}
              >
                {statusLabels[activeBase.status ?? ''] ??
                  activeBase.status ??
                  '—'}
              </span>
            </div>
            <div className="public-base-workspace-meta">
              <span>App：{activeBase.appId}</span>
              <span>
                更新时间：
                {formatCell(activeBase.updatedAt ?? activeBase.createdAt)}
              </span>
              <span>
                配置：
                {activeBase.config && Object.keys(activeBase.config).length
                  ? `${Object.keys(activeBase.config).length} 个字段`
                  : '继承默认'}
              </span>
            </div>
          </section>

          <div
            className="knowledge-tabs"
            role="tablist"
            aria-label="公共知识库工作区"
          >
            <button
              type="button"
              role="tab"
              aria-selected={workspaceTab === 'documents'}
              className={workspaceTab === 'documents' ? 'active' : ''}
              onClick={() => setWorkspaceTab('documents')}
            >
              <FileText size={15} />
              文档管理
            </button>
            {canViewAnalytics ? (
              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'analytics'}
                className={workspaceTab === 'analytics' ? 'active' : ''}
                onClick={() => setWorkspaceTab('analytics')}
              >
                <BarChart3 size={15} />
                命中分析
              </button>
            ) : null}
          </div>

          {workspaceTab === 'documents' ? (
            <PublicKnowledgeDocumentsPanel
              key={workspaceKey}
              base={activeBase}
              canUpdate={canUpdate}
              canPublish={canPublish}
              onNotice={setNotice}
            />
          ) : (
            <PublicKnowledgeUsagePanel key={workspaceKey} base={activeBase} />
          )}
        </>
      ) : (
        <>
          {!canUpdate ? (
            <div className="public-knowledge-inline-note">
              当前上下文可查看公共知识库与已发布文档；创建、编辑、上下线和发布操作需要相应管理权限。
            </div>
          ) : null}
          <section className="panel knowledge-filter-panel">
            <div className="knowledge-filter-row">
              <label>
                搜索
                <input
                  value={search}
                  placeholder="名称或描述"
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label>
                状态
                <select
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">全部状态</option>
                  {Object.entries(statusLabels).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="ghost-button"
                disabled={bases.isFetching}
                onClick={() => void bases.refetch()}
              >
                {bases.isFetching ? '刷新中…' : '刷新'}
              </button>
            </div>
          </section>
          {bases.error ? (
            <section className="panel">
              <ErrorBanner error={bases.error} />
            </section>
          ) : null}
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>共享知识来源</h2>
                <p>公共知识库归属于当前 App，不归属于任何单一租户。</p>
              </div>
              <span className="status-badge badge-neutral">
                {filtered.length} 个
              </span>
            </div>
            {bases.isLoading ? (
              <div className="empty-state">正在加载公共知识库…</div>
            ) : rows.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>状态</th>
                      <th>配置</th>
                      <th>更新时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((item) => {
                      const active = item.status === 'active';
                      return (
                        <tr key={item.id}>
                          <td>
                            <div className="public-base-name">
                              <Globe2 size={16} />
                              <div>
                                <strong>{item.name}</strong>
                                <span>{item.description || '暂无描述'}</span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span
                              className={`status-badge ${
                                active ? 'badge-success' : 'badge-neutral'
                              }`}
                            >
                              {statusLabels[item.status ?? ''] ??
                                item.status ??
                                '—'}
                            </span>
                          </td>
                          <td>
                            {item.config && Object.keys(item.config).length
                              ? `${Object.keys(item.config).length} 个字段`
                              : '继承默认'}
                          </td>
                          <td>
                            {formatCell(item.updatedAt ?? item.createdAt)}
                          </td>
                          <td>
                            <div className="public-base-actions">
                              <button
                                type="button"
                                className="ghost-button"
                                onClick={() =>
                                  openWorkspace(item, 'documents')
                                }
                              >
                                <FileText size={14} />
                                文档
                              </button>
                              {canViewAnalytics ? (
                                <button
                                  type="button"
                                  className="ghost-button"
                                  onClick={() =>
                                    openWorkspace(item, 'analytics')
                                  }
                                >
                                  <BarChart3 size={14} />
                                  命中分析
                                </button>
                              ) : null}
                              {canUpdate ? (
                                <button
                                  type="button"
                                  className="ghost-button"
                                  onClick={() => {
                                    save.reset();
                                    setDrawer({ mode: 'edit', item });
                                  }}
                                >
                                  <Pencil size={14} />
                                  编辑
                                </button>
                              ) : null}
                              {canUpdate ? (
                                <button
                                  type="button"
                                  className={
                                    active
                                      ? 'danger-button'
                                      : 'primary-button'
                                  }
                                  onClick={() =>
                                    setStatusTarget({
                                      item,
                                      status: active ? 'inactive' : 'active',
                                    })
                                  }
                                >
                                  <Power size={14} />
                                  {active ? '下线' : '上线'}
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
              <div className="empty-state">
                {bases.data?.length
                  ? '当前筛选条件下没有公共知识库。'
                  : canUpdate
                    ? '还没有公共知识库，可创建第一个共享知识来源。'
                    : '当前 App 还没有可查看的公共知识库。'}
              </div>
            )}
            <PaginationBar
              page={currentPage}
              pageSize={PAGE_SIZE}
              itemCount={rows.length}
              showCount
              disablePrev={currentPage <= 1}
              disableNext={currentPage >= pageCount}
              onPageChange={setPage}
            />
          </section>
        </>
      )}

      {drawer && canUpdate ? (
        <PublicBaseDrawer
          key={drawer.item?.id ?? 'create'}
          item={drawer.item}
          saving={save.isPending}
          error={save.error}
          onClose={() => {
            if (save.isPending) return;
            save.reset();
            setDrawer(undefined);
          }}
          onSubmit={(input) => save.mutate(input)}
        />
      ) : null}
      <DangerConfirmDialog
        open={Boolean(statusTarget) && canUpdate}
        title={
          statusTarget?.status === 'active'
            ? '重新上线公共知识库'
            : '下线公共知识库'
        }
        description={
          statusTarget?.status === 'active'
            ? `确认上线“${statusTarget?.item.name ?? ''}”？租户随后可以将其作为共享知识来源。`
            : `确认下线“${statusTarget?.item.name ?? ''}”？已有引用不会被删除，但新的召回和引用将不再使用该知识库。`
        }
        confirmLabel={
          statusTarget?.status === 'active' ? '确认上线' : '确认下线'
        }
        tone={statusTarget?.status === 'active' ? 'primary' : 'danger'}
        pending={changeStatus.isPending}
        error={changeStatus.error}
        onCancel={() => {
          if (changeStatus.isPending) return;
          changeStatus.reset();
          setStatusTarget(undefined);
        }}
        onConfirm={() => {
          if (statusTarget) changeStatus.mutate(statusTarget);
        }}
      />
    </Page>
  );
}
