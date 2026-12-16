import { Gift, Plus, Save } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import {
  RechargePackage,
  RechargePackageInput,
} from '../../types/wallet-pricing';

function integer(value: number) {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

export function RechargePackageDrawer({
  item,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  item?: RechargePackage;
  busy: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(input: RechargePackageInput): void;
}) {
  const [values, setValues] = useState({
    name: item?.name ?? '',
    amount: item ? String(item.amount) : '',
    basePoints: item ? String(item.basePoints) : '',
    giftRate: item ? String(item.giftRate) : '0',
    enabled: item?.enabled ?? true,
    status: item?.status ?? 'active',
    sortOrder: item ? String(item.sortOrder) : '0',
    note: item?.note ?? '',
  });
  const [validationError, setValidationError] = useState<string>();
  const preview = useMemo(() => {
    const basePoints = Math.max(0, integer(Number(values.basePoints)));
    const giftRate = Math.max(0, Number(values.giftRate) || 0);
    const giftPoints = Math.floor((basePoints * giftRate) / 100);
    return {
      giftPoints,
      totalPoints: basePoints + giftPoints,
    };
  }, [values.basePoints, values.giftRate]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = values.name.trim();
    const amount = Number(values.amount);
    const basePoints = Number(values.basePoints);
    const giftRate = Number(values.giftRate || 0);
    const sortOrder = Number(values.sortOrder || 0);

    if (name.length < 2) {
      setValidationError('充值包名称至少需要 2 个字符。');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setValidationError('支付金额必须大于 0。');
      return;
    }
    if (!Number.isInteger(basePoints) || basePoints <= 0) {
      setValidationError('基础点数必须是大于 0 的整数。');
      return;
    }
    if (!Number.isFinite(giftRate) || giftRate < 0 || giftRate > 100) {
      setValidationError('赠送比例必须在 0% 到 100% 之间。');
      return;
    }
    if (!Number.isInteger(sortOrder) || sortOrder < 0) {
      setValidationError('排序值必须是大于或等于 0 的整数。');
      return;
    }

    setValidationError(undefined);
    onSubmit({
      appId: item?.appId,
      name,
      amount,
      basePoints,
      giftRate,
      enabled: values.enabled,
      status: values.status,
      sortOrder,
      note: values.note.trim() || undefined,
    });
  }

  return (
    <DrawerFrame
      title={item ? '编辑充值包' : '新增充值包'}
      subtitle="充值包只影响新购买，不会追溯修改已有钱包流水"
      role="dialog"
      ariaModal
      ariaLabel={item ? '编辑充值包' : '新增充值包'}
      closeAriaLabel="关闭充值包编辑"
      closeDisabled={busy}
      closeAutoFocus
      onEscape={() => {
        if (!busy) onClose();
      }}
      onClose={onClose}
    >
      <form className="drawer-form recharge-package-form" onSubmit={submit}>
        {error ? <ErrorBanner error={error} /> : null}
        {validationError ? (
          <div className="form-error" role="alert">
            {validationError}
          </div>
        ) : null}

        <label>
          充值包名称 *
          <input
            required
            value={values.name}
            placeholder="例如：专业版 10,000 点"
            onChange={(event) =>
              setValues((current) => ({ ...current, name: event.target.value }))
            }
          />
        </label>

        <div className="form-grid two-columns">
          <label>
            支付金额 *
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              value={values.amount}
              onChange={(event) =>
                setValues((current) => ({ ...current, amount: event.target.value }))
              }
            />
          </label>
          <label>
            基础点数 *
            <input
              required
              type="number"
              min="1"
              step="1"
              value={values.basePoints}
              onChange={(event) =>
                setValues((current) => ({ ...current, basePoints: event.target.value }))
              }
            />
          </label>
          <label>
            赠送比例
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={values.giftRate}
              onChange={(event) =>
                setValues((current) => ({ ...current, giftRate: event.target.value }))
              }
            />
          </label>
          <label>
            排序
            <input
              type="number"
              min="0"
              step="1"
              value={values.sortOrder}
              onChange={(event) =>
                setValues((current) => ({ ...current, sortOrder: event.target.value }))
              }
            />
          </label>
        </div>

        <div className="recharge-preview" aria-live="polite">
          <Gift size={18} aria-hidden="true" />
          <div>
            <span>预计到账</span>
            <strong>{preview.totalPoints.toLocaleString('zh-CN')} 点</strong>
          </div>
          <small>
            基础 {integer(Number(values.basePoints || 0)).toLocaleString('zh-CN')} 点 +
            赠送 {preview.giftPoints.toLocaleString('zh-CN')} 点
          </small>
        </div>

        <label>
          运营备注
          <textarea
            rows={3}
            maxLength={500}
            value={values.note}
            placeholder="说明适用渠道、活动时间或限制条件"
            onChange={(event) =>
              setValues((current) => ({ ...current, note: event.target.value }))
            }
          />
        </label>

        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={values.enabled}
            onChange={(event) =>
              setValues((current) => ({ ...current, enabled: event.target.checked }))
            }
          />
          <span>允许租户购买此充值包</span>
        </label>

        <div className="drawer-actions">
          <button
            type="button"
            className="ghost-button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button type="submit" className="primary-button" disabled={busy}>
            {item ? <Save size={15} /> : <Plus size={15} />}
            {busy ? '保存中…' : item ? '保存修改' : '创建充值包'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
