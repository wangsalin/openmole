import { AlertTriangle, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { exchangeOAuthCode } from '../../api';
import { useAuth } from '../../AuthContext';
import { formatError } from '../../shared/utils/format';
import type { AuthSession } from '../../types';
import type { MfaRequiredResponse } from '../../types/mfa';
import { MfaChallengePanel } from './MfaChallengePanel';

const callbackErrors: Record<string, string> = {
  oauth_cancelled: '已取消服务商授权。',
  oauth_registration_disabled: '该邮箱尚无账号，且当前未开放注册。',
  oauth_session_expired: '本次授权已过期或被重复使用，请重新登录。',
  oauth_email_unverified: '服务商未返回已验证邮箱，无法完成登录。',
  oauth_account_inactive: '关联账号已停用或删除，请联系平台管理员。',
  oauth_account_conflict: '该邮箱存在多个账号，请先联系管理员完成账号合并。',
  oauth_unavailable: 'OAuth 登录暂不可用，请联系平台管理员。',
  oauth_failed: 'OAuth 登录失败，请重新尝试。',
};

export function OAuthCallbackPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const started = useRef(false);
  const [error, setError] = useState<string>();
  const [mfaChallenge, setMfaChallenge] = useState<MfaRequiredResponse>();

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const errorCode = params.get('error');
    const requestId = params.get('request_id');
    const errorDetail = requestId ? `（请求 ID: ${requestId}）` : '';

    navigate('/auth/oauth/callback', { replace: true });
    if (errorCode) {
      setError(
        `${callbackErrors[errorCode] ?? callbackErrors.oauth_failed}${errorDetail}`,
      );
      return;
    }
    if (!code) {
      setError('回调缺少一次性交换码，请重新登录。');
      return;
    }

    void exchangeOAuthCode(code)
      .then((result) => {
        if ('mfaRequired' in result) {
          setMfaChallenge(result);
          return;
        }
        const session: AuthSession = result;
        auth.signIn(session);
        navigate('/', { replace: true });
      })
      .catch((reason: unknown) => {
        setError(formatError(reason));
      });
  }, [
    auth.signIn,
    location.search,
    navigate,
  ]);

  return (
    <main className="login-screen">
      <section className="login-panel">
        <div className="brand-row">
          <span className="brand-mark">OM</span>
          <div>
            <h1>OpenMole</h1>
            <p>OAuth 登录</p>
          </div>
        </div>
        {mfaChallenge ? (
          <MfaChallengePanel
            challenge={mfaChallenge}
            onComplete={(session) => {
              auth.signIn(session);
              navigate('/', { replace: true });
            }}
            onCancel={() => navigate('/', { replace: true })}
          />
        ) : error ? (
          <div className="login-config-error" role="alert">
            <AlertTriangle size={20} />
            <span>
              <strong>无法完成登录</strong>
              <small>{error}</small>
            </span>
            <button
              type="button"
              className="primary-button"
              onClick={() => navigate('/', { replace: true })}
            >
              返回登录
            </button>
          </div>
        ) : (
          <div className="login-config-state" role="status">
            <LoaderCircle size={20} className="spin-icon" />
            <span>
              <strong>正在完成安全登录</strong>
              <small>正在验证一次性交换码并创建管理端会话。</small>
            </span>
          </div>
        )}
      </section>
    </main>
  );
}
