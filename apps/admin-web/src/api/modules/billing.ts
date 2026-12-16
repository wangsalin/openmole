import { ActiveContext } from '../../types';
import {
  FinanceAlert,
  FinanceAvailability,
  FinancePeriod,
  FinanceSummary,
  FinanceTrendPoint,
  OrderDetail,
  OrderExportResult,
  OrderListQuery,
  OrderListResponse,
  OrderSummary,
  OrderTimelineEvent,
  OrderTransaction,
} from '../../types/finance';
import { RechargeProductSnapshot, RechargeRefundClaim } from '../../types/recharge-checkout';
import { apiDownload, apiRequest } from '../../api';

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function firstValue(...values: unknown[]) {
  return values.find((value) => value !== undefined && value !== null);
}

function firstNumber(...values: unknown[]): number | null {
  const value = firstValue(...values);
  if (value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstString(...values: unknown[]): string | undefined {
  const value = firstValue(...values);
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function availability(
  value: unknown,
  fallbackReason: string,
): { available: FinanceAvailability; amount: number | null } {
  const record = asRecord(value);
  const amount = firstNumber(record.amount, record.value, value);
  const explicitAvailability =
    typeof record.available === 'boolean' ? record.available : amount !== null;
  const reason =
    firstString(record.reason, record.message) ??
    (explicitAvailability ? undefined : fallbackReason);
  return {
    available: { available: explicitAvailability, reason },
    amount,
  };
}

function normalizeTrends(value: unknown): FinanceTrendPoint[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const point = asRecord(item);
      const date = firstString(point.date, point.day, point.period);
      if (!date) return null;
      return {
        date,
        revenue:
          firstNumber(
            point.revenue,
            point.paidRevenue,
            point.income,
            point.paidAmount,
          ) ?? 0,
        refunds:
          firstNumber(point.refunds, point.refundAmount, point.refundedAmount) ?? 0,
        orders:
          firstNumber(point.orders, point.orderCount, point.count) ?? 0,
      };
    })
    .filter((point): point is FinanceTrendPoint => point !== null);
}

function normalizeAlerts(value: unknown): FinanceAlert[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      const alert = asRecord(item);
      const title = firstString(alert.title, alert.label);
      if (!title) return null;
      const rawSeverity = firstString(alert.severity, alert.level);
      const severity =
        rawSeverity === 'danger' || rawSeverity === 'critical'
          ? 'danger'
          : rawSeverity === 'warning'
            ? 'warning'
            : 'info';
      const href = firstString(alert.href, alert.path);
      return {
        id: firstString(alert.id, alert.key) ?? `finance-alert-${index}`,
        severity,
        title,
        description: firstString(alert.description, alert.message) ?? '',
        ...(href ? { href } : {}),
      } satisfies FinanceAlert;
    })
    .filter((alert): alert is FinanceAlert => alert !== null);
}

