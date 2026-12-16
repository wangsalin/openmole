import { FormEvent, useState } from 'react';
import { DeveloperWebhook } from '../../types/developer';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import './developer-ios.css';

const secretRefPattern = /^WEBHOOK_[A-Z0-9_]+$/;

export function WebhookSecretDrawer({
  webhook,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  webhook: DeveloperWebhook;
  pending: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(input: {
    secretRef: string;
    overlapSeconds: number;
  }): void;
}) {
  const [secretRef, setSecretRef] = useState('');
  const [overlapSeconds, setOverlapSeconds] = useState('3600');
  const [validationError, setValidationError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = secretRef.trim();
    if (!secretRefPattern.test(value)) {
      setValidationError(
        '请输入新的 WEBHOOK_ 环境变量引用，例如 WEBHOOK_SIGNING_SECRET_V2。',
      );
      return;
    }
    setValidationError('');
    onSubmit({
      secretRef: value,
      overlapSeconds: Number(overlapSeconds),
    });
  }

  return (
    <DrawerFrame
      title="轮换 Webhook 签名密钥"
      subtitle={webhook.name}
      panelClassName="drawer-panel developer-sheet"
      role="dialog"
      ariaModal
      ariaLabel="轮换 Webhook 签名密钥"
      closeAriaLabel="关闭签名密钥轮换"
      closeDisabled={pending}
      onEscape={pending ? undefined : onClose}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form
        className="drawer-body developer-form-stack"
        onSubmit={submit}
      >
        {validationError ? (
          <div className="error-banner">{validationError}</div>
        ) : null}
        {error ? <ErrorBanner error={error} /> : null}
        <div className="developer-secret-warning">
          <div>
            <strong>服务端密钥切换</strong>
            <p>
              重叠期内请求会同时携带
              <code> x-webhook-signature-previous </code>
              供接收方平滑迁移。
            </p>
          </div>
        </div>
        <label className="field">
          <span>新的环境变量引用</span>
          <input
            autoFocus
            value={secretRef}
            placeholder="WEBHOOK_SIGNING_SECRET_V2"
            onChange={(event) => setSecretRef(event.target.value)}
          />
          <small>只填写变量名，真实密钥必须配置在服务端环境中。</small>
        </label>
        <label className="field">
          <span>旧签名重叠窗口</span>
          <select
            value={overlapSeconds}
            onChange={(event) => setOverlapSeconds(event.target.value)}
          >
            <option value="0">立即停用旧签名</option>
            <option value="300">5 分钟</option>
            <option value="900">15 分钟</option>
            <option value="3600">1 小时</option>
            <option value="21600">6 小时</option>
            <option value="86400">24 小时</option>
          </select>
        </label>
        <div className="drawer-actions">
          <button
            type="button"
            className="ghost-button"
            disabled={pending}
            onClick={onClose}
          >
            取消
          </button>
          <button type="submit" className="primary-button" disabled={pending}>
            {pending ? '轮换中…' : '确认轮换'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
