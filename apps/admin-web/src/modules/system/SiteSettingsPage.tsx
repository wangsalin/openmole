import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  Globe2,
  Image,
  Palette,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { listResource } from '../../api';
import {
  getSiteSettings,
  updateSiteSettings,
} from '../../api/modules/site-settings';
import { useAuth } from '../../AuthContext';
import { useI18n } from '../../shared/i18n/I18nContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { Page } from '../../shared/ui/Page';
import { applySiteBranding, brandInitial } from '../../shared/siteBranding';
import { SiteSettings, SiteSettingsDraft } from '../../types';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SITE_DOMAIN =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

interface RegistrationAppOption {
  id: string;
  name: string;
  appKey: string;
}

function toDraft(settings: SiteSettings): SiteSettingsDraft {
  return {
    brandName: settings.brandName,
    logoUrl: settings.logoUrl,
    faviconUrl: settings.faviconUrl,
    primaryColor: settings.primaryColor,
    secondaryColor: settings.secondaryColor,
    siteDomain: settings.siteDomain,
    footerText: settings.footerText,
    defaultLocale: settings.defaultLocale,
    timezone: settings.timezone,
    registrationEnabled: settings.registrationEnabled,
    registrationGiftCredits: settings.registrationGiftCredits,
    registrationAppId: settings.registrationAppId,
    maintenanceEnabled: settings.maintenanceEnabled,
    maintenanceMessage: settings.maintenanceMessage,
  };
}

