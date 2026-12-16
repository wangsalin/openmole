import {
  PricingFeature,
  PricingFeatureBatchUpdateItem,
  TenantWallet,
} from '../../types/wallet-pricing';

export interface FeatureDraft {
  unitPricePoints: string;
  advancedAddonPoints: string;
  pricingNote: string;
}

function asNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function walletAvailableBalance(
  wallet?: Pick<TenantWallet, 'balance' | 'reservedBalance' | 'availableBalance'>,
) {
  if (!wallet) return 0;
  if (Number.isFinite(wallet.availableBalance)) {
    return wallet.availableBalance;
  }
  return Math.max(
    0,
    asNumber(wallet.balance) - asNumber(wallet.reservedBalance),
  );
}

export function projectedAvailableBalance(
  wallet: Pick<TenantWallet, 'balance' | 'reservedBalance' | 'availableBalance'>,
  direction: 'credit' | 'debit',
  points: number,
) {
  const available = walletAvailableBalance(wallet);
  const amount = Number.isFinite(points) ? Math.max(0, points) : 0;
  return direction === 'credit' ? available + amount : available - amount;
}

export function createFeatureDrafts(items: PricingFeature[]) {
  return Object.fromEntries(
    items.map((item) => [
      item.id,
      {
        unitPricePoints: String(item.unitPricePoints ?? 0),
        advancedAddonPoints: String(item.advancedAddonPoints ?? 0),
        pricingNote: item.pricingNote ?? '',
      },
    ]),
  ) as Record<string, FeatureDraft>;
}

export function featureChanged(item: PricingFeature, draft?: FeatureDraft) {
  if (!draft) return false;
  return (
    Number(draft.unitPricePoints) !== asNumber(item.unitPricePoints) ||
    Number(draft.advancedAddonPoints) !== asNumber(item.advancedAddonPoints) ||
    draft.pricingNote.trim() !== (item.pricingNote ?? '').trim()
  );
}

export function buildPricingBatchPayload(
  items: PricingFeature[],
  drafts: Record<string, FeatureDraft>,
): PricingFeatureBatchUpdateItem[] {
  return items
    .filter((item) => featureChanged(item, drafts[item.id]))
    .map((item) => {
      const draft = drafts[item.id];
      return {
        id: item.id,
        unitPricePoints: Number(draft.unitPricePoints),
        advancedAddonPoints: Number(draft.advancedAddonPoints),
        pricingNote: draft.pricingNote.trim(),
      };
    });
}
