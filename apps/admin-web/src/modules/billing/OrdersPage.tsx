import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleDollarSign, Download, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ApiError } from '../../api';
import { exportOrders, listOrders } from '../../api/modules/billing';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DataTable, type DataTableSort } from '../../shared/ui/DataTable';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { tableSortToQuery } from '../../shared/ui/tableViewPreferences';
import { OrderSummary } from '../../types/finance';
import { OrderDetailDrawer } from './OrderDetailDrawer';
import { RechargeCheckoutDrawer } from './RechargeCheckoutDrawer';
import {
  formatOrderDate,
  formatOrderMoney,
  orderStatusLabel,
  orderStatusOptions,
  orderStatusTone,
} from './orderPresentation';
import '../finance/finance-ios.css';

interface OrderFilters {
  status: string;
  tenantId: string;
  from: string;
  to: string;
  search: string;
}

const emptyFilters: OrderFilters = {
  status: '',
  tenantId: '',
  from: '',
  to: '',
  search: '',
};

const ORDER_ALL_COLUMNS = [
  'orderNo',
  'tenantName',
  'productName',
  'amount',
  'status',
  'createdAt',
  'paidAt',
];
const ORDER_PREFERRED_COLUMNS = ORDER_ALL_COLUMNS;
const ORDER_SORTABLE_COLUMNS = [
  'orderNo',
  'amount',
  'status',
  'createdAt',
  'paidAt',
];
const ORDER_COLUMN_LABELS: Record<string, string> = {
  orderNo: '订单号',
  tenantName: '租户',
  productName: '商品',
  amount: '金额',
  status: '状态',
  createdAt: '创建时间',
  paidAt: '支付时间',
};
const ORDER_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  orderStatusOptions.map(({ value, label }) => [value, label]),
);
const ORDER_STATUS_FILTERS = new Set(
  orderStatusOptions.map(({ value }) => value),
);

const filterFields: FieldConfig[] = [
  {
    key: 'search',
    label: '订单号',
    placeholder: '输入完整或部分订单号',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: orderStatusOptions,
  },
  {
    key: 'tenantId',
    label: '租户',
    placeholder: '输入租户 ID',
  },
  {
    key: 'from',
    label: '开始日期',
    type: 'date',
  },
  {
    key: 'to',
    label: '结束日期',
    type: 'date',
  },
];

function toOrderTableRow(order: OrderSummary): Record<string, unknown> {
  const isRecharge = order.kind === 'recharge';
  const productName = isRecharge
    ? `充值 · ${
        order.productSnapshot?.name || order.rechargePackageId || '充值包'
      }`
    : order.plan?.name || order.planId || '未绑定';
  const productDetail = isRecharge
    ? order.productSnapshot
      ? `到账 ${new Intl.NumberFormat('zh-CN').format(
          order.productSnapshot.totalPoints,
        )} 点`
      : order.rechargePackageId || '-'
    : order.planId || '-';

  return {
    id: order.id,
    orderNo: order.orderNo,
    tenantName: order.tenant?.name || order.tenantId || '-',
    tenantId: order.tenantId,
    productName,
    productDetail,
    amount: order.amount,
    currency: order.currency,
    status: order.status,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
  };
}

function renderOrderCell(column: string, row: Record<string, unknown>) {
  if (column === 'orderNo') {
    return (
      <div className="order-primary-cell">
        <strong>{String(row.orderNo || '-')}</strong>
        <small>{String(row.id)}</small>
      </div>
    );
  }
  if (column === 'tenantName') {
    return (
      <div className="order-primary-cell">
        <strong>{String(row.tenantName || '-')}</strong>
        <small>{String(row.tenantId || '-')}</small>
      </div>
    );
  }
  if (column === 'productName') {
    return (
      <div className="order-primary-cell">
        <strong>{String(row.productName || '-')}</strong>
        <small>{String(row.productDetail || '-')}</small>
      </div>
    );
  }
  if (column === 'amount') {
    return (
      <span className="tabular-nums">
        {formatOrderMoney(Number(row.amount ?? 0), String(row.currency || 'CNY'))}
      </span>
    );
  }
  if (column === 'status') {
    const status = String(row.status ?? '');
    return (
      <span className={`status-badge badge-${orderStatusTone(status)}`}>
        {orderStatusLabel(status)}
      </span>
    );
  }
  if (column === 'createdAt' || column === 'paidAt') {
    return formatOrderDate(row[column] as string | null | undefined);
  }
  return undefined;
}

