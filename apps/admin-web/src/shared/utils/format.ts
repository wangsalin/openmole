import { ApiError } from '../../api';
import { errorMessages } from '../config/labels';
import { ResourceConfig, statusOptions, tenantStatusOptions } from '../config/resources';
import { translate, type Locale } from '../i18n/messages';

export function initialValues(config: ResourceConfig, row?: Record<string, unknown>) {
  const values: Record<string, string> = {};
  for (const field of config.fields) {
    if (!row && field.defaultValue !== undefined) {
      values[field.key] = field.defaultValue;
    } else if (field.key === 'valueText') {
      values[field.key] = row?.value ? JSON.stringify(row.value, null, 2) : '';
    } else if (field.key === 'configText') {
      values[field.key] = row?.config ? JSON.stringify(row.config, null, 2) : '';
    } else if (field.key === 'fallbackModelIds') {
      const configured = Array.isArray(
        (row?.config as Record<string, unknown> | undefined)?.fallbackModelIds,
      )
        ? ((row?.config as Record<string, unknown>).fallbackModelIds as unknown[])
        : [];
      const legacy =
        typeof row?.fallbackModelId === 'string' && row.fallbackModelId
          ? [row.fallbackModelId]
          : [];
      const chain = [...configured, ...legacy].filter(
        (value, index, all): value is string =>
          typeof value === 'string' &&
          value.trim() !== '' &&
          all.indexOf(value) === index,
      );
      values[field.key] = JSON.stringify(chain);
    } else if (field.type === 'checkbox') {
      values[field.key] = row?.[field.key] ? 'true' : '';
    } else {
      values[field.key] = row?.[field.key] === undefined ? '' : String(row[field.key] ?? '');
    }
  }
  return values;
}

export function compactValues(values: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== ''),
  );
}

export function statusLabel(value: string) {
  return (
    [...statusOptions, ...tenantStatusOptions].find((option) => option.value === value)
      ?.label ?? value
  );
}

export function formatError(error: unknown, locale: Locale = 'zh-CN') {
  if (error instanceof SyntaxError) {
    return translate(locale, 'common.jsonInvalid');
  }
  if (error instanceof Error && error.message === 'JSON_PARSE_FAILED') {
    return translate(locale, 'common.jsonInvalid');
  }
  if (!(error instanceof ApiError)) {
    return translate(locale, 'common.requestFailed');
  }
  const code = error.body?.code;
  const message = code ? errorMessages[code] : undefined;
  return `${code ?? error.status}: ${message ?? error.message}`;
}

export function formatCell(value: unknown) {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string' && [...statusOptions, ...tenantStatusOptions].some((option) => option.value === value)) {
    return statusLabel(value);
  }
  if (typeof value === 'string' && value.includes('T') && !Number.isNaN(Date.parse(value))) {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function formatRecordValue(key: string, value: unknown, statusLabels?: Record<string, string>) {
  if (key === 'status' && typeof value === 'string' && statusLabels && Object.hasOwn(statusLabels, value)) {
    return statusLabels[value];
  }
  return formatCell(value);
}

export function compareTableValues(left: unknown, right: unknown) {
  if (left === right) return 0;
  if (left === null || left === undefined) return -1;
  if (right === null || right === undefined) return 1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);

  const leftText = String(left);
  const rightText = String(right);
  const leftTimestamp = Date.parse(leftText);
  const rightTimestamp = Date.parse(rightText);
  if (Number.isFinite(leftTimestamp) && Number.isFinite(rightTimestamp) &&
    /^\d{4}-\d{2}-\d{2}/.test(leftText) && /^\d{4}-\d{2}-\d{2}/.test(rightText)) {
    return leftTimestamp - rightTimestamp;
  }

  const leftNumber = leftText.trim() === '' ? Number.NaN : Number(leftText);
  const rightNumber = rightText.trim() === '' ? Number.NaN : Number(rightText);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber;

  return leftText.localeCompare(rightText, 'zh-CN', { numeric: true, sensitivity: 'base' });
}
