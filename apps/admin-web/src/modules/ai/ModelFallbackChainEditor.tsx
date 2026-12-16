import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import './aiRuntime.css';

export interface ModelOption {
  label: string;
  value: string;
}

const MAX_FALLBACK_MODELS = 8;

export function modelOptionsFromRecords(
  rows: Record<string, unknown>[],
): ModelOption[] {
  return rows.flatMap((row) => {
    const value =
      row.id === null || row.id === undefined ? '' : String(row.id).trim();
    if (!value) return [];
    const name = String(row.name ?? row.modelKey ?? value);
    const modelKey =
      typeof row.modelKey === 'string' &&
      row.modelKey.trim() &&
      row.modelKey.trim() !== name
        ? ` (${row.modelKey.trim()})`
        : '';
    const status =
      typeof row.status === 'string' && row.status && row.status !== 'active'
        ? ` · ${row.status}`
        : '';
    return [{ label: `${name}${modelKey}${status}`, value }];
  });
}

function parseModelIds(value: string) {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    if (!Array.isArray(parsed)) return [];
    const modelIds: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const normalized = item.trim();
      if (normalized && !modelIds.includes(normalized)) {
        modelIds.push(normalized);
      }
    }
    return modelIds;
  } catch {
    return [];
  }
}

export function ModelFallbackChainEditor({
  value,
  options,
  primaryModelId,
  onChange,
}: {
  value: string;
  options: ModelOption[];
  primaryModelId?: string;
  onChange(value: string): void;
}) {
  const parsedModelIds = useMemo(() => parseModelIds(value), [value]);
  const modelIds = useMemo(
    () => parsedModelIds.filter((modelId) => modelId !== primaryModelId),
    [parsedModelIds, primaryModelId],
  );
  const availableOptions = useMemo(
    () =>
      options.filter(
        (option) =>
          option.value !== primaryModelId &&
          !modelIds.includes(option.value),
      ),
    [modelIds, options, primaryModelId],
  );
  const [selected, setSelected] = useState('');

  useEffect(() => {
    if (primaryModelId && parsedModelIds.includes(primaryModelId)) {
      onChange(JSON.stringify(modelIds));
    }
  }, [modelIds, onChange, parsedModelIds, primaryModelId]);

  useEffect(() => {
    if (
      selected &&
      availableOptions.some((option) => option.value === selected)
    ) {
      return;
    }
    setSelected(availableOptions[0]?.value ?? '');
  }, [availableOptions, selected]);

  const limitReached = modelIds.length >= MAX_FALLBACK_MODELS;

  function commit(next: string[]) {
    onChange(JSON.stringify(next));
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= modelIds.length) return;
    const next = [...modelIds];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  }

  return (
    <fieldset className="model-chain-field">
      <legend>模型回退链</legend>
      <p>
        主模型不可用时，按照以下顺序逐个尝试。越靠前优先级越高。
      </p>
      <div className="model-chain-add">
        <select
          aria-label="选择备用模型"
          value={selected}
          disabled={!availableOptions.length || limitReached}
          onChange={(event) => setSelected(event.target.value)}
        >
          {availableOptions.length ? (
            availableOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))
          ) : (
            <option value="">
              {limitReached ? '已达到 8 个备用模型上限' : '暂无可添加的模型'}
            </option>
          )}
        </select>
        <button
          type="button"
          className="secondary-button"
          disabled={!selected || limitReached}
          onClick={() => {
            if (!selected) return;
            commit([...modelIds, selected]);
            setSelected('');
          }}
        >
          <Plus size={15} /> 添加
        </button>
      </div>
      {modelIds.length ? (
        <ol className="model-chain-list">
          {modelIds.map((modelId, index) => {
            const label =
              options.find((option) => option.value === modelId)?.label ??
              modelId;
            return (
              <li key={modelId}>
                <span className="model-chain-order">{index + 1}</span>
                <div>
                  <strong>{label}</strong>
                  <code>{modelId}</code>
                </div>
                <div className="model-chain-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`提高 ${label} 的回退优先级`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`降低 ${label} 的回退优先级`}
                    disabled={index === modelIds.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`从回退链移除 ${label}`}
                    onClick={() =>
                      commit(
                        modelIds.filter((item) => item !== modelId),
                      )
                    }
                  >
                    <X size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="model-chain-empty">
          当前仅使用主模型。可按需添加最多 8 个备用模型。
        </div>
      )}
    </fieldset>
  );
}
