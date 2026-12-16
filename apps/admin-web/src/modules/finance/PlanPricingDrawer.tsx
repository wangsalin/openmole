import { Save } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import {
  PricingPlan,
  PricingPlanUpdateInput,
} from '../../types/wallet-pricing';

export function PlanPricingDrawer({
  plan,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  plan: PricingPlan;
  busy: boolean;
  error?: unknown;
  onClose(): void;
  onSubmit(input: PricingPlanUpdateInput): void;
}) {
  const [values, setValues] = useState({
    name: plan.name,
    description: plan.description ?? '',
    priceMonthly: String(plan.priceMonthly ?? 0),
    priceYearly: String(plan.priceYearly ?? 0),
    giftPoints: String(plan.giftPoints ?? 0),
    storageQuotaMb:
      plan.storageQuotaMb === null || plan.storageQuotaMb === undefined
        ? ''
        : String(plan.storageQuotaMb),
    status: plan.status,
    isPublic: plan.isPublic,
    isRecommended: plan.isRecommended,
  });
  const [validationError, setValidationError] = useState<string>();
  const annualSaving = useMemo(() => {
    const monthly = Number(values.priceMonthly);
    const yearly = Number(values.priceYearly);
    if (
      !Number.isFinite(monthly) ||
      !Number.isFinite(yearly) ||
      monthly <= 0 ||
      yearly <= 0
    ) {
      return null;
    }
    return Math.max(0, ((monthly * 12 - yearly) / (monthly * 12)) * 100);
  }, [values.priceMonthly, values.priceYearly]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = values.name.trim();
    const priceMonthly = Number(values.priceMonthly);
    const priceYearly = Number(values.priceYearly);
    const giftPoints = Number(values.giftPoints);
    const storageQuotaMb = values.storageQuotaMb
      ? Number(values.storageQuotaMb)
      : null;

    if (name.length < 2) {
      setValidationError('套餐名称至少需要 2 个字符。');
      return;
    }
    if (
      !Number.isFinite(priceMonthly) ||
      priceMonthly < 0 ||
      !Number.isFinite(priceYearly) ||
      priceYearly < 0
    ) {
      setValidationError('月付和年付价格必须是大于或等于 0 的金额。');
      return;
    }
    if (!Number.isInteger(giftPoints) || giftPoints < 0) {
      setValidationError('赠送点数必须是大于或等于 0 的整数。');
      return;
    }
    if (
      storageQuotaMb !== null &&
      (!Number.isInteger(storageQuotaMb) || storageQuotaMb < 0)
    ) {
      setValidationError('存储配额必须是大于或等于 0 的整数（MB）。');
      return;
    }
    if (
      priceMonthly > 0 &&
      priceYearly > 0 &&
      priceYearly > priceMonthly * 12
    ) {
      setValidationError('年付价格高于 12 个月月付价格，请核对优惠设置。');
      return;
    }

    setValidationError(undefined);
    onSubmit({
      name,
      description: values.description.trim(),
      priceMonthly,
      priceYearly,
      giftPoints,
      storageQuotaMb,
      status: values.status,
      isPublic: values.isPublic,
      isRecommended: values.isRecommended,
    });
  }

  return (
    <DrawerFrame
      title="编辑套餐档位"
      subtitle="价格、赠送点数与存储配额会用于新订阅和新订单"
      role="dialog"
      ariaModal
      ariaLabel="编辑套餐档位"
      closeAriaLabel="关闭套餐编辑"
      closeDisabled={busy}
      closeAutoFocus
      onEscape={() => {
        if (!busy) onClose();
      }}
      onClose={onClose}
    >
      <form className="drawer-form plan-pricing-form" onSubmit={submit}>
        {error ? <ErrorBanner error={error} /> : null}
        {validationError ? (
          <div className="form-error" role="alert">
            {validationError}
          </div>
        ) : null}

        <label>
          套餐名称 *
          <input
            required
            value={values.name}
            onChange={(event) =>
              setValues((current) => ({ ...current, name: event.target.value }))
            }
          />
        </label>
        <label>
          套餐说明
          <textarea
            rows={3}
            maxLength={500}
            value={values.description}
            onChange={(event) =>
              setValues((current) => ({
                ...current,
                description: event.target.value,
              }))
            }
          />
        </label>
        <div className="form-grid two-columns">
          <label>
            月付价格 *
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={values.priceMonthly}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  priceMonthly: event.target.value,
                }))
              }
            />
          </label>
          <label>
            年付价格 *
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={values.priceYearly}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  priceYearly: event.target.value,
                }))
              }
            />
          </label>
          <label>
            赠送点数
            <input
              type="number"
              min="0"
              step="1"
              value={values.giftPoints}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  giftPoints: event.target.value,
                }))
              }
            />
          </label>
          <label>
            存储配额（MB）
            <input
              type="number"
              min="0"
              step="1"
              value={values.storageQuotaMb}
              placeholder="留空表示不限制"
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  storageQuotaMb: event.target.value,
                }))
              }
            />
          </label>
        </div>

        <div className="plan-pricing-annual-note" aria-live="polite">
          <span>年付相较月付 12 个月</span>
          <strong>
            {annualSaving === null
              ? '待填写价格'
              : annualSaving > 0
                ? `优惠 ${annualSaving.toFixed(1)}%`
                : '无优惠'}
          </strong>
        </div>

        <label>
          套餐状态
          <select
            value={values.status}
            onChange={(event) =>
              setValues((current) => ({ ...current, status: event.target.value }))
            }
          >
            <option value="active">启用</option>
            <option value="disabled">停用</option>
          </select>
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={values.isPublic}
            onChange={(event) =>
              setValues((current) => ({
                ...current,
                isPublic: event.target.checked,
              }))
            }
          />
          <span>在定价页公开展示</span>
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={values.isRecommended}
            onChange={(event) =>
              setValues((current) => ({
                ...current,
                isRecommended: event.target.checked,
              }))
            }
          />
          <span>标记为推荐套餐</span>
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
            <Save size={15} />
            {busy ? '保存中…' : '保存套餐档位'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