function normalizeFinanceSummary(
  raw: unknown,
  requestedPeriod: FinancePeriod,
): FinanceSummary {
  const root = asRecord(raw);
  const kpis = asRecord(root.kpis);
  const cash = asRecord(root.cash);
  const totals = asRecord(cash.orderCountsByStatus);
  const period = asRecord(root.period);
  const subscriptions = asRecord(root.subscriptions);
  const currencyRows = Array.isArray(cash.byCurrency)
    ? cash.byCurrency.map(asRecord)
    : [];
  const byCurrency =
    currencyRows.find((row) => row.currency === root.currency) ??
    currencyRows[0] ??
    {};
  const usage = asRecord(root.usage);
  const rawAvailability = asRecord(root.availability);
  const aiCost = availability(
    firstValue(
      root.aiCost,
      kpis.aiCost,
      rawAvailability.aiCost,
      usage.costAmount,
    ),
    '后端未返回 AI 成本数据',
  );
  const paidRevenue = firstNumber(
    kpis.paidRevenue,
    kpis.revenue,
    byCurrency.paidAmount,
    totals.paid,
    root.paidRevenue,
  );
  const grossProfit = availability(
    firstValue(
      root.grossProfit,
      kpis.grossProfit,
      rawAvailability.grossProfit,
      paidRevenue !== null && aiCost.amount !== null
        ? paidRevenue - aiCost.amount
        : undefined,
    ),
    '后端未返回毛利数据',
  );
  const dailyTrend = Array.isArray(root.dailyTrend) ? root.dailyTrend : [];
  const selectedCurrency =
    firstString(root.currency, byCurrency.currency) ?? 'CNY';
  const trends = dailyTrend.length
    ? dailyTrend.flatMap((entry) => {
        const day = asRecord(entry);
        const date = firstString(day.date);
        if (!date) return [];
        const currencies = Array.isArray(day.byCurrency)
          ? day.byCurrency.map(asRecord)
          : [];
        const currency =
          currencies.find((item) => item.currency === selectedCurrency) ??
          currencies[0] ??
          {};
        return [{
          date,
          revenue: firstNumber(currency.revenueAmount) ?? 0,
          refunds: firstNumber(currency.refundAmount) ?? 0,
          orders: firstNumber(currency.orderCount, day.orderCount) ?? 0,
        }];
      })
    : normalizeTrends(
        firstValue(root.trends, root.dailyTrends, root.daily, root.timeline),
      );

  return {
    from:
      firstString(root.from, period.from, requestedPeriod.from) ??
      requestedPeriod.from,
    to:
      firstString(root.to, period.to, requestedPeriod.to) ??
      requestedPeriod.to,
    currency:
      selectedCurrency,
    kpis: {
      paidRevenue,
      pendingAmount: firstNumber(
        kpis.pendingAmount,
        kpis.pending,
        byCurrency.pendingAmount,
        totals.pending,
        root.pendingAmount,
      ),
      refundAmount: firstNumber(
        kpis.refundAmount,
        kpis.refunded,
        byCurrency.refundedAmount,
        totals.refunded,
        root.refundAmount,
      ),
      activeSubscriptions: firstNumber(
        kpis.activeSubscriptions,
        subscriptions.activeCount,
        root.activeSubscriptions,
      ),
      expiring7d: firstNumber(
        kpis.expiring7d,
        subscriptions.expiring7dCount,
        root.expiring7d,
      ),
      aiCost: aiCost.amount,
      grossProfit: grossProfit.amount,
      grossMarginPercent: firstNumber(
        kpis.grossMarginPercent,
        kpis.grossMargin,
        root.grossMarginPercent,
        root.grossMargin,
        paidRevenue !== null &&
          paidRevenue > 0 &&
          grossProfit.amount !== null
          ? Math.round((grossProfit.amount / paidRevenue) * 10000) / 100
          : undefined,
      ),
    },
    trends,
    alerts: normalizeAlerts(firstValue(root.alerts, root.attention)),
    availability: {
      aiCost: aiCost.available,
      grossProfit: grossProfit.available,
    },
  };
}

function normalizeOrderSummary(value: unknown): OrderSummary {
  const order = asRecord(value);
  const tenantValue = asRecord(order.tenant);
  const planValue = asRecord(order.plan);
  const tenantId = firstString(order.tenantId, tenantValue.id) ?? '';
  const planId = firstString(order.planId, planValue.id) ?? null;
  const kind = firstString(order.kind) === 'recharge' ? 'recharge' : 'plan';
  const snapshotRecord = asRecord(order.productSnapshot);
  const snapshotTotal = firstNumber(snapshotRecord.totalPoints);
  const snapshotBase = firstNumber(snapshotRecord.basePoints);
  const snapshotGift = firstNumber(snapshotRecord.giftPoints);
  const productSnapshot: RechargeProductSnapshot | null =
    kind === 'recharge' &&
    firstString(snapshotRecord.packageId) &&
    firstString(snapshotRecord.name) &&
    snapshotBase !== null &&
    snapshotGift !== null &&
    snapshotTotal !== null
      ? {
          version: 1,
          packageId: firstString(snapshotRecord.packageId) ?? '',
          name: firstString(snapshotRecord.name) ?? '',
          amount: firstString(snapshotRecord.amount) ?? '0.00',
          currency: firstString(snapshotRecord.currency) ?? 'CNY',
          basePoints: snapshotBase,
          giftRate: firstNumber(snapshotRecord.giftRate) ?? 0,
          giftPoints: snapshotGift,
          totalPoints: snapshotTotal,
          capturedAt: firstString(snapshotRecord.capturedAt) ?? '',
        }
      : null;
  return {
    id: firstString(order.id) ?? '',
    orderNo: firstString(order.orderNo, order.number) ?? '',
    appId: firstString(order.appId) ?? '',
    tenantId,
    kind,
    planId,
    rechargePackageId: firstString(order.rechargePackageId) ?? null,
    productSnapshot,
    amount: firstNumber(order.amount, order.totalAmount) ?? 0,
    currency: firstString(order.currency) ?? 'CNY',
    status: firstString(order.status) ?? 'pending',
    paidAt: firstString(order.paidAt) ?? null,
    paymentExpiresAt: firstString(order.paymentExpiresAt) ?? null,
    cancelledAt: firstString(order.cancelledAt) ?? null,
    createdBy: firstString(order.createdBy) ?? null,
    createdAt: firstString(order.createdAt) ?? '',
    updatedAt: firstString(order.updatedAt) ?? null,
    tenant:
      tenantId || firstString(tenantValue.name)
        ? {
            id: tenantId,
            name: firstString(tenantValue.name, order.tenantName),
          }
        : null,
    plan:
      planId || firstString(planValue.name)
        ? {
            id: planId ?? '',
            name: firstString(planValue.name, order.planName),
          }
        : null,
  };
}

