import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorBanner } from './ErrorBanner';

export function DangerConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认执行',
  cancelLabel = '取消',
  tone = 'danger',
  requireReason = false,
  reasonLabel = '操作原因',
  reasonPlaceholder = '请输入操作原因（将写入审计日志）',
  pending = false,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  pending?: boolean;
  error?: unknown;
  onCancel(): void;
  onConfirm(reason?: string): void;
}) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) setReason('');
  }, [open]);

  if (!open) return null;

  const trimmed = reason.trim();
  const canSubmit = !pending && (!requireReason || trimmed.length > 0);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !pending) onCancel();
      }}
    >
      <div className="modal-card danger-confirm-modal">
        <div className="modal-header">
          <div className="danger-confirm-title">
            <AlertTriangle size={18} className={tone === 'danger' ? 'text-danger' : 'text-accent'} />
            <h3>{title}</h3>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭确认弹窗"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="modal-body">
          <p className="danger-confirm-desc">{description}</p>
          {error ? <ErrorBanner error={error} /> : null}
          {requireReason ? (
            <label className="modal-field">
              <span>{reasonLabel} *</span>
              <textarea
                rows={3}
                value={reason}
                placeholder={reasonPlaceholder}
                onChange={(event) => setReason(event.target.value)}
                autoFocus
              />
            </label>
          ) : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="ghost-button" disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'danger-button' : 'primary-button'}
            disabled={!canSubmit}
            onClick={() => onConfirm(requireReason ? trimmed : undefined)}
          >
            {pending ? '执行中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
