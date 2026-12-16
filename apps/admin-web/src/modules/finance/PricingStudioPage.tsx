import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calculator,
  CircleDollarSign,
  Coins,
  Gift,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../api';
import {
  createRechargePackage,
  listPricingFeatures,
  listPricingPlans,
  listRechargePackages,
  updatePricingFeaturesBatch,
  updatePricingPlan,
  updateRechargePackage,
} from '../../api/modules/wallet-pricing';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import {
  PreSaveCheckItem,
  PreSaveChecklist,
} from '../../shared/ui/PreSaveChecklist';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  PricingFeatureBatchUpdateItem,
  PricingPlan,
  PricingPlanUpdateInput,
  RechargePackage,
  RechargePackageInput,
} from '../../types/wallet-pricing';
import { PlanPricingDrawer } from './PlanPricingDrawer';
import { RechargePackageDrawer } from './RechargePackageDrawer';
import {
  FeatureDraft,
  buildPricingBatchPayload,
  createFeatureDrafts,
  featureChanged,
} from './walletPricingModel';
import './wallet-pricing.css';
import './finance-ios.css';

function asNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatMoney(value: unknown, currency = 'CNY') {
  const amount = asNumber(value);
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function formatPoints(value: unknown) {
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: 2,
  }).format(asNumber(value));
}

function formatStorage(value: unknown) {
  const megabytes = asNumber(value);
  if (megabytes <= 0) return '未配置';
  if (megabytes >= 1024) {
    return `${new Intl.NumberFormat('zh-CN', {
      maximumFractionDigits: 1,
    }).format(megabytes / 1024)} GB`;
  }
  return `${megabytes.toLocaleString('zh-CN')} MB`;
}

function validPointValue(value: string) {
  if (!value.trim()) return false;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0;
}

function PlanCard({
  plan,
  active,
  onSelect,
}: {
  plan: PricingPlan;
  active: boolean;
  onSelect(): void;
}) {
  return (
    <button
      type="button"
      className={`pricing-plan-card${active ? ' is-active' : ''}`}
      aria-pressed={active}
      onClick={onSelect}
    >
      <span className="pricing-plan-card-top">
        <span>
          <strong>{plan.name}</strong>
          <small>{plan.description || '未填写套餐说明'}</small>
        </span>
        {plan.isRecommended ? (
          <span className="status-badge badge-success">
            <Sparkles size={12} />
            推荐
          </span>
        ) : null}
      </span>
      <span className="pricing-plan-prices">
        <span>
          <small>月付</small>
          <strong>{formatMoney(plan.priceMonthly)}</strong>
        </span>
        <span>
          <small>年付</small>
          <strong>{formatMoney(plan.priceYearly)}</strong>
        </span>
      </span>
      <span className="pricing-plan-meta">
        <span>
          <Gift size={14} />
          赠送 {formatPoints(plan.giftPoints)} 点
        </span>
        <span>
          <Calculator size={14} />
          存储 {formatStorage(plan.storageQuotaMb)}
        </span>
      </span>
    </button>
  );
}

function RechargePackageCard({
  item,
  canEdit,
  onEdit,
}: {
  item: RechargePackage;
  canEdit: boolean;
  onEdit(): void;
}) {
  return (
    <article className={`recharge-package-card${item.enabled ? ' is-enabled' : ''}`}>
      <header>
        <div>
          <span>{formatMoney(item.amount)}</span>
          <strong>{item.name}</strong>
        </div>
        <span className={`status-badge badge-${item.enabled ? 'success' : 'neutral'}`}>
          {item.enabled ? '可购买' : '已停用'}
        </span>
      </header>
      <div className="recharge-package-points">
        <strong>{formatPoints(item.totalPoints)}</strong>
        <span>到账点数</span>
      </div>
      <dl>
        <div>
          <dt>基础点数</dt>
          <dd>{formatPoints(item.basePoints)}</dd>
        </div>
        <div>
          <dt>赠送比例</dt>
          <dd>{asNumber(item.giftRate).toFixed(2).replace(/\.?0+$/, '')}%</dd>
        </div>
        <div>
          <dt>赠送点数</dt>
          <dd>{formatPoints(item.giftPoints)}</dd>
        </div>
      </dl>
      {item.note ? <p>{item.note}</p> : null}
      {canEdit ? (
        <button type="button" className="ghost-button" onClick={onEdit}>
          <Pencil size={14} />
          编辑充值包
        </button>
      ) : null}
    </article>
  );
}

