import { Languages, Monitor, Moon, Sun } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { useTheme } from '../theme/ThemeContext';

export function UiPreferencesControls({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  const { locale, setLocale, t } = useI18n();
  const { preference, cycleTheme } = useTheme();

  const themeLabel =
    preference === 'light'
      ? t('preferences.themeLight')
      : preference === 'dark'
        ? t('preferences.themeDark')
        : t('preferences.themeSystem');
  const ThemeIcon =
    preference === 'light'
      ? Sun
      : preference === 'dark'
        ? Moon
        : Monitor;
  const languageAction =
    locale === 'zh-CN'
      ? t('preferences.switchToEnglish')
      : t('preferences.switchToChinese');

  return (
    <div
      className={`ui-preferences${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      aria-label={t('preferences.controlsAria')}
    >
      <button
        type="button"
        className="preference-button"
        aria-label={languageAction}
        title={languageAction}
        onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
      >
        <Languages size={17} aria-hidden="true" />
        <span>{locale === 'zh-CN' ? '中' : 'EN'}</span>
      </button>
      <button
        type="button"
        className="preference-button"
        aria-label={t('preferences.themeMode', { mode: themeLabel })}
        title={t('preferences.themeMode', { mode: themeLabel })}
        onClick={cycleTheme}
      >
        <ThemeIcon size={17} aria-hidden="true" />
        <span>{themeLabel}</span>
      </button>
    </div>
  );
}
