import { AlertTriangle, CheckCircle2, OctagonAlert } from 'lucide-react';
import { ReactNode } from 'react';

export interface PreSaveCheckItem {
  id: string;
  label: string;
  detail?: string;
  status: 'pass' | 'warn' | 'block';
}

const statusMeta: Record<
  PreSaveCheckItem['status'],
  { label: string; badgeClass: string; Icon: typeof CheckCircle2 }
> = {
  pass: { label: '通过', badgeClass: 'badge-success', Icon: CheckCircle2 },
  warn: { label: '告警', badgeClass: 'badge-warning', Icon: AlertTriangle },
  block: { label: '阻塞', badgeClass: 'badge-danger', Icon: OctagonAlert },
};

export function PreSaveChecklist({
  title = '保存前检查',
  subtitle,
  items,
  footer,
}: {
  title?: string;
  subtitle?: string;
  items: PreSaveCheckItem[];
  footer?: ReactNode;
}) {
  const blockCount = items.filter((item) => item.status === 'block').length;
  const warnCount = items.filter((item) => item.status === 'warn').length;
  const gateTone = blockCount > 0 ? 'danger' : warnCount > 0 ? 'warning' : 'success';
  const gateText =
    blockCount > 0
      ? `存在 ${blockCount} 项阻塞`
      : warnCount > 0
        ? `存在 ${warnCount} 项告警`
        : '全部通过';

  return (
    <aside className="pre-save-checklist" aria-label={title}>
      <div className="pre-save-header">
        <div>
          <h3>{title}</h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        <span className={`status-badge badge-${gateTone}`}>{gateText}</span>
      </div>
      <ul className="pre-save-list">
        {items.map((item) => {
          const meta = statusMeta[item.status];
          const Icon = meta.Icon;
          return (
            <li key={item.id} className={`pre-save-item pre-save-${item.status}`}>
              <Icon size={16} aria-hidden="true" />
              <div className="pre-save-item-body">
                <div className="pre-save-item-title">
                  <span>{item.label}</span>
                  <span className={`status-badge ${meta.badgeClass}`}>{meta.label}</span>
                </div>
                {item.detail ? <p>{item.detail}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
      {footer ? <div className="pre-save-footer">{footer}</div> : null}
    </aside>
  );
}
