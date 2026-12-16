export const MAX_WALLET_POINTS = 1_000_000_000;
export const MAX_RECHARGE_GIFT_RATE = 1_000;

export interface RechargePointBreakdown {
  giftPoints: number;
  totalPoints: number;
}

export function calculateRechargePointBreakdown(
  basePoints: number,
  giftRate: number,
): RechargePointBreakdown {
  const giftRateBasisPoints = Math.round(giftRate * 100);
  const giftPoints = Math.floor(
    (basePoints * giftRateBasisPoints) / 10_000,
  );
  return {
    giftPoints,
    totalPoints: basePoints + giftPoints,
  };
}

export function rechargePointBudgetIsValid(
  basePoints: number,
  giftRate: number,
) {
  if (
    !Number.isSafeInteger(basePoints) ||
    basePoints < 1 ||
    basePoints > MAX_WALLET_POINTS ||
    !Number.isFinite(giftRate) ||
    giftRate < 0 ||
    giftRate > MAX_RECHARGE_GIFT_RATE
  ) {
    return false;
  }
  return (
    calculateRechargePointBreakdown(basePoints, giftRate).totalPoints <=
    MAX_WALLET_POINTS
  );
}
