import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api';
import { getPublicLoginConfig, resetPassword } from '../../api/modules/auth';
import { useAuth } from '../../AuthContext';
import { useI18n } from '../../shared/i18n/I18nContext';
import { formatError } from '../../shared/utils/format';
import { AuthLifecycleShell } from './AuthLifecycleShell';

function utf8ByteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

export function ResetPasswordPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const token = new URLSearchParams(location.search).get('token')?.trim() ?? '';
  const configQuery = useQuery({
    queryKey: ['auth-public-config'],
    queryFn: getPublicLoginConfig,
    staleTime: 15_000,
  });
  const minimumLength = configQuery.data?.passwordMinLength ?? 8;
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [validationError, setValidationError] = useState<string>();
  const mutation = useMutation({
    mutationFn: (nextPassword: string) => resetPassword(token, nextPassword),
    onSuccess: () => {
      auth.signOut();
      navigate('/', {
        replace: true,
        state: { notice: 'password-reset' },
      });
    },
  });

  const errorCode =
    mutation.error instanceof ApiError ? mutation.error.body?.code : undefined;
  const invalidLink =
    token.length < 32 ||
    errorCode === 'PASSWORD_RESET_INVALID' ||
    errorCode === 'PASSWORD_RESET_DISABLED';

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setValidationError(undefined);
    if (password.length < minimumLength) {
      setValidationError(t('auth.passwordHint', { count: minimumLength }));
      return;
    }
    if (utf8ByteLength(password) > 72) {
      setValidationError(t('auth.passwordHint', { count: minimumLength }));
      return;
    }
    if (password !== confirmPassword) {
      setValidationError(t('auth.passwordMismatch'));
      return;
    }
    mutation.mutate(password);
  }

  return (
    <AuthLifecycleShell
      title={t('auth.resetTitle')}
      description={t('auth.resetDescription')}
    >
      {invalidLink ? (
        <div className="auth-status-card is-danger" role="alert">
          <AlertTriangle size={22} />
          <div>
            <h3>{t('auth.invalidResetTitle')}</h3>
            <p>
              {errorCode === 'PASSWORD_RESET_DISABLED'
                ? formatError(mutation.error, locale)
                : t('auth.invalidResetDescription')}
            </p>
            <div className="auth-status-actions">
              <Link
                to="/auth/forgot-password"
                className="primary-button auth-link-button"
              >
                <KeyRound size={16} />
                {t('auth.requestNewLink')}
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <form className="login-form auth-lifecycle-form" onSubmit={onSubmit}>
          <label>
            {t('auth.newPassword')}
            <input
              required
              type="password"
              value={password}
              autoComplete="new-password"
              autoFocus
              minLength={minimumLength}
              maxLength={256}
              disabled={mutation.isPending}
              onChange={(event) => {
                setPassword(event.target.value);
                setValidationError(undefined);
              }}
            />
            <small className="login-password-hint">
              {t('auth.passwordHint', { count: minimumLength })}
            </small>
          </label>
          <label>
            {t('auth.confirmPassword')}
            <input
              required
              type="password"
              value={confirmPassword}
              autoComplete="new-password"
              minLength={minimumLength}
              maxLength={256}
              disabled={mutation.isPending}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setValidationError(undefined);
              }}
            />
          </label>
          {validationError || mutation.error ? (
            <p className="form-error" role="alert">
              {validationError ?? formatError(mutation.error, locale)}
            </p>
          ) : null}
          <button
            type="submit"
            className="primary-button"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? (
              <LoaderCircle size={18} className="spin-icon" />
            ) : (
              <ShieldCheck size={18} />
            )}
            {mutation.isPending ? t('auth.resetting') : t('auth.resetSubmit')}
          </button>
        </form>
      )}
    </AuthLifecycleShell>
  );
}