export function PricingStudioPage({
  canUpdatePricing,
  canUpdateRecharge,
}: {
  canUpdatePricing: boolean;
  canUpdateRecharge: boolean;
}) {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canReadPlans = permissions.can('billing.plan.read');
  const canReadPricing = permissions.can('finance.pricing.read');
  const canReadRecharge = permissions.can('finance.recharge.read');
  const canEditPricing =
    canUpdatePricing && permissions.can('finance.pricing.update');
  const canEditRecharge =
    canUpdateRecharge && permissions.can('finance.recharge.update');
  const canEditPlan = permissions.can('billing.plan.update');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, FeatureDraft>>({});
  const [featureSearch, setFeatureSearch] = useState('');
  const [notice, setNotice] = useState<string>();
  const [packageDrawer, setPackageDrawer] = useState<
    { item?: RechargePackage } | undefined
  >();
  const [planEditing, setPlanEditing] = useState(false);

  const plansQuery = useQuery({
    queryKey: ['finance', 'pricing-plans', activeContext],
    queryFn: ({ signal }) => listPricingPlans(activeContext, signal),
    enabled: canReadPlans,
  });
  const featuresQuery = useQuery({
    queryKey: [
      'finance',
      'pricing-features',
      activeContext,
      selectedPlanId,
    ],
    queryFn: ({ signal }) =>
      listPricingFeatures(
        {
          page: 1,
          pageSize: 100,
          planId: selectedPlanId || undefined,
        },
        activeContext,
        signal,
      ),
    enabled: Boolean(selectedPlanId && canReadPricing),
  });
  const packagesQuery = useQuery({
    queryKey: ['finance', 'recharge-packages', activeContext],
    queryFn: ({ signal }) =>
      listRechargePackages(
        { page: 1, pageSize: 100 },
        activeContext,
        signal,
      ),
    enabled: canReadRecharge,
  });

  useEffect(() => {
    if (selectedPlanId || !plansQuery.data?.length) return;
    const preferred =
      plansQuery.data.find((plan) => plan.isRecommended) ?? plansQuery.data[0];
    setSelectedPlanId(preferred.id);
  }, [plansQuery.data, selectedPlanId]);

  const selectedPlan = plansQuery.data?.find(
    (plan) => plan.id === selectedPlanId,
  );
  const features = useMemo(
    () =>
      (featuresQuery.data?.items ?? []).filter(
        (item) => item.planId === selectedPlanId,
      ),
    [featuresQuery.data?.items, selectedPlanId],
  );

  useEffect(() => {
    setDrafts(createFeatureDrafts(features));
  }, [features]);

  const visibleFeatures = useMemo(() => {
    const term = featureSearch.trim().toLowerCase();
    if (!term) return features;
    return features.filter((item) =>
      [item.featureName, item.featureKey, item.module]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term)),
    );
  }, [featureSearch, features]);

  const changedFeatures = useMemo(
    () => buildPricingBatchPayload(features, drafts),
    [drafts, features],
  );

  const validation = useMemo(() => {
    const invalidPointValues = features.filter((item) => {
      const draft = drafts[item.id];
      return (
        !draft ||
        !validPointValue(draft.unitPricePoints) ||
        !validPointValue(draft.advancedAddonPoints)
      );
    });
    const missingNotes = features.filter((item) => {
      const draft = drafts[item.id];
      if (!draft) return false;
      const hasPointCharge =
        Number(draft.unitPricePoints) > 0 ||
        Number(draft.advancedAddonPoints) > 0;
      return hasPointCharge && draft.pricingNote.trim().length === 0;
    });
    return { invalidPointValues, missingNotes };
  }, [drafts, features]);

  const checks: PreSaveCheckItem[] = [
    {
      id: 'points',
      label: '扣点值必须为非负整数',
      detail:
        validation.invalidPointValues.length > 0
          ? `${validation.invalidPointValues.length} 个功能存在负数、小数或空值。`
          : '所有已配置功能扣点值有效。',
      status: validation.invalidPointValues.length ? 'block' : 'pass',
    },
    {
      id: 'notes',
      label: '收费功能需填写运营口径',
      detail:
        validation.missingNotes.length > 0
          ? `${validation.missingNotes.length} 个收费功能缺少运营说明。`
          : '收费功能均有可对外解释的扣点说明。',
      status: validation.missingNotes.length ? 'block' : 'pass',
    },
    {
      id: 'matrix',
      label: '套餐功能矩阵完整性',
      detail: features.length
        ? `已读取 ${features.length} 个功能项。`
        : '当前套餐尚未关联功能项，可先在计费套餐中完成功能配置。',
      status: features.length ? 'pass' : 'warn',
    },
    {
      id: 'plan',
      label: '套餐价格与状态',
      detail: selectedPlan
        ? `${selectedPlan.name} 当前状态为 ${selectedPlan.status}，月付 ${formatMoney(
            selectedPlan.priceMonthly,
          )}。`
        : '请先选择一个套餐。',
      status: selectedPlan?.status === 'active' ? 'pass' : 'warn',
    },
  ];

  const savePricing = useMutation({
    mutationFn: (updates: PricingFeatureBatchUpdateItem[]) =>
      updatePricingFeaturesBatch(updates, activeContext),
    onSuccess: async (result) => {
      setNotice(`已在一个事务中保存 ${result.updated} 项功能扣点配置。`);
      await queryClient.invalidateQueries({
        queryKey: ['finance', 'pricing-features'],
      });
    },
  });

  const savePackage = useMutation({
    mutationFn: ({
      item,
      input,
    }: {
      item?: RechargePackage;
      input: RechargePackageInput;
    }) => {
      if (item) {
        return updateRechargePackage(item.id, input, activeContext);
      }
      const appId = activeContext?.appId ?? selectedPlan?.appId;
      if (!appId) throw new Error('请先选择具体 App 工作空间。');
      return createRechargePackage({ ...input, appId }, activeContext);
    },
    onSuccess: async (saved) => {
      setPackageDrawer(undefined);
      setNotice(`充值包“${saved.name}”已保存。`);
      await queryClient.invalidateQueries({
        queryKey: ['finance', 'recharge-packages'],
      });
    },
  });
  const savePlan = useMutation({
    mutationFn: (input: PricingPlanUpdateInput) => {
      if (!selectedPlan) throw new Error('请先选择套餐。');
      return updatePricingPlan(selectedPlan.id, input, activeContext);
    },
    onSuccess: async (saved) => {
      setPlanEditing(false);
      setNotice(`套餐“${saved.name}”的基础定价已更新。`);
      await queryClient.invalidateQueries({
        queryKey: ['finance', 'pricing-plans'],
      });
    },
  });

  useEffect(() => {
    if (!changedFeatures.length) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [changedFeatures.length]);

  if (!canReadPlans) {
    return (
      <AccessState
        title="无权进入定价工作台"
        message="当前角色缺少 billing.plan.read 权限。"
      />
    );
  }

  if (
    plansQuery.error instanceof ApiError &&
    plansQuery.error.status === 403
  ) {
    return (
      <AccessState
        title="无权进入定价工作台"
        message="当前角色缺少 billing.plan.read 权限。"
      />
    );
  }

  const packages = packagesQuery.data?.items ?? [];
  const canSave =
    canEditPricing &&
    changedFeatures.length > 0 &&
    validation.invalidPointValues.length === 0 &&
    validation.missingNotes.length === 0 &&
    !savePricing.isPending;

  function confirmDiscardPricingChanges() {
    if (!changedFeatures.length) return true;
    return window.confirm(
      '当前定价矩阵有未保存变更。离开或刷新会丢失这些修改，是否继续？',
    );
  }

  return (
    <div className="finance-page finance-ios pricing-page">
      <Page
      title="套餐与点数定价"
      description="在同一工作台核对套餐档位、功能扣点矩阵与点数充值包，保存前自动检查异常价格"
      right={
        <div className="page-actions">
          <button
            type="button"
            className="ghost-button"
            disabled={plansQuery.isFetching || featuresQuery.isFetching}
            onClick={() => {
              if (!confirmDiscardPricingChanges()) return;
              void plansQuery.refetch();
              void featuresQuery.refetch();
              void packagesQuery.refetch();
            }}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          {canEditRecharge ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                savePackage.reset();
                setPackageDrawer({});
              }}
            >
              <Plus size={15} />
              新增充值包
            </button>
          ) : null}
        </div>
      }
    >
      {notice ? (
        <SuccessBanner message={notice} onClose={() => setNotice(undefined)} />
      ) : null}
      {plansQuery.error ? <ErrorBanner error={plansQuery.error} /> : null}

      <section className="panel pricing-plan-section">
        <div className="panel-heading">
          <div>
            <h2>套餐档位</h2>
            <p>选择套餐后调整价格、赠送点数、存储配额与功能扣点。</p>
          </div>
          <div className="pricing-plan-heading-actions">
            {canEditPlan && selectedPlan ? (
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  savePlan.reset();
                  setPlanEditing(true);
                }}
              >
                <Pencil size={14} />
                编辑套餐档位
              </button>
            ) : null}
            {plansQuery.isPending ? (
              <span className="finance-live-status">读取中</span>
            ) : null}
          </div>
        </div>
        {plansQuery.isPending ? (
          <div className="pricing-plan-grid" aria-busy="true">
            {Array.from({ length: 4 }, (_, index) => (
              <div className="finance-skeleton pricing-plan-skeleton" key={index} />
            ))}
          </div>
        ) : plansQuery.data?.length ? (
          <div className="pricing-plan-grid">
            {plansQuery.data.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                active={plan.id === selectedPlanId}
                onSelect={() => {
                  if (plan.id === selectedPlanId) return;
                  if (!confirmDiscardPricingChanges()) return;
                  setSelectedPlanId(plan.id);
                }}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <CircleDollarSign size={24} />
            <strong>当前 App 还没有套餐</strong>
            <span>请先在计费套餐页面创建套餐档位，再配置功能扣点。</span>
          </div>
        )}
      </section>

      <div className="pricing-workbench-grid">
        <section className="panel pricing-matrix-panel">
          <div className="panel-heading">
            <div>
              <h2>功能扣点矩阵</h2>
              <p>
                {selectedPlan
                  ? `${selectedPlan.name} · ${features.length} 个功能项`
                  : '请选择套餐'}
              </p>
            </div>
            <label className="pricing-feature-search">
              <span className="sr-only">搜索功能</span>
              <input
                value={featureSearch}
                placeholder="搜索功能名称或标识"
                onChange={(event) => setFeatureSearch(event.target.value)}
              />
            </label>
          </div>

          {canReadPricing && featuresQuery.error ? (
            <ErrorBanner error={featuresQuery.error} />
          ) : null}
          {savePricing.error ? <ErrorBanner error={savePricing.error} /> : null}

          {!canReadPricing ? (
            <p className="permission-note">
              当前角色缺少 finance.pricing.read 权限，无法查看功能扣点矩阵。
            </p>
          ) : featuresQuery.isPending && selectedPlanId ? (
            <div className="empty-state">正在读取套餐功能…</div>
          ) : visibleFeatures.length ? (
            <div className="table-wrap pricing-matrix-wrap">
              <table className="pricing-matrix-table">
                <thead>
                  <tr>
                    <th>功能</th>
                    <th>额度配置</th>
                    <th>单次扣点</th>
                    <th>高级能力附加</th>
                    <th>运营口径</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleFeatures.map((item) => {
                    const draft = drafts[item.id];
                    if (!draft) return null;
                    const invalid =
                      !validPointValue(draft.unitPricePoints) ||
                      !validPointValue(draft.advancedAddonPoints);
                    return (
                      <tr
                        key={item.id}
                        className={featureChanged(item, draft) ? 'is-dirty' : undefined}
                      >
                        <td data-label="功能">
                          <div className="pricing-feature-name">
                            <strong>{item.featureName || item.featureKey}</strong>
                            <small>
                              {item.module || '通用'} · {item.featureKey}
                            </small>
                          </div>
                        </td>
                        <td data-label="额度配置">
                          <div className="pricing-quota-cell">
                            <strong>
                              {item.quotaLimit === null ||
                              item.quotaLimit === undefined
                                ? '不限'
                                : formatPoints(item.quotaLimit)}
                            </strong>
                            <small>
                              {item.quotaType || 'count'} /{' '}
                              {item.resetCycle || '不重置'}
                            </small>
                          </div>
                        </td>
                        <td data-label="单次扣点">
                          <input
                            className={invalid ? 'is-invalid' : undefined}
                            type="number"
                            min="0"
                            step="1"
                            aria-label={`${item.featureName || item.featureKey}单次扣点`}
                            disabled={!canEditPricing}
                            value={draft.unitPricePoints}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [item.id]: {
                                  ...current[item.id],
                                  unitPricePoints: event.target.value,
                                },
                              }))
                            }
                          />
                        </td>
                        <td data-label="高级能力附加">
                          <input
                            className={invalid ? 'is-invalid' : undefined}
                            type="number"
                            min="0"
                            step="1"
                            aria-label={`${item.featureName || item.featureKey}高级能力附加扣点`}
                            disabled={!canEditPricing}
                            value={draft.advancedAddonPoints}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [item.id]: {
                                  ...current[item.id],
                                  advancedAddonPoints: event.target.value,
                                },
                              }))
                            }
                          />
                        </td>
                        <td data-label="运营口径">
                          <textarea
                            rows={2}
                            maxLength={300}
                            aria-label={`${item.featureName || item.featureKey}运营口径`}
                            disabled={!canEditPricing}
                            value={draft.pricingNote}
                            placeholder="说明扣点依据与适用条件"
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [item.id]: {
                                  ...current[item.id],
                                  pricingNote: event.target.value,
                                },
                              }))
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <Calculator size={24} />
              <strong>
                {featureSearch ? '没有匹配的功能' : '当前套餐尚未关联功能'}
              </strong>
              <span>
                {featureSearch
                  ? '清除搜索条件后可查看完整扣点矩阵。'
                  : '请先在计费套餐的功能配置中关联功能项。'}
              </span>
            </div>
          )}
        </section>

        <PreSaveChecklist
          title="定价保存前检查"
          subtitle={`${changedFeatures.length} 项未保存变更`}
          items={checks}
          footer={
            canEditPricing ? (
              <button
                type="button"
                className="primary-button"
                disabled={!canSave}
                onClick={() => savePricing.mutate(changedFeatures)}
              >
                <Save size={15} />
                {savePricing.isPending
                  ? '保存中…'
                  : changedFeatures.length
                    ? `保存 ${changedFeatures.length} 项`
                    : '暂无变更'}
              </button>
            ) : (
              <span className="permission-note">
                当前角色缺少 finance.pricing.update 权限，扣点矩阵为只读。
              </span>
            )
          }
        />
      </div>

      <section className="panel recharge-packages-section">
        <div className="panel-heading">
          <div>
            <h2>钱包点数充值包</h2>
            <p>设置支付金额、基础点数与赠送比例，购买后按最终到账点数入账。</p>
          </div>
          {packagesQuery.data ? (
            <span className="status-badge badge-neutral">
              {packagesQuery.data.total} 个充值包
            </span>
          ) : null}
        </div>
        {canReadRecharge && packagesQuery.error ? (
          <ErrorBanner error={packagesQuery.error} />
        ) : null}
        {!canReadRecharge ? (
          <p className="permission-note">
            当前角色缺少 finance.recharge.read 权限，无法查看充值包。
          </p>
        ) : packagesQuery.isPending ? (
          <div className="recharge-package-grid" aria-busy="true">
            {Array.from({ length: 3 }, (_, index) => (
              <div className="finance-skeleton recharge-package-skeleton" key={index} />
            ))}
          </div>
        ) : packages.length ? (
          <div className="recharge-package-grid">
            {packages.map((item) => (
              <RechargePackageCard
                key={item.id}
                item={item}
                canEdit={canEditRecharge}
                onEdit={() => {
                  savePackage.reset();
                  setPackageDrawer({ item });
                }}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Coins size={24} />
            <strong>尚未配置充值包</strong>
            <span>创建充值包后，租户可购买点数并进入钱包流水。</span>
          </div>
        )}
      </section>

      {packageDrawer && canEditRecharge ? (
        <RechargePackageDrawer
          key={packageDrawer.item?.id ?? 'new'}
          item={packageDrawer.item}
          busy={savePackage.isPending}
          error={savePackage.error}
          onClose={() => {
            if (!savePackage.isPending) {
              setPackageDrawer(undefined);
              savePackage.reset();
            }
          }}
          onSubmit={(input) =>
            savePackage.mutate({ item: packageDrawer.item, input })
          }
        />
      ) : null}
      {planEditing && selectedPlan && canEditPlan ? (
        <PlanPricingDrawer
          key={selectedPlan.id}
          plan={selectedPlan}
          busy={savePlan.isPending}
          error={savePlan.error}
          onClose={() => {
            if (!savePlan.isPending) {
              setPlanEditing(false);
              savePlan.reset();
            }
          }}
          onSubmit={(input) => savePlan.mutate(input)}
        />
      ) : null}
      </Page>
    </div>
  );
}
