ALTER TABLE "tenant_wallets"
ADD CONSTRAINT "tenant_wallets_points_within_limit"
CHECK (
  "balance" >= 0
  AND "balance" <= 1000000000
  AND "reserved_balance" >= 0
  AND "reserved_balance" <= "balance"
  AND "low_balance_threshold" >= 0
  AND "low_balance_threshold" <= 1000000000
);

ALTER TABLE "wallet_reservations"
ADD CONSTRAINT "wallet_reservations_points_within_limit"
CHECK (
  "points" > 0
  AND "points" <= 1000000000
);

ALTER TABLE "wallet_transactions"
ADD CONSTRAINT "wallet_transactions_points_within_limit"
CHECK (
  "points" BETWEEN -1000000000 AND 1000000000
  AND "balance_before" BETWEEN 0 AND 1000000000
  AND "balance_after" BETWEEN 0 AND 1000000000
  AND "balance_after" = "balance_before" + "points"
);

ALTER TABLE "recharge_packages"
ADD CONSTRAINT "recharge_packages_points_within_limit"
CHECK (
  "amount" > 0
  AND "base_points" > 0
  AND "base_points" <= 1000000000
  AND "gift_rate" >= 0
  AND "gift_rate" <= 1000
  AND (
    "base_points"
    + floor(("base_points"::numeric * "gift_rate") / 100)
  ) <= 1000000000
);
