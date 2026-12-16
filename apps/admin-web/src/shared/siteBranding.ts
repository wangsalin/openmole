import { SiteSettings } from '../types';
import type { Locale } from './i18n/messages';

const DEFAULT_PRIMARY = '#1f6f6b';
const DEFAULT_SECONDARY = '#18212f';
const DEFAULT_BRAND_NAME = 'OpenMole';

export function brandInitial(brandName?: string) {
  const normalized = (brandName ?? DEFAULT_BRAND_NAME).trim();
  return normalized.slice(0, 2).toUpperCase();
}

export function applySiteBranding(
  settings?: Partial<SiteSettings>,
  locale?: Locale,
) {
  const root = document.documentElement;
  const primary = settings?.primaryColor || DEFAULT_PRIMARY;
  const secondary = settings?.secondaryColor || DEFAULT_SECONDARY;
  const brandName = settings?.brandName?.trim() || DEFAULT_BRAND_NAME;
  const activeLocale =
    locale ??
    (document.documentElement.lang.toLowerCase().startsWith('en')
      ? 'en-US'
      : 'zh-CN');

  root.style.setProperty('--accent-primary', primary);
  root.style.setProperty(
    '--accent-primary-hover',
    `color-mix(in srgb, ${primary} 82%, #000000)`,
  );
  root.style.setProperty(
    '--accent-soft',
    `color-mix(in srgb, ${primary} 14%, var(--surface-card))`,
  );
  root.style.setProperty(
    '--surface-hero',
    `linear-gradient(135deg, ${secondary} 0%, color-mix(in srgb, ${secondary} 82%, ${primary}) 100%)`,
  );
  root.dataset.brand = brandName;
  document.title = `${brandName} ${
    activeLocale === 'en-US' ? 'Admin Console' : '管理控制台'
  }`;

  let themeColor = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (!themeColor) {
    themeColor = document.createElement('meta');
    themeColor.name = 'theme-color';
    document.head.append(themeColor);
  }
  themeColor.content = primary;

  const faviconUrl = settings?.faviconUrl?.trim();
  let favicon = document.querySelector<HTMLLinkElement>(
    'link[data-openmole-favicon]',
  );
  if (!faviconUrl) {
    favicon?.remove();
    return;
  }
  if (!favicon) {
    favicon = document.createElement('link');
    favicon.rel = 'icon';
    favicon.dataset.openmoleFavicon = 'true';
    document.head.append(favicon);
  }
  favicon.href = faviconUrl;
}
