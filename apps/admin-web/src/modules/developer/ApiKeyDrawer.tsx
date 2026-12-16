import { FormEvent, useState } from 'react';
import { ApiKeyScopeDefinition, DeveloperApiKey } from '../../types/developer';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import './developer-ios.css';

export interface ApiKeyFormSubmission {
  name: string;
  scopes: string[];
  expiresAt?: string;
  overlapSeconds?: number;
}

function toLocalDateTime(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function ApiKeyDrawer({
  mode,
  apiKey,
  scopes,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  mode: 'create' | 'rotate';
  apiKey?: DeveloperApiKey;
  scopes: ApiKeyScopeDefinition[];
  pending: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(input: ApiKeyFormSubmission): void;
}) {
  const [name, setName] = useState(
    mode === 'rotate' ? `${apiKey?.name ?? 'API key'} (rotated)` : '',
  );
  const [selectedScopes, setSelectedScopes] = useState<string[]>(
    apiKey?.scopes ?? [],
  );
  const [expiresAt, setExpiresAt] = useState(
    toLocalDateTime(apiKey?.expiresAt),
  );
  const [overlapSeconds, setOverlapSeconds] = useState('3600');
  const [validationError, setValidationError] = useState('');

  function toggleScope(scope: string, checked: boolean) {
    setSelectedScopes((current) =>
      checked
        ? [...new Set([...current, scope])]
        : current.filter((item) => item !== scope),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setValidationError('密钥名称至少需要 2 个字符。');
      return;
    }
    if (!selectedScopes.length) {
      setValidationError('请至少选择一个权限范围。');
      return;
    }
    if (expiresAt) {
      const expiresDate = new Date(expiresAt);
      if (
        Number.isNaN(expiresDate.getTime()) ||
        expiresDate.getTime() <= Date.now()
      ) {
        setValidationError('到期时间必须晚于当前时间。');
        return;
      }
    }
    setValidationError('');
    onSubmit({
      name: trimmedName,
      scopes: selectedScopes,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
      overlapSeconds:
        mode === 'rotate' ? Number(overlapSeconds) : undefined,
    });
  }

  return (
    <DrawerFrame
      title={mode === 'create' ? '创建 API 密钥' : '轮换 API 密钥'}
      subtitle={
        mode === 'create'
          ? '完整密钥只在创建成功后展示一次'
          : `当前密钥 ${apiKey?.keyPrefix ?? ''} 将按重叠窗口退出`
      }
      panelClassName="drawer-panel developer-sheet"
      role="dialog"
      ariaModal
      ariaLabel={mode === 'create' ? '创建 API 密钥' : '轮换 API 密钥'}
      closeAriaLabel="关闭 API 密钥表单"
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
        <label className="field">
          <span>名称</span>
          <input
            autoFocus
            maxLength={120}
            value={name}
            placeholder="例如：生产环境服务端"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          <span>到期时间（可选）</span>
          <input
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
          <small>留空表示不自动到期。</small>
        </label>
        {mode === 'rotate' ? (
          <label className="field">
            <span>旧密钥重叠窗口</span>
            <select
              value={overlapSeconds}
              onChange={(event) => setOverlapSeconds(event.target.value)}
            >
              <option value="0">立即失效</option>
              <option value="300">5 分钟</option>
              <option value="900">15 分钟</option>
              <option value="3600">1 小时</option>
              <option value="21600">6 小时</option>
              <option value="86400">24 小时</option>
            </select>
            <small>重叠期内旧密钥仍可用，窗口结束后自动过期。</small>
          </label>
        ) : null}
        <fieldset className="developer-check-fieldset">
          <legend>权限范围</legend>
          <div className="developer-choice-grid">
            {scopes.map((scope) => (
              <label className="developer-choice-card" key={scope.scope}>
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(scope.scope)}
                  onChange={(event) =>
                    toggleScope(scope.scope, event.target.checked)
                  }
                />
                <span>
                  <strong>{scope.label}</strong>
                  <code>{scope.scope}</code>
                  <small>{scope.description}</small>
                </span>
              </label>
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
            {pending
              ? '提交中…'
              : mode === 'create'
                ? '创建密钥'
                : '生成新密钥'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
