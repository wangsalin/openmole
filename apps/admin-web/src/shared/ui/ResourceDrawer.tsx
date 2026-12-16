import { FormEvent, ReactNode, useState } from 'react';
import { ModelFallbackChainEditor } from '../../modules/ai/ModelFallbackChainEditor';
import type { ModelOption } from '../../modules/ai/ModelFallbackChainEditor';
import { ResourceConfig } from '../config/resources';
import { initialValues } from '../utils/format';
import { DrawerFrame } from './DrawerFrame';
import { ErrorBanner } from './ErrorBanner';

function initialModelChainValue(row?: Record<string, unknown>) {
  if (!row) return '[]';
  const config =
    row.config &&
    typeof row.config === 'object' &&
    !Array.isArray(row.config)
      ? (row.config as Record<string, unknown>)
      : {};
  const candidates = [
    ...(Array.isArray(row.fallbackModelIds) ? row.fallbackModelIds : []),
    ...(Array.isArray(config.fallbackModelIds) ? config.fallbackModelIds : []),
    ...(typeof row.fallbackModelId === 'string' ? [row.fallbackModelId] : []),
  ];
  const modelIds = [
    ...new Set(
      candidates.flatMap((value) => {
        if (typeof value !== 'string') return [];
        const normalized = value.trim();
        return normalized ? [normalized] : [];
      }),
    ),
  ];
  return JSON.stringify(modelIds);
}

export function ResourceDrawer({
  config,
  mode,
  row,
  saving,
  error,
  onClose,
  onSubmit,
  renderField,
  modelOptions,
  modelOptionsLoading,
}: {
  config: ResourceConfig;
  mode: 'create' | 'edit';
  row?: Record<string, unknown>;
  saving: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(values: Record<string, string>): void;
  renderField?: (
    field: ResourceConfig['fields'][number],
    values: Record<string, string>,
    setValue: (key: string, value: string) => void,
  ) => ReactNode | undefined;
  modelOptions?: ModelOption[];
  modelOptionsLoading?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial = initialValues(config, row);
    if (row) {
      for (const field of config.fields) {
        if (field.type === 'model-chain') {
          initial[field.key] = initialModelChainValue(row);
        }
      }
    }
    return initial;
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(values);
  }

  return (
    <DrawerFrame
      title={mode === 'create' ? config.createTitle : config.editTitle}
      subtitle="填写必要信息后保存"
      onClose={onClose}
    >
      <form className="drawer-form" onSubmit={submit}>
        {error ? <ErrorBanner error={error} /> : null}
        {config.fields.map((field) => {
          const setValue = (key: string, value: string) =>
            setValues((current) => ({ ...current, [key]: value }));
          const customField = renderField?.(
            field,
            values,
            setValue,
          );
          if (customField) {
            return <div key={field.key}>{customField}</div>;
          }
          if (field.type === 'model-chain') {
            return (
              <div key={field.key} className="resource-model-chain-field">
                <ModelFallbackChainEditor
                  value={values[field.key] ?? '[]'}
                  options={modelOptions ?? []}
                  primaryModelId={values.primaryModelId}
                  onChange={(nextValue) => setValue(field.key, nextValue)}
                />
                {modelOptionsLoading ? (
                  <small className="field-help">正在加载模型选项…</small>
                ) : null}
                {field.help ? (
                  <small className="field-help">{field.help}</small>
                ) : null}
              </div>
            );
          }
          return (
            <label key={field.key}>
              {field.label}
              {field.type === 'select' ? (
                <select
                  required={field.required}
                  disabled={field.key === 'primaryModelId' && modelOptionsLoading}
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValue(field.key, event.target.value)}
                >
                  <option value="">请选择</option>
                  {field.options?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : field.type === 'textarea' ? (
                <textarea
                  required={field.required}
                  placeholder={field.placeholder}
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValue(field.key, event.target.value)}
                />
              ) : field.type === 'checkbox' ? (
                <span className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={values[field.key] === 'true'}
                    onChange={(event) =>
                      setValue(field.key, String(event.target.checked))
                    }
                  />
                  <span>启用</span>
                </span>
              ) : (
                <input
                  type={field.type === 'password' || field.type === 'email' ? field.type : 'text'}
                  required={field.required}
                  readOnly={field.readOnly}
                  minLength={field.minLength}
                  autoComplete={field.type === 'password' ? 'new-password' : undefined}
                  placeholder={field.placeholder}
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValue(field.key, event.target.value)}
                />
              )}
              {field.key === 'primaryModelId' && modelOptionsLoading ? (
                <small className="field-help">正在加载模型选项…</small>
              ) : null}
              {field.help ? (
                <small className="field-help">{field.help}</small>
              ) : null}
            </label>
          );
        })}
        <div className="drawer-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="primary-button" disabled={saving}>
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
