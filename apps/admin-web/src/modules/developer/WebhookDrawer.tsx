import { FormEvent, useState } from 'react';
import {
  DeveloperWebhook,
  WebhookEventDefinition,
} from '../../types/developer';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import './developer-ios.css';

export interface WebhookFormSubmission {
  name: string;
  url: string;
  events: string[];
  secretRef?: string | null;
  status?: 'active' | 'disabled';
}

const categoryLabels: Record<WebhookEventDefinition['category'], string> = {
  billing: '计费与订阅',
  ai: 'AI 调用',
  usage: '用量与配额',
  developer: '开发者资源',
};

const secretRefPattern = /^WEBHOOK_[A-Z0-9_]+$/;

export function WebhookDrawer({
  webhook,
  catalog,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  webhook?: DeveloperWebhook;
  catalog: WebhookEventDefinition[];
  pending: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(input: WebhookFormSubmission): void;
}) {
  const [name, setName] = useState(webhook?.name ?? '');
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [events, setEvents] = useState<string[]>(webhook?.events ?? []);
  const [secretRef, setSecretRef] = useState('');
  const [clearSecretRef, setClearSecretRef] = useState(false);
  const [status, setStatus] = useState<'active' | 'disabled'>(
    webhook?.status === 'disabled' ? 'disabled' : 'active',
  );
  const [validationError, setValidationError] = useState('');

  const grouped = Object.entries(categoryLabels).map(([category, label]) => ({
    category,
    label,
    events: catalog.filter((event) => event.category === category),
  }));

  function toggleEvent(eventType: string, checked: boolean) {
    setEvents((current) =>
      checked
        ? [...new Set([...current, eventType])]
        : current.filter((item) => item !== eventType),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    const trimmedSecretRef = secretRef.trim();
    if (trimmedName.length < 2) {
      setValidationError('Webhook 名称至少需要 2 个字符。');
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedUrl);
    } catch {
      setValidationError('请输入有效的 HTTP 或 HTTPS 回调地址。');
      return;
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      setValidationError('Webhook 地址仅支持 HTTP 或 HTTPS。');
      return;
    }
    if (!events.length) {
      setValidationError('请至少订阅一个事件。');
      return;
    }
    if (trimmedSecretRef && !secretRefPattern.test(trimmedSecretRef)) {
      setValidationError(
        '签名密钥引用必须使用 WEBHOOK_ 前缀，例如 WEBHOOK_SIGNING_SECRET。',
      );
      return;
    }
    if (clearSecretRef && trimmedSecretRef) {
      setValidationError('不能同时替换和清除签名密钥引用。');
      return;
    }
    setValidationError('');
    onSubmit({
      name: trimmedName,
      url: parsedUrl.toString(),
      events,
      secretRef: clearSecretRef
        ? null
        : trimmedSecretRef || undefined,
      status: webhook ? status : undefined,
    });
  }

  return (
    <DrawerFrame
      title={webhook ? '编辑 Webhook' : '创建 Webhook'}
      subtitle="URL 会在保存时执行 SSRF 安全校验"
      panelClassName="drawer-panel drawer-panel-wide developer-sheet"
      role="dialog"
      ariaModal
      ariaLabel={webhook ? '编辑 Webhook' : '创建 Webhook'}
      closeAriaLabel="关闭 Webhook 表单"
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
        <div className="developer-form-grid">
          <label className="field">
            <span>名称</span>
            <input
              autoFocus
              maxLength={120}
              value={name}
              placeholder="例如：订单事件同步"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {webhook ? (
            <label className="field">
              <span>状态</span>
              <select
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as 'active' | 'disabled')
                }
              >
                <option value="active">启用</option>
                <option value="disabled">停用</option>
              </select>
            </label>
          ) : null}
        </div>
        <label className="field">
          <span>回调 URL</span>
          <input
            type="url"
            value={url}
            placeholder="https://hooks.example.com/openmole"
            onChange={(event) => setUrl(event.target.value)}
          />
          <small>私网、回环、链路本地地址和凭据 URL 会被拒绝。</small>
        </label>
        <label className="field">
          <span>
            签名密钥环境变量引用
            {webhook?.secretConfigured ? '（当前已配置）' : ''}
          </span>
          <input
            value={secretRef}
            disabled={clearSecretRef}
            placeholder="例如 WEBHOOK_SIGNING_SECRET"
            onChange={(event) => setSecretRef(event.target.value)}
          />
          <small>
            此处填写服务端环境变量名，不填写真实密钥值。
            {webhook ? '留空表示保持当前引用不变。' : '留空表示暂不签名。'}
          </small>
        </label>
        {webhook?.secretConfigured ? (
          <label className="developer-inline-check">
            <input
              type="checkbox"
              checked={clearSecretRef}
              onChange={(event) => {
                setClearSecretRef(event.target.checked);
                if (event.target.checked) setSecretRef('');
              }}
            />
            <span>清除当前签名密钥引用</span>
          </label>
        ) : null}
        <fieldset className="developer-check-fieldset">
          <legend>订阅事件</legend>
          <p className="developer-field-help">
            事件只能从目录中选择。未启用的事件不会显示在客户端订阅选项中。
          </p>
          <div className="developer-event-groups">
            {grouped.map((group) => (
              <section key={group.category}>
                <h3>{group.label}</h3>
                <div className="developer-choice-grid">
                  {group.events.map((event) => (
                    <label
                      className="developer-choice-card"
                      key={event.eventType}
                    >
                      <input
                        type="checkbox"
                        checked={events.includes(event.eventType)}
                        onChange={(changeEvent) =>
                          toggleEvent(
                            event.eventType,
                            changeEvent.target.checked,
                          )
                        }
                      />
                      <span>
                        <strong>{event.label}</strong>
                        <code>{event.eventType}</code>
                        <small>{event.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </fieldset>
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
            {pending ? '保存中…' : webhook ? '保存修改' : '创建 Webhook'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
