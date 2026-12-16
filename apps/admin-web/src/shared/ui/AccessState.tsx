import { ErrorBanner } from './ErrorBanner';
import { Page } from './Page';
import { useI18n } from '../i18n/I18nContext';

export function AccessState({
  title,
  message,
  error,
  onRetry,
}: {
  title: string;
  message: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <Page title={title}>
      <section className="panel">
        <p>{message}</p>
        {error ? <ErrorBanner error={error} /> : null}
        {onRetry ? (
          <button type="button" className="ghost-button" onClick={onRetry}>
            {t('common.retry')}
          </button>
        ) : null}
      </section>
    </Page>
  );
}
