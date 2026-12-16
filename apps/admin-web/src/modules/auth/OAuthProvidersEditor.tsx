import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  findDuplicateProviders,
  OAuthProviderDraft,
  providerPattern,
  supportedOAuthProviders,
} from './authPolicyModel';

export function OAuthProvidersEditor({
  providers,
  disabled = false,
  onChange,
}: {
  providers: OAuthProviderDraft[];
  disabled?: boolean;
  onChange(providers: OAuthProviderDraft[]): void;
}) {
  const [newProvider, setNewProvider] = useState('');
  const duplicates = findDuplicateProviders(providers);

  const updateProvider = (index: number, update: Partial<OAuthProviderDraft>) => {
    onChange(
      providers.map((provider, providerIndex) =>
        providerIndex === index ? { ...provider, ...update } : provider,
      ),
    );
  };

  const addProvider = () => {
    const provider = newProvider.trim().toLowerCase();
    if (
      !supportedOAuthProviders.has(provider) ||
      !providerPattern.test(provider) ||
      providers.some((item) => item.provider === provider)
    ) {
      return;
    }
    onChange([
      ...providers,
      {
        provider,
        enabled: false,
        clientId: '',
        clientSecret: '',
        clearClientSecret: false,
        clientSecretConfigured: false,
        scopesText:
          provider === 'github'
            ? 'read:user, user:email'
            : provider === 'google'
              ? 'openid, email, profile'
              : '',
        redirectUri: '',
      },
    ]);
    setNewProvider('');
  };

  return (
    <>
      <div className="auth-oauth-add">
        <label>
          <span>新增 Provider</span>
          <input
            value={newProvider}
            disabled={disabled}
            placeholder="github、google"
            onChange={(event) => setNewProvider(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addProvider();
              }
            }}
          />
        </label>
        <button
          type="button"
          className="ghost-button"
          disabled={
            disabled ||
              !supportedOAuthProviders.has(newProvider.trim().toLowerCase()) ||
            !providerPattern.test(newProvider.trim().toLowerCase())
          }
          onClick={addProvider}
        >
          <Plus size={15} />
          添加渠道
        </button>
      </div>
      {providers.length ? (
        <div className="auth-oauth-list">
          {providers.map((provider, index) => {
            const duplicate = duplicates.has(provider.provider.trim().toLowerCase());
            const unsupported = !supportedOAuthProviders.has(
              provider.provider.trim().toLowerCase(),
            );
            return (
              <article className="auth-oauth-card" key={`${provider.provider}-${index}`}>
                <div className="auth-oauth-card-head">
                  <div>
                    <KeyRound size={17} />
                    <strong>{provider.provider || '未命名 Provider'}</strong>
                    <span
                      className={`status-badge ${provider.clientSecretConfigured ? 'badge-success' : 'badge-warning'}`}
                    >
                      {provider.clientSecretConfigured ? '密钥已配置' : '尚未配置密钥'}
                    </span>
                  </div>
                  <div className="auth-oauth-card-actions">
                    <label className="auth-inline-checkbox">
                      <input
                        type="checkbox"
                        checked={provider.enabled}
                        disabled={disabled}
                        onChange={(event) =>
                          updateProvider(index, { enabled: event.target.checked })
                        }
                      />
                      启用
                    </label>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={disabled}
                      aria-label={`移除 ${provider.provider} OAuth 渠道`}
                      onClick={() =>
                        onChange(
                          providers.filter(
                            (_, providerIndex) => providerIndex !== index,
                          ),
                        )
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                <div className="auth-oauth-fields">
                  <label>
                    <span>Provider 标识</span>
                    <input
                      value={provider.provider}
                      disabled={disabled}
                      aria-invalid={
                        duplicate ||
                        unsupported ||
                        !providerPattern.test(provider.provider)
                      }
                      onChange={(event) =>
                        updateProvider(index, { provider: event.target.value })
                      }
                    />
                    {duplicate ? (
                      <small className="text-danger">Provider 标识重复</small>
                    ) : unsupported ? (
                      <small className="text-danger">
                        当前仅支持 github 和 google
                      </small>
                    ) : null}
                  </label>
                  <label>
                    <span>Client ID</span>
                    <input
                      value={provider.clientId}
                      disabled={disabled}
                      onChange={(event) =>
                        updateProvider(index, { clientId: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    <span>Client Secret</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={provider.clientSecret}
                      disabled={disabled || provider.clearClientSecret}
                      placeholder={
                        provider.clientSecretConfigured
                          ? '已配置；留空保持不变'
                          : '输入只写密钥'
                      }
                      onChange={(event) =>
                        updateProvider(index, {
                          clientSecret: event.target.value,
                        })
                      }
                    />
                    {provider.clientSecretConfigured ? (
                      <label className="auth-inline-checkbox auth-clear-secret">
                        <input
                          type="checkbox"
                          checked={provider.clearClientSecret}
                          disabled={disabled}
                          onChange={(event) =>
                            updateProvider(index, {
                              clearClientSecret: event.target.checked,
                              clientSecret: '',
                            })
                          }
                        />
                        清除已保存密钥
                      </label>
                    ) : null}
                  </label>
                  <label>
                    <span>Scopes</span>
                    <input
                      value={provider.scopesText}
                      disabled={disabled}
                      placeholder={
                        provider.provider === 'github'
                          ? 'read:user, user:email'
                          : 'openid, email, profile'
                      }
                      onChange={(event) =>
                        updateProvider(index, { scopesText: event.target.value })
                      }
                    />
                  </label>
                  <label className="auth-oauth-wide-field">
                    <span>Redirect URI</span>
                    <input
                      value={provider.redirectUri}
                      disabled={disabled}
                      placeholder="https://admin.example.com/auth/callback/provider"
                      onChange={(event) =>
                        updateProvider(index, { redirectUri: event.target.value })
                      }
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          尚未配置 OAuth。添加渠道后可关闭邮箱密码登录。
        </div>
      )}
    </>
  );
}
