import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Building2, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { useState } from 'react';
import {
  getTenantOverview,
  getTenantsSummary,
  listTenantsPage,
  transitionTenantLifecycle,
} from '../../api';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { formatError } from '../../shared/utils/format';
import { TenantRecord } from '../../types/tenancy';
import './tenancy-ios.css';

const PAGE_SIZE = 20;

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function TenantRecoveryPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRead = permissions.can('tenant.read');
  const canUpdate = permissions.can('tenant.update');
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<TenantRecord | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<TenantRecord | null>(null);
  const [notice, setNotice] = useState('');
  const filters = {
    page: String(page),
    pageSize: String(PAGE_SIZE),
    status: 'archived',
    search,
  };
  const tenants = useQuery({
    queryKey: ['tenants', 'recovery', auth.activeContext, filters],
    queryFn: ({ signal }) => listTenantsPage(auth.activeContext, filters, signal),
    enabled: canRead,
  });
  const summary = useQuery({
    queryKey: ['tenants', 'summary', auth.activeContext],
    queryFn: () => getTenantsSummary(auth.activeContext),
    enabled: canRead,
  });
  const overview = useQuery({
    queryKey: ['tenant', selected?.id, 'overview', auth.activeContext],
    queryFn: () => getTenantOverview(selected!.id, auth.activeContext),
    enabled: canRead && Boolean(selected),
  });
  const restore = useMutation({
    mutationFn: ({ tenant, reason }: { tenant: TenantRecord; reason: string }) =>
      transitionTenantLifecycle(
        tenant.id,
        'restore',
        reason,
        auth.activeContext,
      ),
    onSuccess: async (_, variables) => {
      setRestoreTarget(null);
      setSelected(null);
      setNotice(`租户「${variables.tenant.name}」已恢复到可用状态。`);
      await queryClient.invalidateQueries({ queryKey: ['tenants'] });
    },
  });
  const items = (tenants.data?.items ?? []) as unknown as TenantRecord[];

  if (!canRead) {
    return (
      <AccessState
        title="租户回收站"
        message="当前角色缺少 tenant.read 权限。"
      />
    );
  }

  return (
    <div className="tenant-recovery-page tenancy-ios">
      <Page
        title="租户回收站"
        description="查看已归档租户、恢复必要数据，并保留完整生命周期审计记录。"
        right={
          <button
            type="button"
            className="ghost-button"
            disabled={tenants.isFetching}
            onClick={() => void tenants.refetch()}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        }
      >
      {notice ? <SuccessBanner message={notice} /> : null}
      {tenants.isError ? <ErrorBanner error={tenants.error} /> : null}

      <section className="tenant-recovery-summary" aria-label="回收站概览">
        <article>
          <span className="tenant-recovery-icon">
            <ArchiveRestore size={20} />
          </span>
          <div>
            <strong>{summary.data?.archived ?? tenants.data?.total ?? '—'}</strong>
            <span>已归档租户</span>
          </div>
        </article>
        <article>
          <span className="tenant-recovery-icon">
            <Building2 size={20} />
          </span>
          <div>
            <strong>{summary.data?.active ?? '—'}</strong>
            <span>当前可用租户</span>
          </div>
        </article>
        <p>
          恢复会重新启用租户上下文。原成员关系、历史订单和用量记录会保留，恢复后请检查套餐与配额。
        </p>
      </section>

      <form
        className="filter-bar tenant-recovery-filter"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setSearch(searchDraft.trim());
        }}
      >
        <label>
          <span>搜索归档租户</span>
          <input
            value={searchDraft}
            placeholder="租户名称、联系人、邮箱或手机号"
            onChange={(event) => setSearchDraft(event.target.value)}
          />
        </label>
        <div className="filter-actions">
          <button type="submit" className="primary-button">
            <Search size={15} />
            查询
          </button>
          <button
            type="button"
            className="ghost-button"
            onClick={() => {
              setSearchDraft('');
              setSearch('');
              setPage(1);
            }}
          >
            重置
          </button>
        </div>
      </form>

      <section className="panel table-shell">
        <div className="table-header">
          <div>
            <h2>归档记录</h2>
            <p>共 {tenants.data?.total ?? items.length} 个归档租户</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>租户</th>
                <th>联系人</th>
                <th>归档时间</th>
                <th>最后更新</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((tenant) => (
                <tr key={tenant.id}>
                  <td>
                    <button
                      type="button"
                      className="table-link"
                      onClick={() => setSelected(tenant)}
                    >
                      {tenant.name}
                    </button>
                    <small className="table-subline">{tenant.id}</small>
                  </td>
                  <td>
                    <span>{tenant.contactName || '—'}</span>
                    <small className="table-subline">
                      {tenant.email || tenant.phone || '未填写联系方式'}
                    </small>
                  </td>
                  <td>{formatDate(tenant.deletedAt)}</td>
                  <td>{formatDate(tenant.updatedAt)}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="ghost-button compact-button"
                        onClick={() => setSelected(tenant)}
                      >
                        详情
                      </button>
                      {canUpdate ? (
                        <button
                          type="button"
                          className="primary-button compact-button"
                          onClick={() => setRestoreTarget(tenant)}
                        >
                          <RotateCcw size={14} />
                          恢复
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!tenants.isPending && !items.length ? (
          <div className="empty-state">
            <ArchiveRestore size={24} />
            <strong>回收站为空</strong>
            <span>当前没有符合筛选条件的归档租户。</span>
          </div>
        ) : null}
        <PaginationBar
          page={page}
          itemCount={items.length}
          pageSize={PAGE_SIZE}
          pageSizeOptions={[PAGE_SIZE]}
          onPageChange={setPage}
          onPageSizeChange={() => undefined}
          disablePrev={page <= 1}
          disableNext={!tenants.data?.hasMore}
          showCount
        />
      </section>

      {selected ? (
        <DrawerFrame
          title={selected.name}
          subtitle="归档租户详情"
          panelClassName="drawer-panel wide-drawer"
          role="dialog"
          ariaModal
          ariaLabel="归档租户详情"
          onClose={() => setSelected(null)}
        >
          <div className="detail-drawer-body">
            <div className="tenant-recovery-detail-hero">
              <span>已归档</span>
              <strong>{selected.name}</strong>
              <small>{formatDate(selected.deletedAt)}</small>
            </div>
            {overview.isError ? <ErrorBanner error={overview.error} /> : null}
            <dl className="detail-grid">
              <div>
                <dt>租户 ID</dt>
                <dd>
                  <code>{selected.id}</code>
                </dd>
              </div>
              <div>
                <dt>联系人</dt>
                <dd>{selected.contactName || '—'}</dd>
              </div>
              <div>
                <dt>邮箱</dt>
                <dd>{selected.email || '—'}</dd>
              </div>
              <div>
                <dt>手机号</dt>
                <dd>{selected.phone || '—'}</dd>
              </div>
              <div>
                <dt>行业 / 地区</dt>
                <dd>{[selected.industry, selected.region].filter(Boolean).join(' / ') || '—'}</dd>
              </div>
              <div>
                <dt>成员数</dt>
                <dd>{overview.data?.memberCount ?? '—'}</dd>
              </div>
              <div>
                <dt>近期订单</dt>
                <dd>{overview.data?.recentOrdersCount ?? '—'}</dd>
              </div>
              <div>
                <dt>备注</dt>
                <dd>{selected.remark || '—'}</dd>
              </div>
            </dl>
            {canUpdate ? (
              <div className="drawer-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => setRestoreTarget(selected)}
                >
                  <RotateCcw size={15} />
                  恢复租户
                </button>
              </div>
            ) : (
              <p className="field-help">当前角色仅可查看归档租户，缺少 tenant.update 权限。</p>
            )}
          </div>
        </DrawerFrame>
      ) : null}

      <DangerConfirmDialog
        open={canUpdate && Boolean(restoreTarget)}
        title="恢复归档租户"
        description={
          restoreTarget
            ? `将恢复「${restoreTarget.name}」。租户成员会重新获得其原有权限，请确认套餐与配额状态。`
            : ''
        }
        confirmLabel="确认恢复"
        tone="primary"
        requireReason
        reasonLabel="恢复原因"
        reasonPlaceholder="说明恢复原因，操作会写入审计日志"
        pending={restore.isPending}
        error={restore.error}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={(reason) => {
          if (!restoreTarget || !reason) return;
          restore.mutate({ tenant: restoreTarget, reason });
        }}
      />
      {restore.isError ? (
        <span className="sr-only" role="alert">
          {formatError(restore.error)}
        </span>
      ) : null}
      </Page>
    </div>
  );
}
