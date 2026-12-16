import { DetailDrawer } from '../../shared/ui/DetailDrawer';
import { formatCell } from '../../shared/utils/format';

function displayValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  return formatCell(value);
}

function JsonSection({
  label,
  value,
  emptyLabel,
}: {
  label: string;
  value: unknown;
  emptyLabel: string;
}) {
  const hasValue =
    value !== null &&
    value !== undefined &&
    !(typeof value === 'object' && Object.keys(value as object).length === 0);
  return (
    <section className="panel" aria-label={label}>
      <strong style={{ fontSize: 13, color: 'var(--text-secondary, #475569)' }}>
        {label}
      </strong>
      {hasValue ? (
        <pre className="detail-json" style={{ marginTop: 10 }}>
          {JSON.stringify(value, null, 2)}
        </pre>
      ) : (
        <p style={{ margin: '10px 0 0', color: 'var(--text-muted, #64748b)' }}>
          {emptyLabel}
        </p>
      )}
    </section>
  );
}

export function AuditDetailDrawer({
  row,
  onClose,
}: {
  row: Record<string, unknown>;
  onClose(): void;
}) {
  const action = String(row.action ?? '审计事件');
  const resource = [row.resource, row.resourceId]
    .filter((value) => value !== null && value !== undefined && value !== '')
    .join(' / ');

  return (
    <DetailDrawer
      title="审计详情"
      subtitle={resource ? `${action} · ${resource}` : action}
      row={row}
      wide
      onClose={onClose}
    >
      <div className="drawer-tab-section">
        <div className="summary-kv-grid">
          <div className="summary-kv-card">
            <span>操作</span>
            <strong>{displayValue(row.action)}</strong>
          </div>
          <div className="summary-kv-card">
            <span>资源</span>
            <strong>{displayValue(row.resource)}</strong>
          </div>
          <div className="summary-kv-card">
            <span>资源 ID</span>
            <strong style={{ wordBreak: 'break-all' }}>
              {displayValue(row.resourceId)}
            </strong>
          </div>
          <div className="summary-kv-card">
            <span>发生时间</span>
            <strong>{displayValue(row.createdAt)}</strong>
          </div>
        </div>

        <div className="detail-list" style={{ padding: 0 }}>
          <div className="detail-row">
            <span>操作人 ID</span>
            <strong style={{ wordBreak: 'break-all' }}>
              {displayValue(row.userId)}
            </strong>
          </div>
          <div className="detail-row">
            <span>App ID</span>
            <strong style={{ wordBreak: 'break-all' }}>
              {displayValue(row.appId)}
            </strong>
          </div>
          <div className="detail-row">
            <span>租户 ID</span>
            <strong style={{ wordBreak: 'break-all' }}>
              {displayValue(row.tenantId)}
            </strong>
          </div>
          <div className="detail-row">
            <span>IP 地址</span>
            <strong style={{ wordBreak: 'break-all' }}>
              {displayValue(row.ip)}
            </strong>
          </div>
          <div className="detail-row">
            <span>客户端 / User-Agent</span>
            <strong style={{ wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
              {displayValue(row.userAgent)}
            </strong>
          </div>
        </div>

        <JsonSection
          label="变更前摘要"
          value={row.before}
          emptyLabel="该事件未记录变更前摘要。"
        />
        <JsonSection
          label="变更后摘要"
          value={row.after}
          emptyLabel="该事件未记录变更后摘要。"
        />
      </div>
    </DetailDrawer>
  );
}
