import { FieldConfig } from '../config/resources';

export function FilterBar({
  fields,
  values,
  onChange,
  onApply,
  onReset,
  invalid,
}: {
  fields: FieldConfig[];
  values: Record<string, string>;
  onChange(values: Record<string, string>): void;
  onApply?: () => void;
  onReset?: () => void;
  invalid?: boolean;
}) {
  return (
    <form
      className="filter-bar"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) onApply?.();
      }}
    >
      {fields.map((field) => (
        <label key={field.key}>
          <span>{field.label}</span>
          {field.type === 'select' ? (
            <select
              value={values[field.key] ?? ''}
              onChange={(event) => onChange({ ...values, [field.key]: event.target.value })}
            >
              <option value="">全部</option>
              {field.options?.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={
                field.type === 'datetime-local'
                  ? 'datetime-local'
                  : field.type === 'date'
                    ? 'date'
                    : field.type === 'email'
                      ? 'email'
                      : 'text'
              }
              value={values[field.key] ?? ''}
              placeholder={field.placeholder}
              onChange={(event) => onChange({ ...values, [field.key]: event.target.value })}
            />
          )}
        </label>
      ))}
      <div className="filter-actions">
        {onApply ? (
          <button type="submit" className="primary-button" disabled={invalid}>
            筛选
          </button>
        ) : null}
        <button type="button" className="ghost-button" onClick={onReset ?? (() => onChange({}))}>
          重置
        </button>
      </div>
    </form>
  );
}
