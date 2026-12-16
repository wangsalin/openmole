import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  confirmRequiredMfaEnrollment,
  startRequiredMfaEnrollment,
  verifyMfaLogin,
} from '../../api/modules/mfa';
import type { AuthSession } from '../../types';
import type {
  MfaEnrollmentStart,
  MfaMethod,
  MfaRequiredResponse,
} from '../../types/mfa';
import { formatError } from '../../shared/utils/format';
import './mfa.css';

type PendingAction = 'verify' | 'start-enrollment' | 'confirm-enrollment';

function secondsUntil(value: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(value) - now) / 1000));
}

function countdownLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function RecoveryCodes({
  codes,
  onContinue,
}: {
  codes: string[];
  onContinue(): void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string>();

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      setCopyError(undefined);
    } catch {
      setCopyError('浏览器未允许写入剪贴板，请手动保存恢复码。');
    }
  }

  return (
    <div className="mfa-login-shell">
      <div className="mfa-warning">
        <AlertTriangle size={19} />
        <span>
          恢复码只展示这一次。每个恢复码只能使用一次，请离线保存，不要发送到聊天工具。
        </span>
      </div>
      <ul className="mfa-recovery-codes" aria-label="MFA 恢复码">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      {copyError ? <div className="mfa-error">{copyError}</div> : null}
      <div className="mfa-form-actions">
        <button className="ghost-button" type="button" onClick={() => void copyCodes()}>
          <Copy size={16} />
          {copied ? '已复制' : '复制全部'}
        </button>
        <button className="primary-button" type="button" onClick={onContinue}>
          <CheckCircle2 size={17} />
          我已安全保存，继续进入管理台
        </button>
      </div>
    </div>
  );
}

