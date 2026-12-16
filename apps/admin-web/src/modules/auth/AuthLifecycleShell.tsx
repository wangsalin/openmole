import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { ReactNode, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getPublicSiteSettings } from '../../api/modules/site-settings';
import { useI18n } from '../../shared/i18n/I18nContext';
import { applySiteBranding, brandInitial } from '../../shared/siteBranding';
import { UiPreferencesControls } from '../../shared/ui/UiPreferencesControls';
import './auth-lifecycle.css';

export function AuthLifecycleShell({
  title,
  description,
  children,
  backToLogin = true,
}: {
  title: string;
  description: string;
  children: ReactNode;
  backToLogin?: boolean;
}) {
  const { applyDefaultLocale, locale, t } = useI18n();
  const siteSettingsQuery = useQuery({
    queryKey: ['public-site-settings'],
    queryFn: ({ signal }) => getPublicSiteSettings(signal),
    staleTime: 60_000,
    retry: false,
  });
  const siteSettings = siteSettingsQuery.data;
  const brandName = siteSettings?.brandName || 'OpenMole';
  const brandLogoUrl = siteSettings?.logoUrl || null;

  useEffect(() => {
    const defaultLocale = siteSettings?.defaultLocale;
    if (defaultLocale === 'zh-CN' || defaultLocale === 'en-US') {
      applyDefaultLocale(defaultLocale);
    }
  }, [applyDefaultLocale, siteSettings?.defaultLocale]);

  useEffect(() => {
    applySiteBranding(siteSettings, locale);
  }, [locale, siteSettings]);

  return (
    <main className="login-screen">
      <section className="login-panel auth-lifecycle-panel">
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

        <div className="auth-lifecycle-heading">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>

        {siteSettings?.maintenanceEnabled ? (
          <div className="maintenance-banner" role="status">
            <span>
              <strong>
                {locale === 'en-US'
                  ? 'Maintenance mode is active'
                  : '站点处于维护模式'}
              </strong>
              <small>
                {siteSettings.maintenanceMessage ||
                  (locale === 'en-US'
                    ? 'Account actions may be unavailable until maintenance ends.'
                    : '维护结束前，部分账号操作可能不可用。')}
              </small>
            </span>
          </div>
        ) : null}

        {children}

        {backToLogin ? (
          <p className="auth-lifecycle-back">
            <Link to="/">
              <ArrowLeft size={14} />
              {t('auth.returnLogin')}
            </Link>
          </p>
        ) : null}
      </section>
    </main>
  );
}
