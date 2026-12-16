import { Check, Clipboard, KeyRound, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import './developer-ios.css';

export interface OneTimeSecret {
  title: string;
  description: string;
  value: string;
}

export function SecretRevealDrawer({
  secret,
  onClose,
}: {
  secret: OneTimeSecret;
  onClose(): void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(secret.value);
      setCopied(true);
      setCopyError('');
    } catch {
      setCopied(false);
      setCopyError('浏览器未允许自动复制，请手动选择并保存。');
    }
  }

  return (
    <DrawerFrame
      title={secret.title}
      subtitle="关闭后无法再次查看完整凭据"
      panelClassName="drawer-panel developer-sheet"
      role="dialog"
      ariaModal
      ariaLabel={secret.title}
      closeAriaLabel="关闭一次性凭据"
      onEscape={onClose}
      onClose={onClose}
    >
      <div className="drawer-body developer-form-stack">
        <div className="developer-secret-warning">
          <ShieldAlert size={20} aria-hidden="true" />
          <div>
            <strong>只展示一次</strong>
            <p>{secret.description}</p>
          </div>
        </div>
        <div className="developer-secret-value">
          <KeyRound size={18} aria-hidden="true" />
          <code>{secret.value}</code>
        </div>
        {copyError ? (
          <p className="developer-inline-error">{copyError}</p>
        ) : null}
        <div className="drawer-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => void copySecret()}
          >
            {copied ? <Check size={16} /> : <Clipboard size={16} />}
            {copied ? '已复制' : '复制完整凭据'}
          </button>
          <button type="button" className="primary-button" onClick={onClose}>
            我已安全保存
          </button>
        </div>
      </div>
    </DrawerFrame>
  );
}
