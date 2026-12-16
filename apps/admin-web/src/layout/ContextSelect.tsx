import { ActiveContext, ContextOption } from '../types';
import { useI18n } from '../shared/i18n/I18nContext';

export function ContextSelect({
  contexts,
  activeContext,
  loading,
  switching,
  disabled,
  onChange,
}: {
  contexts: ContextOption[];
  activeContext?: ActiveContext;
  loading: boolean;
  switching: boolean;
  disabled: boolean;
  onChange(context: ActiveContext): void;
}) {
  const { t } = useI18n();
  const activeIndex = contexts.findIndex(
    (context) =>
      context.membership.appId === activeContext?.appId &&
      (context.membership.tenantId ?? null) === (activeContext?.tenantId ?? null),
  );
  return (
    <select
      className="context-select"
      aria-label={t('shell.switchContext')}
      value={switching ? '' : activeIndex >= 0 ? String(activeIndex) : ''}
      disabled={disabled || loading || switching || contexts.length === 0}
      onChange={(event) => {
        if (event.target.value === '') return;
        const context = contexts[Number(event.target.value)];
        if (!context) return;
        onChange({
          appId: context?.membership.appId,
          tenantId: context?.membership.tenantId,
        });
      }}
    >
      <option value="" disabled>
        {loading
          ? t('context.loading')
          : switching
            ? t('context.switching')
            : contexts.length
              ? t('context.select')
              : t('context.none')}
      </option>
      {contexts.length
        ? contexts.map((context, index) => (
            <option
              key={`${context.membership.appId}:${context.membership.tenantId ?? 'platform'}`}
              value={index}
            >
              {context.app?.name ?? context.membership.appId} /{' '}
              {context.tenant?.name ?? t('common.platform')}
            </option>
          ))
        : null}
    </select>
  );
}
