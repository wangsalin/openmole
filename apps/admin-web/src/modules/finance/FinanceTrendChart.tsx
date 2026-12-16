import { useId } from 'react';
import { FinanceTrendPoint } from '../../types/finance';

type TrendKey = 'revenue' | 'refunds' | 'orders';

function compactNumber(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

function shortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function TrendLine({
  points,
  trendKey,
  label,
  tone,
  formatValue,
}: {
  points: FinanceTrendPoint[];
  trendKey: TrendKey;
  label: string;
  tone: 'revenue' | 'refunds' | 'orders';
  formatValue(value: number): string;
}) {
  const gradientId = useId().replace(/:/g, '');
  const width = 900;
  const height = 118;
  const top = 12;
  const bottom = 14;
  const plotHeight = height - top - bottom;
  const values = points.map((point) => point[trendKey]);
  const maximum = Math.max(1, ...values);
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  const coordinates = values.map((value, index) => {
    const x = points.length > 1 ? index * step : width / 2;
    const y = top + plotHeight - (value / maximum) * plotHeight;
    return { x, y, value };
  });
  const linePoints = coordinates.map(({ x, y }) => `${x},${y}`).join(' ');
  const areaPath = coordinates.length
    ? [
        `M ${coordinates[0].x} ${height - bottom}`,
        `L ${coordinates[0].x} ${coordinates[0].y}`,
        ...coordinates.slice(1).map(({ x, y }) => `L ${x} ${y}`),
        `L ${coordinates.at(-1)?.x ?? width} ${height - bottom}`,
        'Z',
      ].join(' ')
    : '';
  const labelStride = Math.max(1, Math.ceil(points.length / 5));
  const dateLabels = points
    .map((point, index) => ({ point, index }))
    .filter(({ index }) => index === 0 || index === points.length - 1 || index % labelStride === 0);

  return (
    <div className={`finance-trend-row finance-trend-${tone}`}>
      <div className="finance-trend-label">
        <span>{label}</span>
        <strong>{formatValue(values.reduce((sum, value) => sum + value, 0))}</strong>
        <small>峰值 {formatValue(maximum)}</small>
      </div>
      <div className="finance-trend-plot">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${label}趋势，${points.length} 个数据点`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((ratio) => (
            <line
              key={ratio}
              x1="0"
              x2={width}
              y1={top + plotHeight * ratio}
              y2={top + plotHeight * ratio}
              className="finance-trend-gridline"
            />
          ))}
          {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
          {coordinates.length ? (
            <polyline points={linePoints} className="finance-trend-line" />
          ) : null}
          {coordinates.length <= 30
            ? coordinates.map(({ x, y, value }, index) => (
                <circle key={`${x}-${index}`} cx={x} cy={y} r="2.8">
                  <title>
                    {shortDate(points[index].date)} · {formatValue(value)}
                  </title>
                </circle>
              ))
            : null}
        </svg>
        <div className="finance-trend-dates" aria-hidden="true">
          {dateLabels.map(({ point, index }) => (
            <span key={`${point.date}-${index}`}>{shortDate(point.date)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FinanceTrendChart({
  points,
  currency,
}: {
  points: FinanceTrendPoint[];
  currency: string;
}) {
  if (!points.length) {
    return (
      <div className="empty-state finance-trend-empty">
        当前周期暂无趋势数据
      </div>
    );
  }

  return (
    <div className="finance-trend-chart">
      <TrendLine
        points={points}
        trendKey="revenue"
        label="实收"
        tone="revenue"
        formatValue={(value) => `${currency} ${compactNumber(value)}`}
      />
      <TrendLine
        points={points}
        trendKey="refunds"
        label="退款"
        tone="refunds"
        formatValue={(value) => `${currency} ${compactNumber(value)}`}
      />
      <TrendLine
        points={points}
        trendKey="orders"
        label="订单"
        tone="orders"
        formatValue={(value) => `${compactNumber(value)} 单`}
      />
    </div>
  );
}
