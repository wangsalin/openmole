export const orderStatusOptions = [
  { value: 'pending', label: '待支付' },
  { value: 'paid', label: '已支付' },
  { value: 'failed', label: '支付失败' },
  { value: 'refunded', label: '已退款' },
  { value: 'cancelled', label: '已取消' },
];

const orderStatusLabels = Object.fromEntries(
  orderStatusOptions.map(({ value, label }) => [value, label]),
);

const paymentStatusLabels: Record<string, string> = {
  pending: '处理中',
  succeeded: '成功',
  failed: '失败',
  refunded: '已退款',
};

export function orderStatusLabel(status: string) {
  return orderStatusLabels[status] ?? status;
}

export function paymentStatusLabel(status: string) {
  return paymentStatusLabels[status] ?? status;
}

export function orderStatusTone(status: string) {
  if (status === 'paid') return 'success';
  if (status === 'pending') return 'warning';
  if (status === 'refunded' || status === 'failed') return 'danger';
  return 'neutral';
}

export function formatOrderMoney(value: number, currency: string) {
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function formatOrderDate(value?: string | null) {
  if (!value) return '-';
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