function normalizeTransaction(value: unknown, index: number): OrderTransaction {
  const transaction = asRecord(value);
  return {
    id: firstString(transaction.id) ?? `transaction-${index}`,
    provider: firstString(transaction.provider),
    providerTradeNo: firstString(transaction.providerTradeNo) ?? null,
    amount: firstNumber(transaction.amount) ?? 0,
    status: firstString(transaction.status) ?? 'pending',
    createdAt: firstString(transaction.createdAt) ?? '',
    updatedAt: firstString(transaction.updatedAt) ?? null,
  };
}

function normalizeTimelineEvent(
  value: unknown,
  index: number,
): OrderTimelineEvent | null {
  const event = asRecord(value);
  const occurredAt = firstString(event.occurredAt, event.createdAt, event.at);
  const title = firstString(event.title, event.label, event.event);
  if (!occurredAt || !title) return null;
  return {
    id: firstString(event.id) ?? `timeline-${index}`,
    title,
    description: firstString(event.description, event.message),
    status: firstString(event.status),
    occurredAt,
  };
}

function deriveTimeline(
  order: OrderSummary,
  transactions: OrderTransaction[],
): OrderTimelineEvent[] {
  const events: OrderTimelineEvent[] = [];
  if (order.createdAt) {
    events.push({
      id: 'order-created',
      title: '订单创建',
      description: order.createdBy ? `创建人 ${order.createdBy}` : undefined,
      status: 'pending',
      occurredAt: order.createdAt,
    });
  }
  for (const transaction of transactions) {
    events.push({
      id: `transaction-${transaction.id}`,
      title: '支付交易更新',
      description: transaction.provider
        ? `${transaction.provider} · ${transaction.status}`
        : transaction.status,
      status: transaction.status,
      occurredAt: transaction.createdAt,
    });
  }
  if (order.paidAt) {
    events.push({
      id: 'order-paid',
      title: '支付完成',
      status: 'paid',
      occurredAt: order.paidAt,
    });
  }
  if (
    order.updatedAt &&
    order.updatedAt !== order.createdAt &&
    order.updatedAt !== order.paidAt
  ) {
    events.push({
      id: 'order-updated',
      title: '订单状态更新',
      description: order.status,
      status: order.status,
      occurredAt: order.updatedAt,
    });
  }
  return events
    .filter((event) => Boolean(event.occurredAt))
    .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt));
}

