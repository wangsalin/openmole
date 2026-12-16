import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAuthPolicy, updateAuthPolicy } from '../../api/modules/auth-admin';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { Page } from '../../shared/ui/Page';
import { PreSaveChecklist, PreSaveCheckItem } from '../../shared/ui/PreSaveChecklist';
import { UpdateAuthPolicyPayload } from '../../types/auth-admin';
import {
  AuthPolicyDraft,
  findDuplicateProviders,
  oauthDraftComparable,
  providerPattern,
  supportedOAuthProviders,
  toAuthPolicyDraft,
  toOAuthUpdate,
} from './authPolicyModel';
import { OAuthProvidersEditor } from './OAuthProvidersEditor';
import './mfa.css';

type SaveSection = 'identity' | 'mfa' | 'password' | 'session' | 'oauth';

export function AuthPolicyPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const canRead = permissions.can('auth.policy.read');
  const canUpdate =
    permissions.can('auth.policy.update') &&
    (permissions.isPlatformSuperAdmin || !permissions.permissionSetProvided);
  const policyQuery = useQuery({
    queryKey: ['auth-policy', auth.activeContext?.appId, auth.activeContext?.tenantId],
    queryFn: () => getAuthPolicy(auth.activeContext),
    enabled: canRead,
  });
  const [draft, setDraft] = useState<AuthPolicyDraft>();
  const [savedSection, setSavedSection] = useState<SaveSection>();

  useEffect(() => {
    if (policyQuery.data) setDraft(toAuthPolicyDraft(policyQuery.data));
  }, [policyQuery.data]);

  const save = useMutation({
    mutationFn: ({ payload }: { section: SaveSection; payload: UpdateAuthPolicyPayload }) =>
      updateAuthPolicy(payload, auth.activeContext),
    onSuccess: (policy, variables) => {
      queryClient.setQueryData(
        ['auth-policy', auth.activeContext?.appId, auth.activeContext?.tenantId],
        policy,
      );
      const saved = toAuthPolicyDraft(policy);
      setDraft((current) => {
        if (!current) return saved;
        if (variables.section === 'identity') {
          return {
            ...current,
            emailPasswordEnabled: saved.emailPasswordEnabled,
            registrationEnabled: saved.registrationEnabled,
          };
        }
        if (variables.section === 'mfa') {
          return {
            ...current,
            mfaPolicy: saved.mfaPolicy,
          };
        }
        if (variables.section === 'password') {
          return {
            ...current,
            passwordMinLength: saved.passwordMinLength,
            loginLockoutThreshold: saved.loginLockoutThreshold,
            loginLockoutMinutes: saved.loginLockoutMinutes,
          };
        }
        if (variables.section === 'session') {
          return { ...current, sessionHours: saved.sessionHours };
        }
        return { ...current, oauthProviders: saved.oauthProviders };
      });
      setSavedSection(variables.section);
    },
  });

  const baseline = policyQuery.data
    ? toAuthPolicyDraft(policyQuery.data)
    : undefined;
  const identityDirty = Boolean(
    draft &&
      baseline &&
      (draft.emailPasswordEnabled !== baseline.emailPasswordEnabled ||
        draft.registrationEnabled !== baseline.registrationEnabled),
  );
  const mfaDirty = Boolean(
    draft && baseline && draft.mfaPolicy !== baseline.mfaPolicy,
  );
  const passwordDirty = Boolean(
    draft &&
      baseline &&
      (draft.passwordMinLength !== baseline.passwordMinLength ||
        draft.loginLockoutThreshold !== baseline.loginLockoutThreshold ||
        draft.loginLockoutMinutes !== baseline.loginLockoutMinutes),
  );
  const sessionDirty = Boolean(
    draft && baseline && draft.sessionHours !== baseline.sessionHours,
  );
  const oauthDirty = Boolean(
    draft &&
      baseline &&
      JSON.stringify(draft.oauthProviders.map(oauthDraftComparable)) !==
        JSON.stringify(baseline.oauthProviders.map(oauthDraftComparable)),
  );

  const duplicateProviders = findDuplicateProviders(
    draft?.oauthProviders ?? [],
  );

  const invalidProviders = (draft?.oauthProviders ?? []).filter(
    (provider) =>
      !providerPattern.test(provider.provider.trim().toLowerCase()) ||
      !supportedOAuthProviders.has(provider.provider.trim().toLowerCase()) ||
      duplicateProviders.has(provider.provider.trim().toLowerCase()) ||
      (provider.enabled && !provider.clientId.trim()) ||
      (provider.enabled &&
        (provider.clearClientSecret ||
          (!provider.clientSecretConfigured && !provider.clientSecret.trim()))),
  );
  const enabledOAuthProviders = (draft?.oauthProviders ?? []).filter(
    (provider) =>
      provider.enabled &&
      supportedOAuthProviders.has(provider.provider.trim().toLowerCase()) &&
      provider.clientId.trim() &&
      !provider.clearClientSecret &&
      (provider.clientSecretConfigured || provider.clientSecret.trim()),
  );
  const passwordValuesValid = Boolean(
    draft &&
      draft.passwordMinLength >= 8 &&
      draft.passwordMinLength <= 72 &&
      draft.loginLockoutThreshold >= 1 &&
      draft.loginLockoutThreshold <= 100 &&
      draft.loginLockoutMinutes >= 1 &&
      draft.loginLockoutMinutes <= 1440,
  );
  const sessionValueValid = Boolean(
    draft && draft.sessionHours >= 1 && draft.sessionHours <= 720,
  );
  const loginModeValid = Boolean(
    draft && (draft.emailPasswordEnabled || enabledOAuthProviders.length > 0),
  );
  const oauthValid = invalidProviders.length === 0;
  const checks: PreSaveCheckItem[] = [
    {
      id: 'login-mode',
      label: '登录方式可用',
      status: loginModeValid ? 'pass' : 'block',
      detail: loginModeValid
        ? '邮箱密码或至少一个完整 OAuth 渠道可用'
        : '关闭邮箱密码前必须配置完整的 OAuth 渠道',
    },
    {
      id: 'mfa-policy',
      label: '多因素认证策略',
      status: draft?.mfaPolicy === 'disabled' ? 'warn' : 'pass',
      detail:
        draft?.mfaPolicy === 'required'
          ? '所有用户登录后必须完成 TOTP 注册或验证'
          : draft?.mfaPolicy === 'optional'
            ? '用户可以自行启用 TOTP，已启用用户登录时必须验证'
            : 'TOTP 功能已全局关闭，现有已绑定用户也不会触发第二因子',
    },
    {
      id: 'password-policy',
      label: '密码与锁定策略',
      status: passwordValuesValid ? 'pass' : 'block',
      detail: '密码长度 8-72，锁定阈值 1-100，锁定时长 1-1440 分钟',
    },
    {
      id: 'session-policy',
      label: '会话有效期',
      status: sessionValueValid ? 'pass' : 'block',
      detail: '会话有效期须在 1-720 小时之间',
    },
    {
      id: 'oauth-policy',
      label: 'OAuth 配置完整性',
      status: oauthValid ? (draft?.oauthProviders.length ? 'pass' : 'warn') : 'block',
      detail: oauthValid
        ? draft?.oauthProviders.length
          ? 'Provider 名称、Client ID 与密钥状态有效'
          : '尚未配置 OAuth，当前仅使用邮箱密码登录'
        : `${invalidProviders.length} 个 OAuth 渠道存在字段缺失或重复`,
    },
  ];

  if (!canRead) {
    return (
      <AccessState
        title="登录与认证策略"
        message="当前账号没有查看认证策略的权限。"
      />
    );
  }

  if (policyQuery.isLoading || !draft) {
    return (
      <Page title="登录与认证策略" description="统一管理登录方式、密码强度、锁定与会话有效期。">
        {policyQuery.error ? (
          <section className="panel">
            <p>认证策略加载失败。</p>
            <button className="ghost-button" type="button" onClick={() => void policyQuery.refetch()}>
              重试
            </button>
          </section>
        ) : (
          <div className="empty-state">正在加载认证策略…</div>
        )}
      </Page>
    );
  }

  return (
    <Page
      title="登录与认证策略"
      description="高风险安全配置采用分区显式保存，敏感密钥写入后不会再次回显。"
      right={
        <span className={`status-badge ${!canUpdate ? 'badge-warning' : checks.some((item) => item.status === 'block') ? 'badge-danger' : 'badge-success'}`}>
          {!canUpdate ? '只读权限' : checks.some((item) => item.status === 'block') ? '存在阻塞项' : '配置可保存'}
        </span>
      }
    >
      {!canUpdate ? (
        <div className="auth-read-only-note">
          当前账号可查看认证策略，但没有修改权限。所有变更仍受服务端权限校验。
        </div>
      ) : null}
      <div className="auth-policy-layout">
        <div className="auth-policy-sections">
          <ExplicitSaveSection
            title="登录方式"
            description="控制邮箱密码、自助注册与 OAuth 登录的全局可用性。"
            dirty={identityDirty}
            saving={save.isPending}
            disabled={!canUpdate || !loginModeValid}
            readOnly={!canUpdate}
            onSave={() =>
              save.mutate({
                section: 'identity',
                payload: {
                  emailPasswordEnabled: draft.emailPasswordEnabled,
                  registrationEnabled: draft.registrationEnabled,
                },
              })
            }
            onReset={() => baseline && setDraft((current) => current ? {
              ...current,
              emailPasswordEnabled: baseline.emailPasswordEnabled,
              registrationEnabled: baseline.registrationEnabled,
            } : current)}
            error={save.variables?.section === 'identity' ? save.error : undefined}
            savedMessage={savedSection === 'identity' ? '登录方式已保存' : undefined}
            onClearSaved={() => setSavedSection(undefined)}
          >
            <div className="auth-toggle-grid">
              <label className="auth-toggle-card">
                <span>
                  <strong>邮箱与密码登录</strong>
                  <small>关闭前必须至少有一个可用的 OAuth 登录渠道。</small>
                </span>
                <input
                  type="checkbox"
                  checked={draft.emailPasswordEnabled}
                  disabled={!canUpdate}
                  onChange={(event) =>
                    setDraft({ ...draft, emailPasswordEnabled: event.target.checked })
                  }
                />
              </label>
              <label className="auth-toggle-card">
                <span>
                  <strong>开放自助注册</strong>
                  <small>关闭后仅允许管理员创建账号或被邀请用户登录。</small>
                </span>
                <input
                  type="checkbox"
                  checked={draft.registrationEnabled}
                  disabled={!canUpdate}
                  onChange={(event) =>
                    setDraft({ ...draft, registrationEnabled: event.target.checked })
                  }
                />
              </label>
            </div>
            {!loginModeValid ? (
              <div className="auth-inline-error">
                邮箱密码登录关闭时，至少需要一个已填写 Client ID 和 Client Secret 的 OAuth 渠道。
              </div>
            ) : null}
          </ExplicitSaveSection>

          <ExplicitSaveSection
            title="多因素认证"
            description="使用兼容 TOTP 的身份验证器作为登录第二因子，恢复码只展示一次。"
            dirty={mfaDirty}
            saving={save.isPending}
            disabled={!canUpdate}
            readOnly={!canUpdate}
            onSave={() =>
              save.mutate({
                section: 'mfa',
                payload: { mfaPolicy: draft.mfaPolicy },
              })
            }
            onReset={() => baseline && setDraft((current) => current ? {
              ...current,
              mfaPolicy: baseline.mfaPolicy,
            } : current)}
            error={save.variables?.section === 'mfa' ? save.error : undefined}
            savedMessage={savedSection === 'mfa' ? '多因素认证策略已保存' : undefined}
            onClearSaved={() => setSavedSection(undefined)}
          >
            <div className="auth-toggle-grid auth-mfa-policy-grid">
              {[
                {
                  value: 'disabled',
                  title: '关闭',
                  description: '全局停用 TOTP 验证，适合尚未完成安全演练的部署。',
                },
                {
                  value: 'optional',
                  title: '可选',
                  description: '用户可在个人安全设置中主动绑定；已绑定用户必须验证。',
                },
                {
                  value: 'required',
                  title: '强制',
                  description: '未绑定用户在登录时进入安全注册流程，完成后才能签发会话。',
                },
              ].map((option) => (
                <label className="auth-toggle-card auth-mfa-policy-card" key={option.value}>
                  <span>
                    <strong>{option.title}</strong>
                    <small>{option.description}</small>
                  </span>
                  <input
                    type="radio"
                    name="mfa-policy"
                    value={option.value}
                    checked={draft.mfaPolicy === option.value}
                    disabled={!canUpdate}
                    onChange={() =>
                      setDraft({
                        ...draft,
                        mfaPolicy: option.value as typeof draft.mfaPolicy,
                      })
                    }
                  />
                </label>
              ))}
            </div>
            {draft.mfaPolicy === 'disabled' ? (
              <div className="auth-inline-error">
                关闭后，已绑定身份验证器的账号也不会在登录时要求第二因子。保存前请确认这是预期的安全策略。
              </div>
            ) : null}
          </ExplicitSaveSection>

          <ExplicitSaveSection
            title="密码与登录锁定"
            description="策略会应用到注册、改密、后台创建用户和租户成员创建入口。"
            dirty={passwordDirty}
            saving={save.isPending}
            disabled={!canUpdate || !passwordValuesValid}
            readOnly={!canUpdate}
            onSave={() =>
              save.mutate({
                section: 'password',
                payload: {
                  passwordMinLength: draft.passwordMinLength,
                  loginLockoutThreshold: draft.loginLockoutThreshold,
                  loginLockoutMinutes: draft.loginLockoutMinutes,
                },
              })
            }
            onReset={() => baseline && setDraft((current) => current ? {
              ...current,
              passwordMinLength: baseline.passwordMinLength,
              loginLockoutThreshold: baseline.loginLockoutThreshold,
              loginLockoutMinutes: baseline.loginLockoutMinutes,
            } : current)}
            error={save.variables?.section === 'password' ? save.error : undefined}
            savedMessage={savedSection === 'password' ? '密码与锁定策略已保存' : undefined}
            onClearSaved={() => setSavedSection(undefined)}
          >
            <div className="auth-number-grid">
              <label>
                <span>密码最小长度</span>
                <input
                  type="number"
                  min={8}
                  max={72}
                  value={draft.passwordMinLength}
                  disabled={!canUpdate}
                  onChange={(event) =>
                    setDraft({ ...draft, passwordMinLength: Number(event.target.value) })
                  }
                />
                <small>8-72 个字符</small>
              </label>
              <label>
                <span>失败锁定阈值</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={draft.loginLockoutThreshold}
                  disabled={!canUpdate}
                  onChange={(event) =>
                    setDraft({ ...draft, loginLockoutThreshold: Number(event.target.value) })
                  }
                />
                <small>连续失败达到该次数后锁定</small>
              </label>
              <label>
                <span>锁定时长</span>
                <div className="auth-number-suffix">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={draft.loginLockoutMinutes}
                    disabled={!canUpdate}
                    onChange={(event) =>
                      setDraft({ ...draft, loginLockoutMinutes: Number(event.target.value) })
                    }
                  />
                  <span>分钟</span>
                </div>
                <small>1-1440 分钟</small>
              </label>
            </div>
          </ExplicitSaveSection>

          <ExplicitSaveSection
            title="会话有效期"
            description="新签发的登录会话按该时长到期，已有会话不会被延长。"
            dirty={sessionDirty}
            saving={save.isPending}
            disabled={!canUpdate || !sessionValueValid}
            readOnly={!canUpdate}
            onSave={() =>
              save.mutate({
                section: 'session',
                payload: { sessionHours: draft.sessionHours },
              })
            }
            onReset={() => baseline && setDraft((current) => current ? {
              ...current,
              sessionHours: baseline.sessionHours,
            } : current)}
            error={save.variables?.section === 'session' ? save.error : undefined}
            savedMessage={savedSection === 'session' ? '会话有效期已保存' : undefined}
            onClearSaved={() => setSavedSection(undefined)}
          >
            <label className="auth-session-field">
              <span>会话有效时长</span>
              <div className="auth-number-suffix">
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={draft.sessionHours}
                  disabled={!canUpdate}
                  onChange={(event) =>
                    setDraft({ ...draft, sessionHours: Number(event.target.value) })
                  }
                />
                <span>小时</span>
              </div>
              <small>1-720 小时，当前约为 {(draft.sessionHours / 24).toFixed(1)} 天</small>
            </label>
          </ExplicitSaveSection>

          <ExplicitSaveSection
            title="OAuth 登录渠道"
            description="Client Secret 只允许覆盖写入，已保存值不会返回浏览器。"
            dirty={oauthDirty}
            saving={save.isPending}
            disabled={!canUpdate || !oauthValid || !loginModeValid}
            readOnly={!canUpdate}
            onSave={() =>
              save.mutate({
                section: 'oauth',
                payload: {
                  oauthProviders: draft.oauthProviders.map(toOAuthUpdate),
                },
              })
            }
            onReset={() => baseline && setDraft((current) => current ? {
              ...current,
              oauthProviders: baseline.oauthProviders,
            } : current)}
            error={save.variables?.section === 'oauth' ? save.error : undefined}
            savedMessage={savedSection === 'oauth' ? 'OAuth 渠道已保存' : undefined}
            onClearSaved={() => setSavedSection(undefined)}
          >
            <OAuthProvidersEditor
              providers={draft.oauthProviders}
              disabled={!canUpdate}
              onChange={(oauthProviders) => setDraft({ ...draft, oauthProviders })}
            />
          </ExplicitSaveSection>
        </div>
        <PreSaveChecklist
          title="安全策略检查"
          subtitle="保存按钮会继续执行服务端校验；这里提前提示会造成锁定的组合。"
          items={checks}
          footer={
            <span>
              <ShieldCheck size={15} />
              每次保存都会写入审计日志
            </span>
          }
        />
      </div>
    </Page>
  );
}