function validUrl(value: string | null) {
  if (!value?.trim()) return true;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function validTimezone(value: string) {
  if (!value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function ToggleField({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <label className={`site-settings-toggle${disabled ? ' is-disabled' : ''}`}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function SiteSettingsPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const { applyDefaultLocale, locale } = useI18n();
  const canEdit = permissions.can('system.setting.update');
  const queryKey = [
    'site-settings',
    auth.activeContext?.appId,
    auth.activeContext?.tenantId,
  ];
  const settingsQuery = useQuery({
    queryKey,
    queryFn: ({ signal }) => getSiteSettings(auth.activeContext, signal),
  });
  const registrationAppsQuery = useQuery({
    queryKey: ['apps', 'registration-target'],
    queryFn: () =>
      listResource<RegistrationAppOption>(
        '/admin/v1/apps',
        auth.activeContext,
        { pageSize: '100', status: 'active' },
      ),
    enabled: canEdit && settingsQuery.isSuccess,
    staleTime: 30_000,
  });
  const [draft, setDraft] = useState<SiteSettingsDraft>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft(toDraft(settingsQuery.data));
      setSaved(false);
    }
  }, [settingsQuery.data]);

  const baseline = settingsQuery.data
    ? toDraft(settingsQuery.data)
    : undefined;
  const dirty = Boolean(
    draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline),
  );
  const validations = useMemo(() => {
    if (!draft) {
      return {
        brandName: false,
        colors: false,
        urls: false,
        domain: false,
        timezone: false,
        giftCredits: false,
        registrationTarget: false,
        valid: false,
      };
    }
    const brandName = draft.brandName.trim().length >= 1 && draft.brandName.trim().length <= 80;
    const colors = HEX_COLOR.test(draft.primaryColor) && HEX_COLOR.test(draft.secondaryColor);
    const urls = validUrl(draft.logoUrl) && validUrl(draft.faviconUrl);
    const domain = !draft.siteDomain || SITE_DOMAIN.test(draft.siteDomain.trim());
    const timezone = validTimezone(draft.timezone);
    const giftCredits =
      Number.isInteger(draft.registrationGiftCredits) &&
      draft.registrationGiftCredits >= 0 &&
      draft.registrationGiftCredits <= 1_000_000;
    const registrationTarget =
      !draft.registrationEnabled || Boolean(draft.registrationAppId);
    return {
      brandName,
      colors,
      urls,
      domain,
      timezone,
      giftCredits,
      registrationTarget,
      valid:
        brandName &&
        colors &&
        urls &&
        domain &&
        timezone &&
        giftCredits &&
        registrationTarget &&
        draft.footerText.length <= 500 &&
        draft.maintenanceMessage.length <= 1000,
    };
  }, [draft]);

  const save = useMutation({
    mutationFn: (payload: SiteSettingsDraft) =>
      updateSiteSettings(payload, auth.activeContext),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKey, settings);
      queryClient.setQueryData(['public-site-settings'], settings);
      applySiteBranding(settings, locale);
      applyDefaultLocale(settings.defaultLocale);
      setDraft(toDraft(settings));
      setSaved(true);
    },
  });

  function updateDraft<K extends keyof SiteSettingsDraft>(
    key: K,
    value: SiteSettingsDraft[K],
  ) {
    setSaved(false);
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  if (settingsQuery.isLoading || !draft) {
    return (
      <Page
        title="站点与品牌设置"
        description="统一配置品牌展示、注册策略、维护模式和站点基础信息。"
      >
        {settingsQuery.isError ? (
          <section className="panel">
            <p>站点设置加载失败，请重试。</p>
            <button
              type="button"
              className="ghost-button"
              onClick={() => void settingsQuery.refetch()}
            >
              <RefreshCw size={16} />
              重试
            </button>
          </section>
        ) : (
          <div className="empty-state">正在加载站点设置…</div>
        )}
      </Page>
    );
  }

  return (
    <Page
      title="站点与品牌设置"
      description="统一配置品牌展示、注册策略、维护模式和站点基础信息。公开品牌配置会同步应用到登录页和管理台。"
      right={
        <span
          className={`status-badge ${
            !canEdit
              ? 'badge-warning'
              : !validations.valid
                ? 'badge-danger'
                : 'badge-success'
          }`}
        >
          {!canEdit ? '只读权限' : validations.valid ? '配置可保存' : '存在校验项'}
        </span>
      }
    >
      {!canEdit ? (
        <div className="auth-read-only-note">
          当前账号可以查看站点配置，但缺少修改站点设置权限。服务端会再次校验写入权限。
        </div>
      ) : null}
      <div className="site-settings-layout">
        <div className="site-settings-main">
          <ExplicitSaveSection
            title="品牌与站点"
            description="这些字段会用于登录页、管理台标题、浏览器标签和公开品牌接口。"
            dirty={dirty}
            saving={save.isPending}
            disabled={!canEdit || !validations.valid}
            onSave={() => draft && save.mutate(draft)}
            onReset={() => baseline && setDraft(baseline)}
            error={save.error}
            savedMessage={saved ? '站点设置已保存' : undefined}
            onClearSaved={() => setSaved(false)}
          >
            <div className="site-settings-form-grid">
              <label className="site-settings-field">
                <span>品牌名称</span>
                <input
                  value={draft.brandName}
                  maxLength={80}
                  disabled={!canEdit}
                  onChange={(event) => updateDraft('brandName', event.target.value)}
                />
                <small>用于登录页、侧栏和控制台标题，最多 80 个字符。</small>
              </label>
              <label className="site-settings-field">
                <span>默认语言</span>
                <select
                  value={draft.defaultLocale}
                  disabled={!canEdit}
                  onChange={(event) =>
                    updateDraft(
                      'defaultLocale',
                      event.target.value as SiteSettingsDraft['defaultLocale'],
                    )
                  }
                >
                  <option value="zh-CN">简体中文（zh-CN）</option>
                  <option value="en-US">English（en-US）</option>
                </select>
                <small>
                  用户手动选择的语言优先。未手动选择时采用此默认语言，已迁移的登录、导航和总览文案会即时切换。
                </small>
              </label>
              <label className="site-settings-field site-settings-field-wide">
                <span>Logo URL</span>
                <div className="site-settings-url-row">
                  <input
                    value={draft.logoUrl ?? ''}
                    placeholder="https://cdn.example.com/logo.svg"
                    disabled={!canEdit}
                    onChange={(event) =>
                      updateDraft('logoUrl', event.target.value.trim() || null)
                    }
                  />
                  <span className="site-settings-field-icon"><Image size={17} /></span>
                </div>
                <small>留空使用品牌名称首字母生成的默认标记。</small>
              </label>
              <label className="site-settings-field site-settings-field-wide">
                <span>Favicon URL</span>
                <div className="site-settings-url-row">
                  <input
                    value={draft.faviconUrl ?? ''}
                    placeholder="https://cdn.example.com/favicon.png"
                    disabled={!canEdit}
                    onChange={(event) =>
                      updateDraft('faviconUrl', event.target.value.trim() || null)
                    }
                  />
                  <span className="site-settings-field-icon"><Globe2 size={17} /></span>
                </div>
                <small>支持 HTTP(S) 绝对地址，保存后应用到浏览器标签页。</small>
              </label>
              <label className="site-settings-field">
                <span>主色</span>
                <div className="site-settings-color-row">
                  <input
                    type="color"
                    value={draft.primaryColor}
                    disabled={!canEdit}
                    onChange={(event) => updateDraft('primaryColor', event.target.value)}
                  />
                  <input
                    value={draft.primaryColor}
                    maxLength={7}
                    disabled={!canEdit}
                    onChange={(event) => updateDraft('primaryColor', event.target.value)}
                  />
                </div>
                <small>使用六位十六进制色值，例如 #1f6f6b。</small>
              </label>
              <label className="site-settings-field">
                <span>辅助色</span>
                <div className="site-settings-color-row">
                  <input
                    type="color"
                    value={draft.secondaryColor}
                    disabled={!canEdit}
                    onChange={(event) => updateDraft('secondaryColor', event.target.value)}
                  />
                  <input
                    value={draft.secondaryColor}
                    maxLength={7}
                    disabled={!canEdit}
                    onChange={(event) => updateDraft('secondaryColor', event.target.value)}
                  />
                </div>
                <small>用于深色品牌区和背景层次。</small>
              </label>
              <label className="site-settings-field">
                <span>站点域名</span>
                <input
                  value={draft.siteDomain ?? ''}
                  placeholder="admin.example.com"
                  disabled={!canEdit}
                  onChange={(event) =>
                    updateDraft('siteDomain', event.target.value.trim() || null)
                  }
                />
                <small>填写主机名，不包含协议、路径或端口。</small>
              </label>
              <label className="site-settings-field">
                <span>时区</span>
                <input
                  value={draft.timezone}
                  placeholder="Asia/Shanghai"
                  disabled={!canEdit}
                  onChange={(event) => updateDraft('timezone', event.target.value)}
                />
                <small>使用 IANA 时区名称，例如 Asia/Shanghai。</small>
              </label>
              <label className="site-settings-field site-settings-field-wide">
                <span>页脚文案</span>
                <input
                  value={draft.footerText}
                  maxLength={500}
                  disabled={!canEdit}
                  onChange={(event) => updateDraft('footerText', event.target.value)}
                />
              </label>
            </div>
          </ExplicitSaveSection>

          <section className="panel site-settings-policy-panel" aria-label="站点访问策略">
            <div className="panel-header">
              <div>
                <h2><ShieldCheck size={18} />站点访问策略</h2>
                <p>注册、赠送点数与维护模式会在保存后生效，所有写入都会进入审计日志。</p>
              </div>
            </div>
            <div className="site-settings-toggle-grid">
              <ToggleField
                label="开放注册"
                description="允许新用户通过登录入口创建账号。"
                checked={draft.registrationEnabled}
                disabled={!canEdit}
                onChange={(checked) => updateDraft('registrationEnabled', checked)}
              />
              <ToggleField
                label="维护模式"
                description="保存后全局 API 返回 503，仅保留登录、健康检查、管理员恢复和站点设置入口。"
                checked={draft.maintenanceEnabled}
                disabled={!canEdit}
                onChange={(checked) => updateDraft('maintenanceEnabled', checked)}
              />
            </div>
            <div className="site-settings-form-grid site-settings-policy-fields">
              <label className="site-settings-field">
                <span>注册目标应用</span>
                <select
                  value={draft.registrationAppId ?? ''}
                  disabled={!canEdit || registrationAppsQuery.isPending}
                  onChange={(event) =>
                    updateDraft(
                      'registrationAppId',
                      event.target.value || null,
                    )
                  }
                >
                  <option value="">请选择启用中的应用</option>
                  {draft.registrationAppId &&
                  !registrationAppsQuery.data?.some(
                    (app) => app.id === draft.registrationAppId,
                  ) ? (
                    <option value={draft.registrationAppId}>
                      当前目标应用不可用
                    </option>
                  ) : null}
                  {registrationAppsQuery.data?.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.name} · {app.appKey}
                    </option>
                  ))}
                </select>
                <small>
                  自助注册会在该应用下创建独立租户，并将注册用户设为租户所有者。
                </small>
              </label>
              <label className="site-settings-field">
                <span>注册赠送点数</span>
                <input
                  type="number"
                  min={0}
                  max={1_000_000}
                  step={1}
                  value={draft.registrationGiftCredits}
                  disabled={!canEdit}
                  onChange={(event) =>
                    updateDraft('registrationGiftCredits', Number(event.target.value))
                  }
                />
                <small>
                  注册事务会同步创建租户钱包并按此值写入赠送流水，任一步失败都会整体回滚。
                </small>
              </label>
              <label className="site-settings-field site-settings-field-wide">
                <span>维护提示</span>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={draft.maintenanceMessage}
                  disabled={!canEdit}
                  onChange={(event) => updateDraft('maintenanceMessage', event.target.value)}
                />
              </label>
            </div>
          </section>
        </div>

        <aside className="site-settings-preview" aria-label="品牌预览">
          <div className="site-settings-preview-card">
            <div className="site-settings-preview-kicker">
              <Palette size={16} />
              品牌预览
            </div>
            <div className="site-settings-preview-brand">
              {draft.logoUrl ? (
                <img src={draft.logoUrl} alt="" />
              ) : (
                <span>{brandInitial(draft.brandName)}</span>
              )}
              <div>
                <strong>{draft.brandName || '品牌名称'}</strong>
                <small>{draft.footerText || '品牌页脚文案'}</small>
              </div>
            </div>
            <div className="site-settings-preview-swatch-row">
              <span style={{ background: draft.primaryColor }} />
              <span style={{ background: draft.secondaryColor }} />
              <small>{draft.defaultLocale} · {draft.timezone}</small>
            </div>
            <div className="site-settings-preview-surface">
              <span>管理控制台</span>
              <strong>统一运营与 AI 基础设施</strong>
              <small>
                {draft.siteDomain
                  ? `${draft.siteDomain} · 配置已就绪`
                  : '尚未设置站点域名'}
              </small>
            </div>
            <div className="site-settings-preview-status">
              <span className={`status-badge ${draft.maintenanceEnabled ? 'badge-warning' : 'badge-success'}`}>
                {draft.maintenanceEnabled ? '维护模式' : '站点开放'}
              </span>
              <span className={`status-badge ${draft.registrationEnabled ? 'badge-success' : 'badge-neutral'}`}>
                {draft.registrationEnabled ? '允许注册' : '仅邀请注册'}
              </span>
            </div>
          </div>
          <div className="site-settings-checks">
            <h3>保存前检查</h3>
            <p><CheckCircle2 size={15} className={validations.brandName ? 'check-ok' : 'check-error'} />品牌名称有效</p>
            <p><CheckCircle2 size={15} className={validations.colors ? 'check-ok' : 'check-error'} />品牌色值有效</p>
            <p><CheckCircle2 size={15} className={validations.urls ? 'check-ok' : 'check-error'} />资源地址有效</p>
            <p><CheckCircle2 size={15} className={validations.domain ? 'check-ok' : 'check-error'} />站点域名格式有效</p>
            <p><CheckCircle2 size={15} className={validations.timezone ? 'check-ok' : 'check-error'} />时区有效</p>
            <p>
              <CheckCircle2
                size={15}
                className={
                  validations.registrationTarget ? 'check-ok' : 'check-error'
                }
              />
              注册目标应用有效
            </p>
          </div>
          {draft.siteDomain ? (
            <a
              className="site-settings-preview-link"
              href={`https://${draft.siteDomain}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} />
              打开站点域名
            </a>
          ) : null}
          <div className="site-settings-preview-note">
            <Wrench size={15} />
            <span>
              品牌名称、Logo、Favicon、主色、亮暗主题和中英文运行时已接入。其他业务页面文案会按模块逐步迁移。
            </span>
          </div>
        </aside>
      </div>
    </Page>
  );
}
