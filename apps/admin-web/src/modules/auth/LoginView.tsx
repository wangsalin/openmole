import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Shield,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  getOAuthStartUrl,
  login,
  MOCK_ROLE_OPTIONS,
  OPENMOLE_MOCK_MODE,
} from '../../api';
import { getPublicLoginConfig } from '../../api/modules/auth';
import { getPublicSiteSettings } from '../../api/modules/site-settings';
import { useAuth } from '../../AuthContext';
import { useI18n } from '../../shared/i18n/I18nContext';
import type { Locale } from '../../shared/i18n/messages';
import { applySiteBranding, brandInitial } from '../../shared/siteBranding';
import { UiPreferencesControls } from '../../shared/ui/UiPreferencesControls';
import { PublicOAuthProvider } from '../../types/auth-public';
import type { MfaRequiredResponse } from '../../types/mfa';
import { formatError } from '../../shared/utils/format';
import {
  readRememberedLoginIdentifier,
  saveRememberedLoginIdentifier,
} from './loginPreferences';
import { MfaChallengePanel } from './MfaChallengePanel';
import './login-enhancements.css';

const providerLabels: Record<string, Record<Locale, string>> = {
  github: { 'zh-CN': 'GitHub', 'en-US': 'GitHub' },
  google: { 'zh-CN': 'Google', 'en-US': 'Google' },
  wechat: { 'zh-CN': '微信', 'en-US': 'WeChat' },
  wecom: { 'zh-CN': '企业微信', 'en-US': 'WeCom' },
  dingtalk: { 'zh-CN': '钉钉', 'en-US': 'DingTalk' },
};

function providerLabel(provider: PublicOAuthProvider, locale: Locale) {
  return providerLabels[provider.provider]?.[locale] ?? provider.provider;
}