function normalizeOrderFilters(values: Record<string, string>): OrderFilters {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const status = values.status ?? '';
  const rawFrom = values.from ?? '';
  const rawTo = values.to ?? '';
  const from = datePattern.test(rawFrom) ? rawFrom : '';
  const to = datePattern.test(rawTo) ? rawTo : '';
  const invalidRange = Boolean(from && to && from > to);
  return {
    status: ORDER_STATUS_FILTERS.has(status) ? status : '',
    tenantId: values.tenantId ?? '',
    from: invalidRange ? '' : from,
    to: invalidRange ? '' : to,
    search: values.search ?? '',
  };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function OrdersPage({
  title,
  canCreateRecharge = false,
}: {
  title: string;
  canCreateRecharge?: boolean;
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const canReadOrders = permissions.can('billing.order.read');
  const canCreateOrder = permissions.can('billing.order.create');
  const canPayOrder = permissions.can('billing.order.pay');
  const canCreateRechargeOrder =
    canCreateRecharge && canCreateOrder && canPayOrder;
  const [draft, setDraft] = useState<OrderFilters>(emptyFilters);
  const [filters, setFilters] = useState<OrderFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sort, setSort] = useState<DataTableSort>();
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>();
  const [rechargeOpen, setRechargeOpen] = useState(false);
  const [exportMessage, setExportMessage] = useState<string>();
  const rangeInvalid = Boolean(draft.from && draft.to && draft.from > draft.to);
  const query = useQuery({
    queryKey: ['billing', 'orders', activeContext, filters, sort, page, pageSize],
    queryFn: ({ signal }) =>
      listOrders(
        {
          ...filters,
          ...tableSortToQuery(sort),
          page,
          pageSize,
        },
        activeContext,
        signal,
      ),
    enabled: canReadOrders,
    staleTime: 30_000,
  });
  const tableRows = useMemo(
    () => (query.data?.items ?? []).map(toOrderTableRow),
    [query.data?.items],
  );
  const exportMutation = useMutation({
    mutationFn: () => exportOrders(filters, activeContext),
    onMutate: () => {
      setExportMessage(undefined);
    },
    onSuccess: ({ blob, filename }) => {
      triggerDownload(blob, filename);
      setExportMessage(`CSV 已开始下载：${filename}`);
    },
  });

  if (!canReadOrders) {
    return (
      <AccessState
        title="无权查看订单流水"
        message="当前角色缺少 billing.order.read 权限。"
      />
    );
  }

  if (query.error instanceof ApiError && query.error.status === 403) {
    return (
      <AccessState
        title="无权查看订单流水"
        message="当前角色缺少 billing.order.read 权限。"
      />
    );
  }

  function applyFilters() {
    if (rangeInvalid) return;
    setFilters({
      status: draft.status,
      tenantId: draft.tenantId.trim(),
      from: draft.from,
      to: draft.to,
      search: draft.search.trim(),
    });
    setPage(1);
    setSelectedOrderIds([]);
    setSelectedOrderId(undefined);
    setExportMessage(undefined);
  }

  function resetFilters() {
    setDraft(emptyFilters);
    setFilters(emptyFilters);
    setPage(1);
    setSelectedOrderIds([]);
    setSelectedOrderId(undefined);
    setExportMessage(undefined);
    exportMutation.reset();
  }

  return (
    <div className="finance-page finance-ios orders-page">
      <Page
      title={title}
      description="跨租户核对订单、支付交易与履约时间线"
      right={
        <div className="page-actions orders-page-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => exportMutation.mutate()}
            disabled={exportMutation.isPending || rangeInvalid}
          >
            <Download size={15} />
            {exportMutation.isPending ? '导出中…' : '导出筛选结果'}
          </button>
          {canCreateRechargeOrder ? (
            <button
              type="button"
              className="primary-button"
              disabled={!activeContext?.tenantId}
              title={
                activeContext?.tenantId
                  ? '为当前租户创建充值订单'
                  : '请先切换到具体租户'
              }
              onClick={() => setRechargeOpen(true)}
            >
              <CircleDollarSign size={15} />
              创建充值订单
            </button>
          ) : null}
        </div>
      }
    >
      {exportMessage ? (
        <SuccessBanner message={exportMessage} onClose={() => setExportMessage(undefined)} />
      ) : null}
      {exportMutation.error ? <ErrorBanner error={exportMutation.error} /> : null}

      <section className="panel orders-workbench" aria-label="订单流水工作台">
        <FilterBar
          fields={filterFields}
          values={{ ...draft }}
          onChange={(values) =>
            setDraft({
              status: values.status ?? '',
              tenantId: values.tenantId ?? '',
              from: values.from ?? '',
              to: values.to ?? '',
              search: values.search ?? '',
            })
          }
          onApply={applyFilters}
          onReset={resetFilters}
          invalid={rangeInvalid}
        />
        {rangeInvalid ? (
          <div className="error-banner" role="alert">
            结束日期不能早于开始日期。
          </div>
        ) : null}

        <div className="orders-list-heading">
          <div>
            <strong>订单流水</strong>
            <span>
              {query.data
                ? `共 ${new Intl.NumberFormat('zh-CN').format(query.data.total)} 条`
                : '正在读取订单'}
            </span>
          </div>
          <span>
            {Object.values(filters).some(Boolean) ? '已应用筛选条件' : '全部订单'}
          </span>
        </div>

        {query.isError ? (
          <div className="query-error orders-query-error" role="alert">
            <ErrorBanner error={query.error} />
            <button
              type="button"
              className="ghost-button"
              onClick={() => void query.refetch()}
            >
              重试
            </button>
          </div>
        ) : (
          <DataTable
            rows={tableRows}
            loading={query.isPending}
            tableId="orders"
            allColumns={ORDER_ALL_COLUMNS}
            preferredColumns={ORDER_PREFERRED_COLUMNS}
            sortableColumns={ORDER_SORTABLE_COLUMNS}
            serverSort={sort}
            onServerSortChange={(nextSort) => {
              setSort(nextSort);
              setPage(1);
              setSelectedOrderIds([]);
            }}
            selectable
            selectedRowIds={selectedOrderIds}
            onSelectionChange={setSelectedOrderIds}
            filterSnapshot={{
              status: filters.status,
              tenantId: filters.tenantId,
              from: filters.from,
              to: filters.to,
              search: filters.search,
            }}
            onApplySavedView={(view) => {
              const nextFilters = normalizeOrderFilters(view.filters);
              setDraft(nextFilters);
              setFilters(nextFilters);
              setPage(1);
              setSelectedOrderIds([]);
            }}
            renderCell={renderOrderCell}
            columnLabelsOverride={ORDER_COLUMN_LABELS}
            statusLabels={ORDER_STATUS_LABELS}
            exportFilename="orders"
            tableClassName="orders-table"
            tableWrapperClassName="orders-table-wrap"
            emptyTitle="没有符合条件的订单"
            emptyDescription="可调整状态、租户或日期筛选后重新查询。"
            onView={(row) => setSelectedOrderId(String(row.id))}
            viewLabel="查看详情"
          />
        )}

        <PaginationBar
          page={page}
          itemCount={query.data?.items.length}
          showCount={query.isSuccess}
          pageSize={pageSize}
          pageSizeOptions={[20, 50, 100]}
          onPageChange={(nextPage) => {
            setPage(nextPage);
            setSelectedOrderIds([]);
          }}
          onPageSizeChange={(nextPageSize) => {
            setPageSize(nextPageSize);
            setPage(1);
            setSelectedOrderIds([]);
          }}
          disablePrev={page === 1 || query.isFetching}
          disableNext={
            query.isFetching ||
            !query.data?.hasMore ||
            query.data.items.length === 0
          }
          ariaLabel="订单分页"
        />
      </section>

      {selectedOrderId ? (
        <OrderDetailDrawer
          orderId={selectedOrderId}
          onClose={() => setSelectedOrderId(undefined)}
        />
      ) : null}
      {rechargeOpen && canCreateRechargeOrder ? (
        <RechargeCheckoutDrawer onClose={() => setRechargeOpen(false)} />
      ) : null}
      </Page>
    </div>
  );
}
