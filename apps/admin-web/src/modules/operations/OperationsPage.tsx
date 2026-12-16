import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { listResourcePage } from "../../api";
import { exportAuditLogs } from "../../api/modules/audit";
import { useAuth } from "../../AuthContext";
import { FieldConfig, operationsConfigs } from "../../shared/config/resources";
import { usePermissions } from "../../shared/permissions/PermissionContext";
import { AccessState } from "../../shared/ui/AccessState";
import {
  DataTable,
  type DataTableSort,
} from "../../shared/ui/DataTable";
import { DetailDrawer } from "../../shared/ui/DetailDrawer";
import { ErrorBanner } from "../../shared/ui/ErrorBanner";
import { FilterBar } from "../../shared/ui/FilterBar";
import { Page } from "../../shared/ui/Page";
import { PaginationBar } from "../../shared/ui/PaginationBar";
import { SuccessBanner } from "../../shared/ui/SuccessBanner";
import { AuditDetailDrawer } from "./AuditDetailDrawer";

export function OperationsPage({
  title,
  endpoint,
}: {
  title: string;
  endpoint: string;
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const config = operationsConfigs[endpoint];
  const requiredPermission =
    endpoint === "/admin/v1/audit-logs"
      ? "system.audit.read"
      : endpoint === "/admin/v1/tasks"
        ? "task.read"
        : endpoint === "/admin/v1/orders"
          ? "billing.order.read"
          : endpoint === "/admin/v1/subscriptions"
            ? "billing.subscription.read"
            : "";
  const canRead =
    !requiredPermission || permissions.can(requiredPermission);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sort, setSort] = useState<DataTableSort>();
  const [detailRow, setDetailRow] = useState<Record<string, unknown>>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>();
  const [exportNotice, setExportNotice] = useState<string>();
  const isAudit = endpoint === "/admin/v1/audit-logs";
  const canExportAudit = isAudit && permissions.can("system.audit.read");
  const fields: FieldConfig[] = config.statuses
    ? [
        {
          key: "status",
          label: "状态",
          type: "select",
          options: Object.entries(config.statuses).map(([value, label]) => ({
            value,
            label,
          })),
        },
        ...config.filters,
      ]
    : config.filters;

  const paging = (pageNumber: number) => ({
    queryKey: [
      "operations",
      endpoint,
      activeContext,
      filters,
      pageNumber,
      pageSize,
      sort,
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listResourcePage<Record<string, unknown>>(
        endpoint,
        activeContext,
        {
          ...filters,
          appId: activeContext?.appId ?? "",
          tenantId: activeContext?.tenantId ?? "",
          page: String(pageNumber),
          pageSize: String(pageSize),
          sortBy: sort?.column ?? "",
          sortOrder:
            sort?.direction === "ascending"
              ? "asc"
              : sort?.direction === "descending"
                ? "desc"
                : "",
        },
        signal,
      ),
    staleTime: 30_000,
  });
  const records = useQuery({
    ...paging(page),
    enabled: canRead,
  });
  const next = useQuery({
    ...paging(page + 1),
    enabled:
      canRead &&
      records.isSuccess &&
      (records.data.hasMore ?? records.data.items.length === pageSize),
    retry: false,
  });

  if (!canRead) {
    return (
      <AccessState
        title={title}
        message={`当前角色缺少 ${requiredPermission} 权限。`}
      />
    );
  }
  const rangeInvalid = Boolean(draft.from && draft.to && draft.from > draft.to);

  function applyFilters() {
    if (rangeInvalid) return;
    const values = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [
        key,
        value && (key === "from" || key === "to")
          ? new Date(value).toISOString()
          : value.trim(),
      ]),
    );
    setFilters(values);
    setPage(1);
    setDetailRow(undefined);
  }

  function resetFilters() {
    setDraft({});
    setFilters({});
    setPage(1);
    setDetailRow(undefined);
  }

  function refresh() {
    void records.refetch();
    if (next.data || next.isError) void next.refetch();
  }

  async function exportAuditCsv() {
    if (!isAudit || exporting) return;
    setExporting(true);
    setExportError(undefined);
    setExportNotice(undefined);
    try {
      const result = await exportAuditLogs(
        {
          ...filters,
          appId: activeContext?.appId ?? "",
          tenantId: activeContext?.tenantId ?? "",
          sortBy: sort?.column ?? "",
          sortOrder:
            sort?.direction === "ascending"
              ? "asc"
              : sort?.direction === "descending"
                ? "desc"
                : "",
          limit: 5000,
        },
        activeContext,
      );
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportNotice("已按当前筛选条件导出最近最多 5000 条审计日志。");
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(false);
    }
  }

  return (
    <Page
      title={title}
      right={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canExportAudit ? (
            <button
              type="button"
              className="secondary-button"
              disabled={exporting}
              onClick={() => void exportAuditCsv()}
            >
              <Download size={15} />
              {exporting ? "导出中…" : "导出 CSV"}
            </button>
          ) : null}
          <button
            type="button"
            className="secondary-button"
            disabled={records.isFetching}
            onClick={refresh}
          >
            刷新
          </button>
        </div>
      }
    >
      {exportError ? (
        <ErrorBanner error={exportError} />
      ) : null}
      {exportNotice ? (
        <SuccessBanner
          message={exportNotice}
          onClose={() => setExportNotice(undefined)}
        />
      ) : null}
      <section className="panel" aria-label={`${title}列表`}>
        <FilterBar
          fields={fields}
          values={draft}
          onChange={setDraft}
          onApply={applyFilters}
          onReset={resetFilters}
          invalid={rangeInvalid}
        />
        {rangeInvalid ? (
          <div className="error-banner" role="alert">
            结束时间须晚于或等于开始时间。
          </div>
        ) : null}
        {records.isError ? (
          <div className="query-error" role="alert">
            <ErrorBanner error={records.error} />
            <button type="button" className="ghost-button" onClick={refresh}>
              重试
            </button>
          </div>
        ) : (
          <DataTable
            rows={records.data?.items ?? []}
            loading={records.isPending}
            preferredColumns={
              isAudit
                ? [
                    ...config.columns,
                    ...["ip"].filter(
                      (column) => !config.columns.includes(column),
                    ),
                  ]
                : config.columns
            }
            allColumns={
              isAudit
                ? [
                    ...config.columns,
                    ...["ip", "userAgent"].filter(
                      (column) => !config.columns.includes(column),
                    ),
                  ]
                : undefined
            }
            onView={setDetailRow}
            serverSort={sort}
            onServerSortChange={(nextSort) => {
              setSort(nextSort);
              setPage(1);
            }}
            statusLabels={config.statuses}
          />
        )}
        <PaginationBar
          page={page}
          itemCount={records.data?.items.length}
          total={records.data?.total}
          showCount={records.isSuccess}
          pageSize={pageSize}
          pageSizeOptions={[20, 50, 100]}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          disablePrev={page === 1 || records.isFetching}
          disableNext={
            records.isFetching ||
            next.isFetching ||
            records.data?.hasMore === false ||
            (!records.data?.hasMore &&
              records.data?.items.length !== pageSize) ||
            (next.isSuccess && next.data.items.length === 0)
          }
        />
      </section>
      {detailRow && isAudit ? (
        <AuditDetailDrawer
          row={detailRow}
          onClose={() => setDetailRow(undefined)}
        />
      ) : detailRow ? (
        <DetailDrawer
          row={detailRow}
          title={`${title}详情`}
          onClose={() => setDetailRow(undefined)}
          statusLabels={config.statuses}
        />
      ) : null}
    </Page>
  );
}
