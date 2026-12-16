import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  confirmMfaEnrollment,
  disableMfa,
  getMfaStatus,
  regenerateMfaRecoveryCodes,
  startMfaEnrollment,
} from '../../api/modules/mfa';
import { useAuth } from '../../AuthContext';
import { Page } from '../../shared/ui/Page';
import { formatCell, formatError } from '../../shared/utils/format';
import type {
  MfaEnrollmentStart,
  MfaMethod,
} from '../../types/mfa';
import './mfa.css';

type SensitiveAction = 'regenerate' | 'disable';

const policyLabels = {
  disabled: '全局关闭',
  optional: '用户可选',
  required: '强制启用',
} as const;

function RecoveryCodeSet({
  codes,
  onDismiss,
}: {
  codes: string[];
  onDismiss(): void;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      setError(undefined);
    } catch {
      setError('浏览器未允许写入剪贴板，请手动保存。');
    }
  }

  function downloadCodes() {
    const blob = new Blob(
      [
        'OpenMole MFA recovery codes\n',
        'Each code can be used once. Store this file offline.\n\n',
        codes.join('\n'),
        '\n',
      ],
      { type: 'text/plain;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'openmole-mfa-recovery-codes.txt';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="mfa-panel-card" aria-live="polite">
      <header>
        <div>
          <h2>新的恢复码</h2>
          <p>离开或关闭此区域后将无法再次查看。旧恢复码已经全部失效。</p>
        </div>
        <CheckCircle2 size={22} />
      </header>
      <div className="mfa-warning">
        <AlertTriangle size={18} />
        <span>请离线保存，不要截图发到聊天软件，也不要把恢复码与密码放在同一位置。</span>
      </div>
      <ul className="mfa-recovery-codes" aria-label="新的 MFA 恢复码">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      {error ? <div className="mfa-error">{error}</div> : null}
      <div className="mfa-form-actions">
        <button className="ghost-button" type="button" onClick={() => void copyCodes()}>
          <Copy size={16} />
          {copied ? '已复制' : '复制全部'}
        </button>
        <button className="ghost-button" type="button" onClick={downloadCodes}>
          <Download size={16} />
          下载文本
        </button>
        <button className="primary-button" type="button" onClick={onDismiss}>
          我已安全保存
        </button>
      </div>
    </section>
  );
}

export function UserSecurityPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [setupPassword, setSetupPassword] = useState('');
  const [enrollment, setEnrollment] = useState<MfaEnrollmentStart>();
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [sensitiveAction, setSensitiveAction] = useState<SensitiveAction>();
  const [sensitivePassword, setSensitivePassword] = useState('');
  const [sensitiveCode, setSensitiveCode] = useState('');
  const [method, setMethod] = useState<MfaMethod>('totp');
  const [notice, setNotice] = useState<string>();
  const [copiedSecret, setCopiedSecret] = useState(false);

  const statusQuery = useQuery({
    queryKey: ['mfa-status'],
    queryFn: getMfaStatus,
  });
  const status = statusQuery.data;

  const invalidateStatus = () =>
    queryClient.invalidateQueries({ queryKey: ['mfa-status'] });

  const setup = useMutation({
    mutationFn: startMfaEnrollment,
    onSuccess: (result) => {
      setEnrollment(result);
      setSetupPassword('');
      setEnrollmentCode('');
      setNotice(undefined);
    },
  });

  const confirmSetup = useMutation({
    mutationFn: confirmMfaEnrollment,
    onSuccess: async (result) => {
      setRecoveryCodes(result.recoveryCodes);
      setEnrollment(undefined);
      setEnrollmentCode('');
      setNotice('多因素认证已启用。请立即保存下方恢复码。');
      await invalidateStatus();
    },
  });

  const regenerate = useMutation({
    mutationFn: regenerateMfaRecoveryCodes,
    onSuccess: async (result) => {
      setRecoveryCodes(result.recoveryCodes);
      setSensitiveAction(undefined);
      setSensitivePassword('');
      setSensitiveCode('');
      setNotice('恢复码已重新生成，旧恢复码已全部失效。');
      await invalidateStatus();
    },
  });

  const disable = useMutation({
    mutationFn: disableMfa,
    onSuccess: async () => {
      setRecoveryCodes([]);
      setSensitiveAction(undefined);
      setSensitivePassword('');
      setSensitiveCode('');
      await invalidateStatus();
      auth.signOut();
      navigate('/', { replace: true });
    },
  });

  const activeMutation = regenerate.isPending
    ? regenerate
    : disable.isPending
      ? disable
      : undefined;

  async function copySecret() {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.secret);
      setCopiedSecret(true);
      setup.reset();
    } catch {
      setCopiedSecret(false);
    }
  }

  function submitSetup(event: FormEvent) {
    event.preventDefault();
    setup.mutate(setupPassword);
  }

  function submitEnrollmentConfirmation(event: FormEvent) {
    event.preventDefault();
    confirmSetup.mutate(enrollmentCode);
  }

  function submitSensitiveAction(event: FormEvent) {
    event.preventDefault();
    const payload = {
      currentPassword: sensitivePassword,
      code: sensitiveCode.trim(),
      method,
    };
    if (sensitiveAction === 'regenerate') {
      regenerate.mutate(payload);
    } else if (sensitiveAction === 'disable') {
      disable.mutate(payload);
    }
  }

  const currentError =
    setup.error ??
    confirmSetup.error ??
    regenerate.error ??
    disable.error;

  return (
    <Page
      title="个人安全"
      description="管理当前账号的多因素认证、身份验证器和一次性恢复码。"
      right={
        status ? (
          <span className={`status-badge ${status.enabled ? 'badge-success' : 'badge-warning'}`}>
            {status.enabled ? 'MFA 已启用' : 'MFA 未启用'}
          </span>
        ) : null
      }
    >
      {statusQuery.error ? (
        <section className="mfa-error">
          <AlertTriangle size={18} />
          <span>
            {formatError(statusQuery.error)}
            <button
              className="ghost-button"
              type="button"
              onClick={() => void statusQuery.refetch()}
            >
              重试
            </button>
          </span>
        </section>
      ) : null}
      {notice ? (
        <div className="mfa-success" role="status">
          <CheckCircle2 size={18} />
          {notice}
        </div>
      ) : null}
      {currentError ? (
        <div className="mfa-error" role="alert">
          <AlertTriangle size={18} />
          {formatError(currentError)}
        </div>
      ) : null}

      {recoveryCodes.length ? (
        <RecoveryCodeSet
          codes={recoveryCodes}
          onDismiss={() => setRecoveryCodes([])}
        />
      ) : null}

      {statusQuery.isLoading || !status ? (
        <section className="mfa-panel-card">
          <LoaderCircle size={20} className="spin-icon" />
          正在读取安全设置…
        </section>
      ) : (
        <div className="mfa-security-grid">
          <div className="mfa-security-main">
            <section className="mfa-status-card">
              <div className="mfa-status-copy">
                <span className="mfa-status-icon">
                  {status.enabled ? <ShieldCheck size={25} /> : <ShieldOff size={25} />}
                </span>
                <div>
                  <h2>{status.enabled ? '身份验证器已绑定' : '尚未绑定身份验证器'}</h2>
                  <p>
                    {status.enabled
                      ? `启用时间：${formatCell(status.enrolledAt)}`
                      : '绑定兼容 TOTP 的身份验证器后，登录时需要额外输入动态验证码。'}
                  </p>
                </div>
              </div>
              <div className="mfa-status-meta">
                <span className="status-badge badge-neutral">
                  策略：{policyLabels[status.policy]}
                </span>
                {status.enabled ? (
                  <span className={`status-badge ${status.recoveryCodesRemaining ? 'badge-success' : 'badge-danger'}`}>
                    恢复码 {status.recoveryCodesRemaining}
                  </span>
                ) : null}
              </div>
            </section>

            {status.policy === 'disabled' ? (
              <section className="mfa-panel-card">
                <header>
                  <div>
                    <h2>TOTP 已由平台关闭</h2>
                    <p>当前不能新绑定或重新生成恢复码，登录也不会要求第二因子。</p>
                  </div>
                  <LockKeyhole size={22} />
                </header>
                <div className="mfa-warning">
                  <AlertTriangle size={18} />
                  如需启用，请联系平台超级管理员调整“登录与认证策略”。
                </div>
              </section>
            ) : status.enabled ? (
              <section className="mfa-panel-card">
                <header>
                  <div>
                    <h2>安全操作</h2>
                    <p>重新生成恢复码或停用 MFA 都需要当前密码和第二因子验证。</p>
                  </div>
                  <KeyRound size={22} />
                </header>
                <div className="mfa-form-actions">
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => {
                      regenerate.reset();
                      disable.reset();
                      setSensitiveAction('regenerate');
                    }}
                  >
                    <RefreshCw size={16} />
                    重新生成恢复码
                  </button>
                  <button
                    className="danger-button"
                    type="button"
                    onClick={() => {
                      regenerate.reset();
                      disable.reset();
                      setSensitiveAction('disable');
                    }}
                  >
                    <ShieldOff size={16} />
                    停用多因素认证
                  </button>
                </div>

                {sensitiveAction ? (
                  <form className="mfa-sensitive-form" onSubmit={submitSensitiveAction}>
                    {sensitiveAction === 'disable' ? (
                      <div className="mfa-warning">
                        <AlertTriangle size={18} />
                        停用后当前账号的全部会话会立即失效，所有恢复码也会被删除。
                        {status.policy === 'required'
                          ? ' 平台当前强制 MFA，下次登录时仍需重新绑定。'
                          : ''}
                      </div>
                    ) : null}
                    <label>
                      <span>当前密码</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        required
                        minLength={8}
                        maxLength={72}
                        value={sensitivePassword}
                        disabled={Boolean(activeMutation)}
                        onChange={(event) => setSensitivePassword(event.target.value)}
                      />
                    </label>
                    <label>
                      <span>验证方式</span>
                      <select
                        value={method}
                        disabled={Boolean(activeMutation)}
                        onChange={(event) => {
                          setMethod(event.target.value as MfaMethod);
                          setSensitiveCode('');
                        }}
                      >
                        <option value="totp">身份验证器动态码</option>
                        <option value="recovery_code">一次性恢复码</option>
                      </select>
                    </label>
                    <label>
                      <span>{method === 'totp' ? '6 位动态验证码' : '一次性恢复码'}</span>
                      <input
                        className={method === 'totp' ? 'mfa-code-input' : ''}
                        inputMode={method === 'totp' ? 'numeric' : 'text'}
                        autoComplete="one-time-code"
                        required
                        minLength={method === 'totp' ? 6 : 19}
                        maxLength={method === 'totp' ? 6 : 64}
                        value={sensitiveCode}
                        disabled={Boolean(activeMutation)}
                        onChange={(event) => {
                          const value = method === 'totp'
                            ? event.target.value.replace(/\D/g, '').slice(0, 6)
                            : event.target.value.toUpperCase().slice(0, 64);
                          setSensitiveCode(value);
                        }}
                      />
                    </label>
                    <div className="mfa-form-actions">
                      <button
                        className={sensitiveAction === 'disable' ? 'danger-button' : 'primary-button'}
                        type="submit"
                        disabled={Boolean(activeMutation)}
                      >
                        {activeMutation ? (
                          <LoaderCircle size={17} className="spin-icon" />
                        ) : sensitiveAction === 'disable' ? (
                          <ShieldOff size={17} />
                        ) : (
                          <RefreshCw size={17} />
                        )}
                        {sensitiveAction === 'disable' ? '确认停用' : '生成新的恢复码'}
                      </button>
                      <button
                        className="ghost-button"
                        type="button"
                        disabled={Boolean(activeMutation)}
                        onClick={() => {
                          setSensitiveAction(undefined);
                          setSensitivePassword('');
                          setSensitiveCode('');
                        }}
                      >
                        取消
                      </button>
                    </div>
                  </form>
                ) : null}
              </section>
            ) : (
              <section className="mfa-panel-card">
                <header>
                  <div>
                    <h2>{enrollment ? '确认身份验证器' : '绑定身份验证器'}</h2>
                    <p>
                      {enrollment
                        ? '输入身份验证器当前生成的 6 位验证码。'
                        : '先验证当前密码，再生成一次性绑定密钥。'}
                    </p>
                  </div>
                  <ShieldCheck size={22} />
                </header>

                {!enrollment ? (
                  <form className="mfa-form-stack" onSubmit={submitSetup}>
                    {status.policy === 'required' ? (
                      <div className="mfa-warning">
                        <AlertTriangle size={18} />
                        平台已强制启用 MFA。若当前会话来自策略变更前，请立即完成绑定。
                      </div>
                    ) : null}
                    <label>
                      <span>当前密码</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        required
                        minLength={8}
                        maxLength={72}
                        value={setupPassword}
                        disabled={setup.isPending}
                        onChange={(event) => setSetupPassword(event.target.value)}
                      />
                    </label>
                    <div className="mfa-form-actions">
                      <button
                        className="primary-button"
                        type="submit"
                        disabled={setup.isPending || setupPassword.length < 8}
                      >
                        {setup.isPending ? (
                          <LoaderCircle size={17} className="spin-icon" />
                        ) : (
                          <KeyRound size={17} />
                        )}
                        生成绑定密钥
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mfa-form-stack">
                    <ol className="mfa-steps">
                      <li>在 Authenticator、1Password 或其他 TOTP 应用中添加账号。</li>
                      <li>可手动输入下方密钥，或把 otpauth URI 转换为二维码。</li>
                      <li>输入应用生成的 6 位验证码并完成绑定。</li>
                    </ol>
                    <div className="mfa-secret-box">
                      <span>{enrollment.issuer} · {enrollment.accountName}</span>
                      <code className="mfa-secret-value">{enrollment.secret}</code>
                      <details>
                        <summary>查看 otpauth URI</summary>
                        <code className="mfa-uri">{enrollment.otpauthUri}</code>
                      </details>
                      <span className="field-help">
                        绑定密钥仅在本次流程有效，建议在 {formatCell(enrollment.expiresAt)} 前完成。
                      </span>
                      <button
                        className="ghost-button"
                        type="button"
                        onClick={() => void copySecret()}
                      >
                        <Copy size={15} />
                        {copiedSecret ? '密钥已复制' : '复制密钥'}
                      </button>
                    </div>
                    <form className="mfa-form-stack" onSubmit={submitEnrollmentConfirmation}>
                      <label>
                        <span>6 位验证码</span>
                        <input
                          className="mfa-code-input"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{6}"
                          required
                          maxLength={6}
                          value={enrollmentCode}
                          disabled={confirmSetup.isPending}
                          onChange={(event) =>
                            setEnrollmentCode(
                              event.target.value.replace(/\D/g, '').slice(0, 6),
                            )
                          }
                        />
                      </label>
                      <div className="mfa-form-actions">
                        <button
                          className="primary-button"
                          type="submit"
                          disabled={confirmSetup.isPending || enrollmentCode.length !== 6}
                        >
                          {confirmSetup.isPending ? (
                            <LoaderCircle size={17} className="spin-icon" />
                          ) : (
                            <ShieldCheck size={17} />
                          )}
                          确认并启用
                        </button>
                        <button
                          className="ghost-button"
                          type="button"
                          disabled={confirmSetup.isPending}
                          onClick={() => {
                            setEnrollment(undefined);
                            setEnrollmentCode('');
                            setCopiedSecret(false);
                            setup.reset();
                          }}
                        >
                          重新生成密钥
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </section>
            )}
          </div>

          <aside className="mfa-security-side">
            <section className="mfa-panel-card">
              <header>
                <div>
                  <h2>安全建议</h2>
                  <p>减少管理员账号被撞库或钓鱼后接管的风险。</p>
                </div>
              </header>
              <div className="mfa-policy-note">
                <span>身份验证器动态码每 30 秒更新，同一时间步只能成功使用一次。</span>
                <span>恢复码使用 bcrypt 哈希保存，服务端无法再次还原明文。</span>
                <span>停用 MFA、修改密码或管理员撤销权限后，旧会话会失效。</span>
              </div>
            </section>
            <section className="mfa-panel-card">
              <header>
                <div>
                  <h2>恢复码状态</h2>
                  <p>每个恢复码只能使用一次。</p>
                </div>
              </header>
              <strong>{status.recoveryCodesRemaining} 个可用</strong>
              {status.enabled && status.recoveryCodesRemaining <= 2 ? (
                <div className="mfa-warning">
                  <AlertTriangle size={17} />
                  恢复码即将耗尽，请重新生成并离线保存。
                </div>
              ) : null}
            </section>
          </aside>
        </div>
      )}
    </Page>
  );
}