export function MfaChallengePanel({
  challenge,
  onComplete,
  onCancel,
}: {
  challenge: MfaRequiredResponse;
  onComplete(session: AuthSession): void;
  onCancel(): void;
}) {
  const [method, setMethod] = useState<MfaMethod>('totp');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<PendingAction>();
  const [enrollment, setEnrollment] = useState<MfaEnrollmentStart>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [completedSession, setCompletedSession] = useState<AuthSession>();
  const [now, setNow] = useState(Date.now());
  const [copiedSecret, setCopiedSecret] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const secondsRemaining = useMemo(
    () => secondsUntil(challenge.expiresAt, now),
    [challenge.expiresAt, now],
  );
  const expired = secondsRemaining === 0;
  const canUseRecoveryCode = challenge.methods.includes('recovery_code');

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (pending || expired) return;
    setError(undefined);
    setPending('verify');
    try {
      const session = await verifyMfaLogin({
        challengeToken: challenge.challengeToken,
        code: code.trim(),
        method,
      });
      onComplete(session);
    } catch (reason) {
      setCode('');
      setError(formatError(reason));
    } finally {
      setPending(undefined);
    }
  }

  async function startEnrollment() {
    if (pending || expired) return;
    setError(undefined);
    setPending('start-enrollment');
    try {
      setEnrollment(
        await startRequiredMfaEnrollment(challenge.challengeToken),
      );
    } catch (reason) {
      setError(formatError(reason));
    } finally {
      setPending(undefined);
    }
  }

  async function confirmEnrollment(event: FormEvent) {
    event.preventDefault();
    if (pending || expired) return;
    setError(undefined);
    setPending('confirm-enrollment');
    try {
      const session = await confirmRequiredMfaEnrollment(
        challenge.challengeToken,
        code.trim(),
      );
      setCompletedSession(session);
      setRecoveryCodes(session.recoveryCodes);
      setCode('');
    } catch (reason) {
      setCode('');
      setError(formatError(reason));
    } finally {
      setPending(undefined);
    }
  }

  async function copySecret() {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.secret);
      setCopiedSecret(true);
      setError(undefined);
    } catch {
      setError('浏览器未允许写入剪贴板，请手动抄写密钥。');
    }
  }

  if (recoveryCodes.length && completedSession) {
    return (
      <RecoveryCodes
        codes={recoveryCodes}
        onContinue={() => onComplete(completedSession)}
      />
    );
  }

  if (challenge.enrollmentRequired && enrollment) {
    return (
      <div className="mfa-login-shell">
        <div className="mfa-login-head">
          <div>
            <h2>绑定身份验证器</h2>
            <p>当前安全策略要求先完成 TOTP 绑定，验证通过后才会签发正式登录会话。</p>
          </div>
          <span className={`mfa-countdown ${expired ? 'expired' : ''}`}>
            <Clock3 size={13} /> {expired ? '已过期' : countdownLabel(secondsRemaining)}
          </span>
        </div>
        <ol className="mfa-steps">
          <li>在身份验证器中添加账号，可扫描 otpauth 二维码或手动输入密钥。</li>
          <li>输入身份验证器当前生成的 6 位验证码。</li>
          <li>确认后立即保存一次性恢复码，再进入管理台。</li>
        </ol>
        <div className="mfa-secret-box">
          <span>手动密钥</span>
          <code className="mfa-secret-value">{enrollment.secret}</code>
          <span className="mfa-uri">{enrollment.otpauthUri}</span>
          <button
            className="ghost-button"
            type="button"
            onClick={() => void copySecret()}
          >
            <Copy size={15} />
            {copiedSecret ? '密钥已复制' : '复制密钥'}
          </button>
        </div>
        <form className="mfa-login-form" onSubmit={confirmEnrollment}>
          <label>
            <span>6 位验证码</span>
            <input
              className="mfa-code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              disabled={expired || Boolean(pending)}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
              }
            />
          </label>
          {error ? <div className="mfa-error">{error}</div> : null}
          <div className="mfa-form-actions">
            <button
              className="primary-button"
              type="submit"
              disabled={expired || Boolean(pending) || code.length !== 6}
            >
              {pending === 'confirm-enrollment' ? (
                <LoaderCircle size={17} className="spin-icon" />
              ) : (
                <ShieldCheck size={17} />
              )}
              验证并完成绑定
            </button>
            <button className="ghost-button" type="button" onClick={onCancel}>
              返回登录
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (challenge.enrollmentRequired) {
    return (
      <div className="mfa-login-shell">
        <div className="mfa-login-head">
          <div>
            <h2>需要绑定第二因子</h2>
            <p>平台已强制启用多因素认证。绑定身份验证器后，本次登录才会继续。</p>
          </div>
          <span className={`mfa-countdown ${expired ? 'expired' : ''}`}>
            <Clock3 size={13} /> {expired ? '已过期' : countdownLabel(secondsRemaining)}
          </span>
        </div>
        {error ? <div className="mfa-error">{error}</div> : null}
        <div className="mfa-form-actions">
          <button
            className="primary-button"
            type="button"
            disabled={expired || Boolean(pending)}
            onClick={() => void startEnrollment()}
          >
            {pending === 'start-enrollment' ? (
              <LoaderCircle size={17} className="spin-icon" />
            ) : (
              <KeyRound size={17} />
            )}
            开始绑定
          </button>
          <button className="ghost-button" type="button" onClick={onCancel}>
            返回登录
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="mfa-login-shell" onSubmit={verify}>
      <div className="mfa-login-head">
        <div>
          <h2>完成第二因子验证</h2>
          <p>输入身份验证器中的动态验证码，或使用一次性恢复码。</p>
        </div>
        <span className={`mfa-countdown ${expired ? 'expired' : ''}`}>
          <Clock3 size={13} /> {expired ? '已过期' : countdownLabel(secondsRemaining)}
        </span>
      </div>
      {canUseRecoveryCode ? (
        <div className="mfa-method-switch" aria-label="验证方式">
          <button
            className={method === 'totp' ? 'active' : ''}
            type="button"
            onClick={() => {
              setMethod('totp');
              setCode('');
              setError(undefined);
            }}
          >
            动态验证码
          </button>
          <button
            className={method === 'recovery_code' ? 'active' : ''}
            type="button"
            onClick={() => {
              setMethod('recovery_code');
              setCode('');
              setError(undefined);
            }}
          >
            恢复码
          </button>
        </div>
      ) : null}
      <label>
        <span>{method === 'totp' ? '6 位动态验证码' : '一次性恢复码'}</span>
        <input
          className={method === 'totp' ? 'mfa-code-input' : ''}
          inputMode={method === 'totp' ? 'numeric' : 'text'}
          autoComplete="one-time-code"
          autoFocus
          required
          minLength={method === 'totp' ? 6 : 19}
          maxLength={method === 'totp' ? 6 : 64}
          value={code}
          disabled={expired || Boolean(pending)}
          placeholder={
            method === 'totp' ? '000000' : 'XXXX-XXXX-XXXX-XXXX-XXXX'
          }
          onChange={(event) => {
            const value = method === 'totp'
              ? event.target.value.replace(/\D/g, '').slice(0, 6)
              : event.target.value.toUpperCase().slice(0, 64);
            setCode(value);
          }}
        />
      </label>
      {error ? <div className="mfa-error">{error}</div> : null}
      {expired ? (
        <div className="mfa-warning">
          <AlertTriangle size={17} />
          本次验证已超时，请返回登录页重新输入密码。
        </div>
      ) : null}
      <div className="mfa-form-actions">
        <button
          className="primary-button"
          type="submit"
          disabled={
            expired ||
            Boolean(pending) ||
            (method === 'totp' ? code.length !== 6 : code.length < 19)
          }
        >
          {pending === 'verify' ? (
            <LoaderCircle size={17} className="spin-icon" />
          ) : (
            <ShieldCheck size={17} />
          )}
          验证并登录
        </button>
        <button className="ghost-button" type="button" onClick={onCancel}>
          返回登录
        </button>
      </div>
    </form>
  );
}
