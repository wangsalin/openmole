import { formatError } from '../utils/format';
import { useI18n } from '../i18n/I18nContext';

export function ErrorBanner({ error }: { error: unknown }) {
  const { locale } = useI18n();
  return <div className="error-banner">{formatError(error, locale)}</div>;
}