export function LoginView() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { applyDefaultLocale, locale, t } = useI18n();
  const [mockRoleKey, setMockRoleKey] = useState(
    MOCK_ROLE_OPTIONS[0]?.roleKey,
  );
  const [identifier, setIdentifier] = useState(
    OPENMOLE_MOCK_MODE
      ? MOCK_ROLE_OPTIONS[0]?.email ?? ''
      : readRememberedLoginIdentifier(),
  );
  const [rememberAccount, setRememberAccount] = useState(
    !OPENMOLE_MOCK_MODE && Boolean(readRememberedLoginIdentifier()),
  );
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [password, setPassword] = useState(
    OPENMOLE_MOCK_MODE ? 'demo-password' : '',
  );
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<string>();
  const [mfaChallenge, setMfaChallenge] = useState<MfaRequiredResponse>();
  const configQuery = useQuery({
    queryKey: ['auth-public-config'],
    queryFn: getPublicLoginConfig,
    staleTime: 15_000,
  });
  const siteSettingsQuery = useQuery({
    queryKey: ['public-site-settings'],
    queryFn: ({ signal }) => getPublicSiteSettings(signal),
    staleTime: 60_000,
    retry: false,
  });

  const config = configQuery.data;
  const siteSettings = siteSettingsQuery.data;
  const brandName = siteSettings?.brandName || 'OpenMole';
  const brandLogoUrl = siteSettings?.logoUrl || null;
  const configFailed = configQuery.isError && !config;
  const passwordEnabled = config
    ? config.emailPasswordEnabled
    : configFailed;
  const oauthProviders = config?.oauthProviders ?? [];
  const noConfiguredLogin =
    Boolean(config) && !passwordEnabled && oauthProviders.length === 0;
  const registrationAvailable =
    Boolean(config?.registrationEnabled) &&
    Boolean(siteSettings?.registrationAppId) &&
    !siteSettings?.maintenanceEnabled;
  const resetNotice =
    (location.state as { notice?: string } | null)?.notice === 'password-reset';

  useEffect(() => {
    const defaultLocale = siteSettings?.defaultLocale;
    if (defaultLocale === 'zh-CN' || defaultLocale === 'en-US') {
      applyDefaultLocale(defaultLocale);
    }
  }, [applyDefaultLocale, siteSettings?.defaultLocale]);

  useEffect(() => {
    applySiteBranding(siteSettings, locale);
  }, [locale, siteSettings]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!passwordEnabled || loading) return;
    const normalizedIdentifier = identifier.trim();
    if (!normalizedIdentifier) return;
    setError(undefined);
    setLoading(true);
    try {
      const result = await login(normalizedIdentifier, password);
      if (!OPENMOLE_MOCK_MODE) {
        saveRememberedLoginIdentifier(
          normalizedIdentifier,
          rememberAccount,
        );
      }
      if ('mfaRequired' in result) {
        setPassword('');
        setMfaChallenge(result);
        return;
      }
      auth.signIn(result);
      navigate('/');
    } catch (err) {
      setError(formatError(err, locale));
    } finally {
      setLoading(false);
    }
  }

  function startOAuth(provider: PublicOAuthProvider) {
    if (oauthLoading) return;
    setError(undefined);
    setOauthLoading(provider.provider);
    window.location.assign(getOAuthStartUrl(provider.provider));
  }

  function selectMockRole(option: (typeof MOCK_ROLE_OPTIONS)[number]) {
    setMockRoleKey(option.roleKey);
    setIdentifier(option.email);
    setPassword('demo-password');
    setPasswordVisible(false);
    setError(undefined);
    setMfaChallenge(undefined);
  }

  return (
    <main className="login-screen">
      <section className="login-panel">
        <div className="login-panel-header">
          <div className="brand-row">
            {brandLogoUrl ? (
              <img className="brand-logo" src={brandLogoUrl} alt="" />
            ) : (
              <span className="brand-mark">{brandInitial(brandName)}</span>
            )}
            <div>
              <h1>{brandName}</h1>
              <p>{t('login.subtitle')}</p>
            </div>
          </div>
          <UiPreferencesControls compact />
        </div>

        {OPENMOLE_MOCK_MODE ? (
          <section className="mock-login-panel" aria-label="Mock 演示角色">
            <div className="mock-login-heading">
              <span className="mock-login-badge">MOCK</span>
              <div>
                <strong>零后端演示模式</strong>
                <p>
                  数据来自浏览器内存，不会请求 API。写操作仅在当前页面生命周期内生效，刷新后恢复初始演示数据。
                </p>
              </div>
            </div>
            <div className="mock-role-grid">
              {MOCK_ROLE_OPTIONS.map((option) => (
                <button
                  key={option.roleKey}
                  type="button"
                  className={`mock-role-option${
                    mockRoleKey === option.roleKey ? ' is-active' : ''
                  }`}
                  aria-pressed={mockRoleKey === option.roleKey}
                  aria-label={`演示角色：${option.label}`}
                  onClick={() => selectMockRole(option)}
                >
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
                  <small>{option.email}</small>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {siteSettings?.maintenanceEnabled ? (
          <div className="maintenance-banner" role="status">
            <AlertTriangle size={18} />
            <span>
              <strong>
                {locale === 'en-US'
                  ? 'Maintenance mode is active'
                  : '站点处于维护模式'}
              </strong>
              <small>
                {siteSettings.maintenanceMessage ||
                  (locale === 'en-US'
                    ? 'Only administrator recovery entry points are available.'
                    : '当前仅保留管理员登录与恢复入口。')}
              </small>
            </span>
          </div>
        ) : null}

        {mfaChallenge ? (
          <MfaChallengePanel
            challenge={mfaChallenge}
            onComplete={(session) => {
              auth.signIn(session);
              navigate('/');
            }}
            onCancel={() => {
              setMfaChallenge(undefined);
              setError(undefined);
            }}
          />
        ) : (
          <>
            {configQuery.isPending ? (
              <div className="login-config-state" role="status">
                <LoaderCircle size={18} className="spin-icon" />
                <span>
                  <strong>{t('login.configLoadingTitle')}</strong>
                  <small>{t('login.configLoadingDescription')}</small>
                </span>
              </div>
            ) : null}

            {configFailed ? (
              <div className="login-config-warning" role="status">
                <AlertTriangle size={18} />
                <span>
                  <strong>{t('login.configFailedTitle')}</strong>
                  <small>{t('login.configFailedDescription')}</small>
                </span>
                <button
                  type="button"
                  className="login-config-retry"
                  onClick={() => void configQuery.refetch()}
                >
                  {t('common.retry')}
                </button>
              </div>
            ) : null}

            {config && !passwordEnabled ? (
              <div
                className="login-config-state login-config-disabled"
                role="status"
              >
                <KeyRound size={18} />
                <span>
                  <strong>{t('login.passwordDisabledTitle')}</strong>
                  <small>{t('login.passwordDisabledDescription')}</small>
                </span>
              </div>
            ) : null}

            {passwordEnabled && !configQuery.isPending ? (
              <form className="login-form" onSubmit={onSubmit}>
                {resetNotice ? (
                  <div className="auth-notice-success" role="status">
                    <strong>{t('auth.resetSuccessTitle')}</strong>
                    <small>{t('auth.resetSuccessLoginNotice')}</small>
                  </div>
                ) : null}
                <div className="login-field">
                  <label htmlFor="login-identifier">
                    {t('login.identifier')}
                  </label>
                  <input
                    id="login-identifier"
                    required
                    type="text"
                    name="identifier"
                    value={identifier}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    onChange={(event) => setIdentifier(event.target.value)}
                  />
                </div>
                <div className="login-field">
                  <label htmlFor="login-password">
                    {t('login.password')}
                  </label>
                  <span className="login-password-control">
                    <input
                      id="login-password"
                      required
                      name="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      type={passwordVisible ? 'text' : 'password'}
                      autoComplete="current-password"
                      minLength={config?.passwordMinLength}
                    />
                    <button
                      type="button"
                      className="login-password-toggle"
                      aria-label={t(
                        passwordVisible
                          ? 'login.hidePassword'
                          : 'login.showPassword',
                      )}
                      aria-pressed={passwordVisible}
                      onClick={() =>
                        setPasswordVisible((visible) => !visible)
                      }
                    >
                      {passwordVisible ? (
                        <EyeOff size={17} aria-hidden="true" />
                      ) : (
                        <Eye size={17} aria-hidden="true" />
                      )}
                    </button>
                  </span>
                  {config ? (
                    <small className="login-password-hint">
                      {t('login.passwordHint', {
                        count: config.passwordMinLength,
                      })}
                    </small>
                  ) : null}
                </div>
                {!OPENMOLE_MOCK_MODE ? (
                  <div className="login-remember-row">
                    <label className="login-remember">
                      <input
                        type="checkbox"
                        checked={rememberAccount}
                        onChange={(event) =>
                          setRememberAccount(event.target.checked)
                        }
                      />
                      <span>{t('login.rememberAccount')}</span>
                    </label>
                    <small className="login-remember-help">
                      {t('login.rememberAccountHelp')}
                    </small>
                  </div>
                ) : null}
                <div className="login-forgot-row">
                  <Link to="/auth/forgot-password">
                    {t('login.forgotPassword')}
                  </Link>
                  {registrationAvailable ? (
                    <Link to="/auth/register">
                      {locale === 'en-US' ? 'Create account' : '创建账号'}
                    </Link>
                  ) : null}
                </div>
                {error ? <p className="form-error">{error}</p> : null}
                <button
                  type="submit"
                  className="primary-button"
                  disabled={loading}
                >
                  <Shield size={18} />
                  {loading ? t('login.loggingIn') : t('login.submit')}
                </button>
              </form>
            ) : null}

            {oauthProviders.length ? (
              <section
                className="login-oauth-section"
                aria-label={t('login.oauthDivider')}
              >
                <div className="login-section-divider">
                  <span>{t('login.oauthDivider')}</span>
                </div>
                <div className="login-oauth-list">
                  {oauthProviders.map((provider) => (
                    <button
                      key={provider.provider}
                      type="button"
                      className="login-oauth-button"
                      disabled={Boolean(oauthLoading)}
                      aria-busy={oauthLoading === provider.provider}
                      onClick={() => startOAuth(provider)}
                    >
                      <span className="login-oauth-mark" aria-hidden="true">
                        {providerLabel(provider, locale)
                          .slice(0, 1)
                          .toUpperCase()}
                      </span>
                      <span>
                        <strong>{providerLabel(provider, locale)}</strong>
                        <small>
                          {oauthLoading === provider.provider
                            ? t('login.redirecting')
                            : t('login.oauthVerified')}
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="login-oauth-note">{t('login.oauthNote')}</p>
              </section>
            ) : null}

            {noConfiguredLogin ? (
              <div className="login-config-error" role="alert">
                <AlertTriangle size={18} />
                <span>
                  <strong>{t('login.noMethodTitle')}</strong>
                  <small>{t('login.noMethodDescription')}</small>
                </span>
              </div>
            ) : null}
          </>
        )}
      </section>
    </main>
  );
}
