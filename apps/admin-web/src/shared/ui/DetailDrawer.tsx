import { ReactNode, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { columnLabels } from '../config/labels';
import { formatRecordValue } from '../utils/format';
import { DrawerFrame } from './DrawerFrame';

export interface DetailDrawerTab {
  key: string;
  label: string;
  content: ReactNode;
}

export function useDrawerUrlState(options?: {
  idParam?: string;
  tabParam?: string;
  defaultTab?: string;
}) {
  const idParam = options?.idParam ?? 'id';
  const tabParam = options?.tabParam ?? 'tab';
  const defaultTab = options?.defaultTab;
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedId = searchParams.get(idParam) ?? undefined;
  const activeTab = searchParams.get(tabParam) ?? defaultTab;

  function openDrawer(id: string, tab?: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(idParam, id);
        if (tab) {
          next.set(tabParam, tab);
        } else if (defaultTab && !next.get(tabParam)) {
          next.set(tabParam, defaultTab);
        }
        return next;
      },
      { replace: false },
    );
  }

  function setTab(tab: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(tabParam, tab);
        return next;
      },
      { replace: true },
    );
  }

  function closeDrawer() {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(idParam);
        next.delete(tabParam);
        return next;
      },
      { replace: true },
    );
  }

  return { selectedId, activeTab, openDrawer, setTab, closeDrawer };
}

export function DangerZone({
  title = '危险操作区',
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="danger-zone" aria-label={title}>
      <div className="danger-zone-head">
        <h3>{title}</h3>
        {description ? <p>{description}</p> : null}
      </div>
      <div className="danger-zone-actions">{children}</div>
    </section>
  );
}

export function DetailDrawer({
  row,
  title,
  subtitle,
  onClose,
  statusLabels,
  wide = false,
  tabs,
  activeTab,
  onTabChange,
  syncUrl = false,
  entityId,
  idParam = 'id',
  tabParam = 'tab',
  dangerZone,
  children,
}: {
  row?: Record<string, unknown>;
  title: string;
  subtitle?: string;
  onClose(): void;
  statusLabels?: Record<string, string>;
  wide?: boolean;
  tabs?: DetailDrawerTab[];
  activeTab?: string;
  onTabChange?(tabKey: string): void;
  syncUrl?: boolean;
  entityId?: string;
  idParam?: string;
  tabParam?: string;
  dangerZone?: ReactNode;
  children?: ReactNode;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const resolvedId = entityId ?? (row?.id !== undefined ? String(row.id) : undefined);
  const urlTab = syncUrl ? searchParams.get(tabParam) ?? undefined : undefined;
  const effectiveTab = activeTab ?? urlTab ?? tabs?.[0]?.key;

  useEffect(() => {
    if (!syncUrl) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        let changed = false;
        if (resolvedId && next.get(idParam) !== resolvedId) {
          next.set(idParam, resolvedId);
          changed = true;
        }
        if (effectiveTab && next.get(tabParam) !== effectiveTab) {
          next.set(tabParam, effectiveTab);
          changed = true;
        }
        return changed ? next : prev;
      },
      { replace: true },
    );
  }, [effectiveTab, idParam, resolvedId, setSearchParams, syncUrl, tabParam]);

  function handleTabSelect(tabKey: string) {
    onTabChange?.(tabKey);
    if (syncUrl) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set(tabParam, tabKey);
          return next;
        },
        { replace: true },
      );
    }
  }

  function handleClose() {
    if (syncUrl) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete(idParam);
          next.delete(tabParam);
          return next;
        },
        { replace: true },
      );
    }
    onClose();
  }

  const activeTabItem = tabs?.find((item) => item.key === effectiveTab) ?? tabs?.[0];
  const entries = row ? Object.entries(row) : [];

  return (
    <DrawerFrame
      title={title}
      subtitle={subtitle}
      panelClassName={wide || tabs?.length ? 'drawer-panel wide-drawer' : 'drawer-panel'}
      role="dialog"
      ariaModal
      ariaLabel={title}
      closeAriaLabel="关闭详情"
      closeAutoFocus
      onEscape={handleClose}
      onClose={handleClose}
    >
      <div className="detail-drawer-body">
        {tabs?.length ? (
          <div className="detail-tabs-header">
            <div className="tab-list" role="tablist" aria-label={`${title}分区`}>
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={tab.key === activeTabItem?.key}
                  className={tab.key === activeTabItem?.key ? 'tab-button active' : 'tab-button'}
                  onClick={() => handleTabSelect(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="detail-drawer-scroll">
          {activeTabItem ? activeTabItem.content : null}
          {!activeTabItem && children ? children : null}
          {!activeTabItem && !children && entries.length ? (
            <div className="detail-list">
              {entries.map(([key, value]) => (
                <div className="detail-row" key={key}>
                  <span>{columnLabels[key] ?? key}</span>
                  {value !== null && typeof value === 'object' ? (
                    <pre className="detail-json">{JSON.stringify(value, null, 2)}</pre>
                  ) : (
                    <strong>{formatRecordValue(key, value, statusLabels)}</strong>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          {dangerZone ? <div className="detail-danger-wrap">{dangerZone}</div> : null}
        </div>
      </div>
    </DrawerFrame>
  );
}
