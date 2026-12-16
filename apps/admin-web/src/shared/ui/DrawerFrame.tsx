import { ReactNode } from 'react';

export function DrawerFrame({
  title,
  subtitle,
  panelClassName = 'drawer-panel',
  role,
  ariaModal,
  ariaLabel,
  closeAriaLabel,
  closeDisabled,
  closeAutoFocus,
  onEscape,
  onClose,
  children,
  extraOverlay,
}: {
  title: string;
  subtitle?: string;
  panelClassName?: string;
  role?: 'dialog';
  ariaModal?: boolean;
  ariaLabel?: string;
  closeAriaLabel?: string;
  closeDisabled?: boolean;
  closeAutoFocus?: boolean;
  onEscape?: () => void;
  onClose(): void;
  children: ReactNode;
  extraOverlay?: ReactNode;
}) {
  return (
    <div
      className="drawer-backdrop"
      onKeyDown={onEscape ? (event) => { if (event.key === 'Escape') onEscape(); } : undefined}
    >
      <aside
        className={panelClassName}
        role={role}
        aria-modal={ariaModal}
        aria-label={ariaLabel}
      >
        <div className="drawer-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            type="button"
            aria-label={closeAriaLabel}
            disabled={closeDisabled}
            autoFocus={closeAutoFocus}
          >
            ×
          </button>
        </div>
        {children}
      </aside>
      {extraOverlay}
    </div>
  );
}