function normalizeOrderDetail(raw: unknown): OrderDetail {
  const wrapper = asRecord(raw);
  const orderRecord = asRecord(firstValue(wrapper.order, raw));
  const order = normalizeOrderSummary(orderRecord);
  const transactionsValue = firstValue(
    wrapper.transactions,
    wrapper.paymentTransactions,
    orderRecord.transactions,
    orderRecord.paymentTransactions,
  );
  const transactions = Array.isArray(transactionsValue)
    ? transactionsValue.map(normalizeTransaction)
    : [];
  const timelineValue = firstValue(wrapper.timeline, orderRecord.timeline);
  const timeline = Array.isArray(timelineValue)
    ? timelineValue
        .map(normalizeTimelineEvent)
        .filter((event): event is OrderTimelineEvent => event !== null)
    : deriveTimeline(order, transactions);
  const claimValue = asRecord(
    firstValue(
      wrapper.rechargeRefundClaim,
      orderRecord.rechargeRefundClaim,
    ),
  );
  const requestedPoints = firstNumber(claimValue.requestedPoints);
  const recoveredPoints = firstNumber(claimValue.recoveredPoints);
  const outstandingPoints = firstNumber(claimValue.outstandingPoints);
  const rechargeRefundClaim: RechargeRefundClaim | null =
    firstString(claimValue.id) &&
    requestedPoints !== null &&
    recoveredPoints !== null &&
    outstandingPoints !== null
      ? {
          id: firstString(claimValue.id) ?? '',
          orderId: firstString(claimValue.orderId, order.id) ?? order.id,
          requestedPoints,
          recoveredPoints,
          outstandingPoints,
          status:
            firstString(claimValue.status) === 'settled'
              ? 'settled'
              : 'pending',
          settledAt: firstString(claimValue.settledAt) ?? null,
          createdAt: firstString(claimValue.createdAt) ?? '',
          updatedAt: firstString(claimValue.updatedAt) ?? '',
        }
      : null;

  return {
    ...order,
    transactions,
    timeline: timeline.length ? timeline : deriveTimeline(order, transactions),
    rechargeRefundClaim,
  };
}

function dateBoundary(value: string | undefined, endOfDay: boolean) {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}`).toISOString();
}

function orderParams(
  query: Omit<OrderListQuery, 'page' | 'pageSize'>,
) {
  const params = new URLSearchParams();
  const from = dateBoundary(query.from, false);
  const to = dateBoundary(query.to, true);
  if (query.status) params.set('status', query.status);
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.tenantId?.trim()) params.set('tenantId', query.tenantId.trim());
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (query.sortBy?.trim()) params.set('sortBy', query.sortBy.trim());
  if (query.sortOrder) params.set('sortOrder', query.sortOrder);
  return params;
}

export async function getFinanceSummary(
  period: FinancePeriod,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ from: period.from, to: period.to });
  if (context?.appId) params.set('appId', context.appId);
  if (context?.tenantId) params.set('tenantId', context.tenantId);
  const raw = await apiRequest<unknown>(
    `/admin/v1/billing/summary?${params.toString()}`,
    { context, signal },
  );
  return normalizeFinanceSummary(raw, period);
}

export async function listOrders(
  query: OrderListQuery,
  context?: ActiveContext,
  signal?: AbortSignal,
): Promise<OrderListResponse> {
  const params = orderParams(query);
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  const raw = await apiRequest<unknown>(`/admin/v1/orders?${params.toString()}`, {
    context,
    signal,
  });

  if (Array.isArray(raw)) {
    const items = raw.map(normalizeOrderSummary);
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total: (query.page - 1) * query.pageSize + items.length,
      hasMore: items.length === query.pageSize,
    };
  }

  const response = asRecord(raw);
  const items = Array.isArray(response.items)
    ? response.items.map(normalizeOrderSummary)
    : [];
  const total = firstNumber(response.total) ?? (query.page - 1) * query.pageSize + items.length;
  return {
    items,
    page: firstNumber(response.page) ?? query.page,
    pageSize: firstNumber(response.pageSize) ?? query.pageSize,
    total,
    hasMore:
      typeof response.hasMore === 'boolean'
        ? response.hasMore
        : query.page * query.pageSize < total,
  };
}

export async function getOrder(
  orderId: string,
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  const raw = await apiRequest<unknown>(`/admin/v1/orders/${encodeURIComponent(orderId)}`, {
    context,
    signal,
  });
  return normalizeOrderDetail(raw);
}

function filenameFromDisposition(disposition?: string) {
  if (!disposition) return undefined;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim());
    } catch {
      return encoded.trim();
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1]?.trim();
}

export async function exportOrders(
  query: Omit<OrderListQuery, 'page' | 'pageSize'>,
  context?: ActiveContext,
): Promise<OrderExportResult> {
  const params = orderParams(query);
  const suffix = params.size ? `?${params.toString()}` : '';
  const result = await apiDownload(`/admin/v1/orders/export${suffix}`, { context });
  return {
    blob: result.blob,
    filename:
      filenameFromDisposition(result.filename) ??
      `orders-${new Date().toISOString().slice(0, 10)}.csv`,
  };
}
