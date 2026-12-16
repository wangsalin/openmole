import { ReactNode } from 'react';

export interface StatusTabItem {
  key: string;
  label: string;
  count?: number;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
}

export function StatusTabs({
  tabs,
  activeKey,
  onChange,
  ariaLabel = '状态筛选',
  right,
}: {
  tabs: StatusTabItem[];
  activeKey: string;
  onChange(key: string): void;
  ariaLabel?: string;
  right?: ReactNode;
}) {
  return (
    <div className="status-tabs-bar">
      <div className="status-tabs" role="tablist" aria-label={ariaLabel}>
        {tabs.map((tab) => {
          const active = tab.key === activeKey;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`status-tab${active ? ' active' : ''}`}
              onClick={() => onChange(tab.key)}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined ? (
                <span
                  className={`status-tab-count tabular-nums${tab.tone ? ` tone-${tab.tone}` : ''}`}
                >
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {right ? <div className="status-tabs-right">{right}</div> : null}
    </div>
  );
}
