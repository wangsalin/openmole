import { ReactNode } from 'react';
import { ErrorBanner } from './ErrorBanner';
import { SuccessBanner } from './SuccessBanner';

export function ExplicitSaveSection({
  title,
  description,
  dirty,
  saving = false,
  disabled = false,
  readOnly = false,
  saveLabel = '保存更改',
  onSave,
  onReset,
  error,
  savedMessage,
  onClearSaved,
  children,
}: {
  title: string;
  description?: string;
  dirty: boolean;
  saving?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  saveLabel?: string;
  onSave(): void;
  onReset?: () => void;
  error?: unknown;
  savedMessage?: string;
  onClearSaved?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="panel explicit-save-section" aria-label={title}>
      <div className="explicit-save-header">
        <div>
          <div className="explicit-save-title-row">
            <h2>{title}</h2>
            {readOnly ? (
              <span className="status-badge badge-neutral">只读</span>
            ) : dirty ? (
              <span className="status-badge badge-warning">未保存更改</span>
            ) : (
              <span className="status-badge badge-neutral">已同步</span>
            )}
          </div>
          {description ? <p className="explicit-save-description">{description}</p> : null}
        </div>
        {!readOnly ? (
          <div className="explicit-save-actions">
            {onReset && dirty ? (
              <button type="button" className="ghost-button" disabled={saving} onClick={onReset}>
                还原
              </button>
            ) : null}
            <button
              type="button"
              className="primary-button"
              disabled={!dirty || saving || disabled}
              onClick={onSave}
            >
              {saving ? '保存中…' : saveLabel}
            </button>
          </div>
        ) : null}
      </div>
      {error ? <ErrorBanner error={error} /> : null}
      {savedMessage ? <SuccessBanner message={savedMessage} onClose={onClearSaved} /> : null}
      <div className="explicit-save-body">{children}</div>
    </section>
  );
}
