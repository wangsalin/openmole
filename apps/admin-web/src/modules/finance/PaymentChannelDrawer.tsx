import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../api';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import {
  PaymentChannel,
  PaymentChannelInput,
  PaymentChannelMode,
  PaymentProvider,
} from '../../types/payment-operations';

const providers: Array<{ value: PaymentProvider; label: string }> = [
  { value: 'stripe', label: 'Stripe' },
  { value: 'wechat', label: '微信支付' },
  { value: 'alipay', label: '支付宝' },
  { value: 'offline', label: '线下转账' },
  { value: 'custom', label: '自定义渠道' },
];

const exampleConfig: Record<PaymentProvider, string> = {
  stripe: '{\n  "publishableKey": "pk_live_..."\n}',
  wechat: '{\n  "merchantId": "...",\n  "appId": "..."\n}',
  alipay: '{\n  "merchantId": "...",\n  "appId": "..."\n}',
  offline: '{\n  "accountName": "...",\n  "bankName": "..."\n}',
  custom: '{\n  "description": "自定义支付通道"\n}',
};

export interface PaymentChannelDrawerSubmit {
  channel?: PaymentChannel;
  input: Omit<PaymentChannelInput, 'appId'>;
  clearSecretRef: boolean;
}

export function PaymentChannelDrawer({
  channel,
  busy,
  error,
  onClose,
  onSave,
}: {
  channel?: PaymentChannel;
  busy: boolean;
  error?: unknown;
  onClose(): void;
  onSave(input: PaymentChannelDrawerSubmit): void;
}) {
  const [provider, setProvider] = useState<PaymentProvider>(
    (channel?.provider as PaymentProvider | undefined) ?? 'stripe',
  );
  const [displayName, setDisplayName] = useState(channel?.displayName ?? '');
  const [enabled, setEnabled] = useState(channel?.enabled ?? false);
  const [mode, setMode] = useState<PaymentChannelMode>(
    (channel?.mode as PaymentChannelMode | undefined) ?? 'sandbox',
  );
  const [webhookPath, setWebhookPath] = useState(
    channel?.webhookPath ?? '/payment/webhook/stripe',
  );
  const [secretRef, setSecretRef] = useState('');
  const [clearSecretRef, setClearSecretRef] = useState(false);
  const [configText, setConfigText] = useState(
    channel ? JSON.stringify(channel.config ?? {}, null, 2) : exampleConfig.stripe,
  );
  const [validationError, setValidationError] = useState<string>();

  useEffect(() => {
    if (channel) return;
    setWebhookPath(`/payment/webhook/${provider}`);
    setConfigText(exampleConfig[provider]);
  }, [channel, provider]);

  const providerLabel = useMemo(
    () => providers.find((item) => item.value === provider)?.label ?? provider,
    [provider],
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    setValidationError(undefined);
    if (!displayName.trim()) {
      setValidationError('请填写渠道显示名称。');
      return;
    }
    if (!webhookPath.startsWith('/payment/webhook/')) {
      setValidationError('Webhook 路径必须以 /payment/webhook/ 开头。');
      return;
    }
    let config: unknown;
    try {
      config = JSON.parse(configText || '{}');
    } catch {
      setValidationError('配置 JSON 格式不正确。');
      return;
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      setValidationError('配置 JSON 必须是对象。');
      return;
    }
    onSave({
      channel,
      clearSecretRef,
      input: {
        provider,
        displayName: displayName.trim(),
        enabled,
        mode,
        webhookPath: webhookPath.trim(),
        secretRef: secretRef.trim() || undefined,
        config: config as Record<string, unknown>,
      },
    });
  }

  return (
    <DrawerFrame
      title={channel ? '编辑支付渠道' : '接入支付渠道'}
      subtitle={`${providerLabel} · ${channel ? '修改后显式保存' : '敏感值使用环境变量引用'}`}
      panelClassName="drawer-panel payment-channel-drawer"
      role="dialog"
      ariaModal
      ariaLabel={channel ? '编辑支付渠道' : '接入支付渠道'}
      closeAriaLabel="关闭支付渠道编辑"
      closeAutoFocus
      closeDisabled={busy}
      onEscape={onClose}
      onClose={onClose}
    >
      <form className="payment-channel-form" onSubmit={submit}>
        {error ? <ErrorBanner error={error} /> : null}
        {error instanceof ApiError && error.status === 403 ? (
          <p className="payment-permission-note">
            当前角色缺少 billing.payment.update 权限，请让平台财务或超级管理员处理。
          </p>
        ) : null}
        {error instanceof ApiError && error.status === 409 ? (
          <p className="payment-permission-note">
            该 App 已接入同一支付提供商。请编辑现有渠道，或选择其他提供商。
          </p>
        ) : null}
        {validationError ? (
          <div className="error-banner" role="alert">
            {validationError}
          </div>
        ) : null}
        <section className="payment-form-section">
          <h3>基础信息</h3>
          <div className="payment-form-grid">
            <label>
              <span>支付提供商</span>
              <select
                value={provider}
                disabled={Boolean(channel)}
                onChange={(event) => setProvider(event.target.value as PaymentProvider)}
              >
                {providers.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>显示名称</span>
              <input
                required
                maxLength={80}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="例如：Stripe 国际卡"
              />
            </label>
            <label>
              <span>运行模式</span>
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value as PaymentChannelMode)}
              >
                <option value="sandbox">沙箱 / 验收</option>
                <option value="live">生产 / Live</option>
              </select>
            </label>
            <label className="payment-checkbox-field">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span>启用此渠道</span>
            </label>
          </div>
          {mode === 'live' ? (
            <div className="payment-form-warning">
              生产模式会使用真实交易配置。保存前请确认商户号、密钥引用和回调地址。
            </div>
          ) : null}
        </section>

        <section className="payment-form-section">
          <h3>回调与凭证</h3>
          <div className="payment-form-grid">
            <label className="payment-form-wide">
              <span>Webhook 路径</span>
              <input
                required
                value={webhookPath}
                onChange={(event) => setWebhookPath(event.target.value)}
                placeholder="/payment/webhook/stripe"
              />
              <small>对外完整地址由当前管理端域名与 API 代理组合。</small>
            </label>
            <label className="payment-form-wide">
              <span>密钥环境变量引用</span>
              <input
                value={secretRef}
                disabled={clearSecretRef}
                onChange={(event) => setSecretRef(event.target.value)}
                placeholder={
                  channel?.secretConfigured
                    ? '已配置；留空保持现有引用'
                    : '例如：PAYMENT_STRIPE_WEBHOOK_SECRET'
                }
                autoComplete="off"
              />
              <small>只填写环境变量名或密钥引用，不要把真实密钥写入配置 JSON。</small>
            </label>
          </div>
          {channel ? (
            <label className="payment-inline-check payment-danger-check">
              <input
                type="checkbox"
                checked={clearSecretRef}
                onChange={(event) => {
                  setClearSecretRef(event.target.checked);
                  if (event.target.checked) setSecretRef('');
                }}
              />
              <span>清除现有密钥引用</span>
            </label>
          ) : null}
        </section>

        <section className="payment-form-section">
          <h3>非敏感渠道配置</h3>
          <label className="payment-config-editor">
            <span>配置 JSON</span>
            <textarea
              rows={10}
              value={configText}
              onChange={(event) => setConfigText(event.target.value)}
              spellCheck={false}
            />
          </label>
          <p className="payment-form-hint">
            此区域用于商户号、应用 ID、公钥等非敏感信息。密钥、Token、私钥和签名密钥必须使用上面的环境变量引用。
          </p>
        </section>

        <div className="payment-drawer-actions">
          <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? '保存中…' : channel ? '保存渠道配置' : '创建支付渠道'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
