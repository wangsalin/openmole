import { useMutation } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  MailCheck,
  Send,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  resendEmailVerification,
  verifyEmail,
} from '../../api/modules/auth';
import { useAuth } from '../../AuthContext';
import { useI18n } from '../../shared/i18n/I18nContext';
import { formatError } from '../../shared/utils/format';
import { AuthLifecycleShell } from './AuthLifecycleShell';

type VerifyState = 'verifying' | 'success' | 'invalid';

export function VerifyEmailPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const token = new URLSearchParams(location.search).get('token')?.trim() ?? '';
  const started = useRef(false);
  const [state, setState] = useState<VerifyState>(
    token.length >= 32 ? 'verifying' : 'invalid',
  );
  const [verifyError, setVerifyError] = useState<unknown>();
  const resendMutation = useMutation({
    mutationFn: resendEmailVerification,
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (token.length < 32) {
      setState('invalid');
      return;
    }
    void verifyEmail(token)
      .then(() => {
        setState('success');
        navigate('/auth/verify-email', { replace: true });
      })
      .catch((error: unknown) => {
        setVerifyError(error);
        setState('invalid');
      });
  }, [navigate, token]);

  function resend() {
    resendMutation.mutate();
  }

  return (
    <AuthLifecycleShell
      title={t('auth.emailVerificationTitle')}
      description={
        state === 'success'
          ? t('auth.verifySuccessDescription')
          : state === 'invalid'
            ? t('auth.verifyInvalidDescription')
            : t('auth.verifyingDescription')
      }
    >
      {state === 'verifying' ? (
        <div className="auth-status-card" role="status">
          <LoaderCircle size={22} className="spin-icon" />
          <div>
            <h3>{t('auth.verifyingTitle')}</h3>
            <p>{t('auth.verifyingDescription')}</p>
          </div>
        </div>
      ) : null}

      {state === 'success' ? (
        <div className="auth-status-card is-success" role="status">
          <CheckCircle2 size={22} />
          <div>
            <h3>{t('auth.verifySuccessTitle')}</h3>
            <p>{t('auth.verifySuccessDescription')}</p>
            <div className="auth-status-actions">
              {auth.token ? (
                <>
                  <Link
                    to="/security"
                    className="primary-button auth-link-button"
                  >
                    <MailCheck size={16} />
                    {t('auth.openSecurity')}
                  </Link>
                  <Link
                    to="/"
                    className="ghost-button auth-link-button"
                  >
                    {t('auth.goToConsole')}
                  </Link>
                </>
              ) : (
                <Link
                  to="/"
                  className="primary-button auth-link-button"
                >
                  {t('auth.returnLogin')}
                </Link>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {state === 'invalid' ? (
        <div className="auth-status-card is-danger" role="alert">
          <AlertTriangle size={22} />
          <div>
            <h3>{t('auth.verifyInvalidTitle')}</h3>
            <p>{t('auth.verifyInvalidDescription')}</p>
            {verifyError ? (
              <p className="form-error">{formatError(verifyError, locale)}</p>
            ) : null}
            {resendMutation.isSuccess ? (
              <p className="form-success" role="status">
                {resendMutation.data?.alreadyVerified
                  ? t('auth.verificationAlreadyVerified')
                  : t('auth.verificationSent')}
              </p>
            ) : null}
            {resendMutation.error ? (
              <p className="form-error" role="alert">
                {formatError(resendMutation.error, locale)}
              </p>
            ) : null}
            <div className="auth-status-actions">
              {auth.token ? (
                <button
                  type="button"
                  className="primary-button"
                  disabled={resendMutation.isPending}
                  onClick={resend}
                >
                  {resendMutation.isPending ? (
                    <LoaderCircle size={16} className="spin-icon" />
                  ) : (
                    <Send size={16} />
                  )}
                  {resendMutation.isPending
                    ? t('auth.resendingVerification')
                    : t('auth.resendVerification')}
                </button>
              ) : null}
              <Link
                to="/"
                className="ghost-button auth-link-button"
              >
                {t('auth.returnLogin')}
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </AuthLifecycleShell>
  );
}
