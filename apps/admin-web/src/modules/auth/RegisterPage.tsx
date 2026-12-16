import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  UserPlus,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import {
  getPublicLoginConfig,
  registerAccount,
} from '../../api/modules/auth';
import { getPublicSiteSettings } from '../../api/modules/site-settings';
import { useI18n } from '../../shared/i18n/I18nContext';
import { formatError } from '../../shared/utils/format';
import { AuthLifecycleShell } from './AuthLifecycleShell';

export function RegisterPage() {
  const { locale, t } = useI18n();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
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
  const mutation = useMutation({
    mutationFn: registerAccount,
  });

  const passwordMinLength = configQuery.data?.passwordMinLength ?? 8;
  const registrationAvailable =
    configQuery.data?.registrationEnabled &&
    Boolean(siteSettingsQuery.data?.registrationAppId) &&
    !siteSettingsQuery.data?.maintenanceEnabled;
  const passwordMismatch =
    Boolean(confirmPassword) && password !== confirmPassword;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending || !registrationAvailable || passwordMismatch) {
      return;
    }
    mutation.mutate({
      email: email.trim(),
      password,
      workspaceName: workspaceName.trim(),
      displayName: displayName.trim() || undefined,
    });
  }

  return (
    <AuthLifecycleShell
      title={
        locale === 'en-US' ? 'Create your workspace' : '创建你的工作空间'
      }
      description={
        locale === 'en-US'
          ? 'Create an account and a tenant workspace for this deployment.'
          : '创建账号，并在当前部署中建立独立租户工作空间。'
      }
    >
      {configQuery.isPending || siteSettingsQuery.isPending ? (
        <div className="login-config-state" role="status">
          <LoaderCircle size={18} className="spin-icon" />
          <span>
            <strong>{t('login.configLoadingTitle')}</strong>
            <small>{t('login.configLoadingDescription')}</small>
          </span>
        </div>
      ) : null}

      {!configQuery.isPending &&
      !siteSettingsQuery.isPending &&
      !registrationAvailable ? (
        <div className="auth-status-card is-danger" role="status">
          <AlertTriangle size={20} />
          <div>
            <h3>
              {locale === 'en-US'
                ? 'Registration is unavailable'
                : '当前未开放注册'}
            </h3>
            <p>
              {siteSettingsQuery.data?.maintenanceEnabled
                ? siteSettingsQuery.data.maintenanceMessage
                : locale === 'en-US'
                  ? 'The administrator has not enabled self-service registration or configured a target app.'
                  : '管理员尚未开放自助注册，或尚未配置注册目标应用。'}
            </p>
          </div>
        </div>
      ) : null}

      {mutation.isSuccess ? (
        <div className="auth-status-card is-success" role="status">
          <CheckCircle2 size={22} />
          <div>
            <h3>
              {locale === 'en-US'
                ? 'Check your email'
                : '请查收验证邮件'}
            </h3>
            <p>
              {locale === 'en-US'
                ? 'If the address can be registered, we created the account and workspace and sent a verification link.'
                : '如果该邮箱可以注册，账号与工作空间已经创建，验证链接已发送。'}
            </p>
            <div className="auth-status-actions">
              <a className="ghost-button auth-link-button" href="#/">
                {locale === 'en-US' ? 'Return to sign in' : '返回登录'}
              </a>
            </div>
          </div>
        </div>
      ) : null}

      {!mutation.isSuccess && registrationAvailable ? (
        <form className="login-form auth-lifecycle-form" onSubmit={onSubmit}>
          <label>
            {locale === 'en-US' ? 'Workspace name' : '工作空间名称'}
            <input
              required
              value={workspaceName}
              maxLength={100}
              autoComplete="organization"
              autoFocus
              placeholder={
                locale === 'en-US' ? 'Acme AI' : '例如：星河智能'
              }
              onChange={(event) => setWorkspaceName(event.target.value)}
            />
          </label>
          <label>
            {locale === 'en-US' ? 'Your name' : '联系人姓名'}
            <input
              value={displayName}
              maxLength={80}
              autoComplete="name"
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>
          <label>
            {locale === 'en-US' ? 'Email' : '邮箱'}
            <input
              required
              type="email"
              value={email}
              maxLength={320}
              autoComplete="email"
              placeholder="name@example.com"
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            {locale === 'en-US' ? 'Password' : '密码'}
            <input
              required
              type="password"
              value={password}
              minLength={passwordMinLength}
              autoComplete="new-password"
              onChange={(event) => setPassword(event.target.value)}
            />
            <small className="login-password-hint">
              {locale === 'en-US'
                ? `At least ${passwordMinLength} characters.`
                : `至少 ${passwordMinLength} 个字符。`}
            </small>
          </label>
          <label>
            {locale === 'en-US' ? 'Confirm password' : '确认密码'}
            <input
              required
              type="password"
              value={confirmPassword}
              minLength={passwordMinLength}
              autoComplete="new-password"
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
          {passwordMismatch ? (
            <p className="form-error">
              {locale === 'en-US'
                ? 'Passwords do not match.'
                : '两次输入的密码不一致。'}
            </p>
          ) : null}
          {mutation.error ? (
            <p className="form-error" role="alert">
              {formatError(mutation.error, locale)}
            </p>
          ) : null}
          <button
            type="submit"
            className="primary-button"
            disabled={
              mutation.isPending ||
              passwordMismatch ||
              !email.trim() ||
              !workspaceName.trim() ||
              password.length < passwordMinLength
            }
          >
            {mutation.isPending ? (
              <LoaderCircle size={18} className="spin-icon" />
            ) : (
              <UserPlus size={18} />
            )}
            {mutation.isPending
              ? locale === 'en-US'
                ? 'Creating workspace...'
                : '正在创建工作空间...'
              : locale === 'en-US'
                ? 'Create account'
                : '创建账号'}
          </button>
        </form>
      ) : null}
    </AuthLifecycleShell>
  );
}
