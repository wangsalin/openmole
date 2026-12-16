import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Mail,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { forgotPassword, getPublicLoginConfig } from '../../api/modules/auth';
import { useI18n } from '../../shared/i18n/I18nContext';
import { formatError } from '../../shared/utils/format';
import { AuthLifecycleShell } from './AuthLifecycleShell';

export function ForgotPasswordPage() {
  const { locale, t } = useI18n();
  const [email, setEmail] = useState('');
  const configQuery = useQuery({
    queryKey: ['auth-public-config'],
    queryFn: getPublicLoginConfig,
    staleTime: 15_000,
  });
  const mutation = useMutation({
    mutationFn: (value: string) => forgotPassword(value),
  });
  const passwordEnabled = configQuery.data
    ? configQuery.data.emailPasswordEnabled
    : configQuery.isError;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const normalized = email.trim();
    if (!normalized || mutation.isPending) return;
    mutation.mutate(normalized);
  }

  return (
    <AuthLifecycleShell
      title={t('auth.forgotTitle')}
      description={t('auth.forgotDescription')}
    >
      {configQuery.isPending ? (
        <div className="login-config-state" role="status">
          <LoaderCircle size={18} className="spin-icon" />
          <span>
            <strong>{t('login.configLoadingTitle')}</strong>
            <small>{t('login.configLoadingDescription')}</small>
          </span>
        </div>
      ) : null}

      {!configQuery.isPending && !passwordEnabled ? (
        <div className="auth-status-card is-danger" role="status">
          <AlertTriangle size={20} />
          <div>
            <h3>{t('login.passwordDisabledTitle')}</h3>
            <p>{t('login.passwordDisabledDescription')}</p>
          </div>
        </div>
      ) : null}

      {mutation.isSuccess ? (
        <div className="auth-status-card is-success" role="status">
          <CheckCircle2 size={22} />
          <div>
            <h3>{t('auth.forgotSuccessTitle')}</h3>
            <p>{t('auth.forgotSuccessDescription')}</p>
            <div className="auth-status-actions">
              <button
                type="button"
                className="ghost-button"
                onClick={() => mutation.reset()}
              >
                {t('auth.forgotUseDifferentEmail')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {!mutation.isSuccess &&
      !configQuery.isPending &&
      passwordEnabled ? (
        <form className="login-form auth-lifecycle-form" onSubmit={onSubmit}>
          <label>
            {t('auth.emailLabel')}
            <input
              required
              type="email"
              value={email}
              autoComplete="email"
              autoFocus
              maxLength={320}
              disabled={mutation.isPending}
              placeholder="name@example.com"
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          {mutation.error ? (
            <p className="form-error" role="alert">
              {formatError(mutation.error, locale)}
            </p>
          ) : null}
          <button
            type="submit"
            className="primary-button"
            disabled={mutation.isPending || !email.trim()}
          >
            {mutation.isPending ? (
              <LoaderCircle size={18} className="spin-icon" />
            ) : (
              <Mail size={18} />
            )}
            {mutation.isPending
              ? t('auth.sendingResetLink')
              : t('auth.sendResetLink')}
          </button>
        </form>
      ) : null}
    </AuthLifecycleShell>
  );
}
