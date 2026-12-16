import { ReactNode } from 'react';

export interface HeroKpiItem {
  key: string;
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
  active?: boolean;
  onClick?: () => void;
}

export function HeroBanner({
  eyebrow,
  title,
  description,
  statusLabel,
  statusTone = 'normal',
  actions,
  kpis,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  statusLabel?: string;
  statusTone?: 'normal' | 'attention' | 'critical';
  actions?: ReactNode;
  kpis?: HeroKpiItem[];
}) {
  return (
    <section className="hero-banner" aria-label={title}>
      <div className="hero-header">
        <div className="hero-heading">
          {eyebrow || statusLabel ? (
            <div className="hero-meta">
              {eyebrow ? <span className="hero-eyebrow">{eyebrow}</span> : null}
              {statusLabel ? (
                <span className={`hero-status hero-status-${statusTone}`}>{statusLabel}</span>
              ) : null}
            </div>
          ) : null}
          <h1>{title}</h1>
          {description ? <p className="hero-description">{description}</p> : null}
        </div>
        {actions ? <div className="hero-actions">{actions}</div> : null}
      </div>
      {kpis?.length ? (
        <div className="hero-kpi-strip">
          {kpis.map((item) => {
            const className = [
              'hero-kpi',
              item.onClick ? 'hero-kpi-clickable' : '',
              item.active ? 'active' : '',
              item.tone ? `hero-kpi-${item.tone}` : '',
            ]
              .filter(Boolean)
              .join(' ');
            const content = (
              <>
                <span className="hero-kpi-label">{item.label}</span>
                <strong className="hero-kpi-value tabular-nums">{item.value}</strong>
                {item.hint ? <span className="hero-kpi-hint">{item.hint}</span> : null}
              </>
            );
            return item.onClick ? (
              <button
                key={item.key}
                type="button"
                className={className}
                aria-pressed={Boolean(item.active)}
                onClick={item.onClick}
              >
                {content}
              </button>
            ) : (
              <div key={item.key} className={className}>
                {content}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
