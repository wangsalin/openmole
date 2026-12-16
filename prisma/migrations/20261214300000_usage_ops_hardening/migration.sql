DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "tenant_wallets"
    WHERE "balance" < 0
      OR "reserved_balance" < 0
      OR "reserved_balance" > "balance"
      OR "version" < 0
      OR "low_balance_threshold" < 0
  ) THEN
    RAISE EXCEPTION USING MESSAGE =
      'tenant_wallets contains inconsistent balances; reconcile them before applying usage_ops_hardening';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "wallet_reservations"
    WHERE "points" <= 0
      OR char_length("idempotency_key") < 8
  ) THEN
    RAISE EXCEPTION USING MESSAGE =
      'wallet_reservations contains invalid points or idempotency keys';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "wallet_transactions"
    WHERE "points" = 0
      OR "balance_before" < 0
      OR "balance_after" < 0
      OR "balance_after" <> "balance_before" + "points"
  ) THEN
    RAISE EXCEPTION USING MESSAGE =
      'wallet_transactions contains an inconsistent accounting row';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "usage_operations"
    WHERE "quantity" <= 0
      OR ("http_status" IS NOT NULL AND ("http_status" < 100 OR "http_status" > 599))
  ) THEN
    RAISE EXCEPTION USING MESSAGE =
      'usage_operations contains invalid quantity or HTTP status values';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "usage_ledger"
    WHERE "quantity" <= 0
      OR ("cost_amount" IS NOT NULL AND "cost_amount" < 0)
      OR ("charge_amount" IS NOT NULL AND "charge_amount" < 0)
  ) THEN
    RAISE EXCEPTION USING MESSAGE =
      'usage_ledger contains invalid quantity or negative amounts';
  END IF;
END $$;

ALTER TABLE "tenant_wallets"
ADD CONSTRAINT "tenant_wallets_balance_nonnegative"
  CHECK ("balance" >= 0),
ADD CONSTRAINT "tenant_wallets_reserved_balance_nonnegative"
  CHECK ("reserved_balance" >= 0),
ADD CONSTRAINT "tenant_wallets_reserved_within_balance"
  CHECK ("reserved_balance" <= "balance"),
ADD CONSTRAINT "tenant_wallets_version_nonnegative"
  CHECK ("version" >= 0),
ADD CONSTRAINT "tenant_wallets_threshold_nonnegative"
  CHECK ("low_balance_threshold" >= 0);

ALTER TABLE "wallet_reservations"
ADD CONSTRAINT "wallet_reservations_points_positive"
  CHECK ("points" > 0),
ADD CONSTRAINT "wallet_reservations_idempotency_min_length"
  CHECK (char_length("idempotency_key") >= 8);

ALTER TABLE "wallet_transactions"
ADD CONSTRAINT "wallet_transactions_points_nonzero"
  CHECK ("points" <> 0),
ADD CONSTRAINT "wallet_transactions_balances_nonnegative"
  CHECK ("balance_before" >= 0 AND "balance_after" >= 0),
ADD CONSTRAINT "wallet_transactions_balance_equation"
  CHECK ("balance_after" = "balance_before" + "points");

ALTER TABLE "usage_operations"
ADD CONSTRAINT "usage_operations_quantity_positive"
  CHECK ("quantity" > 0),
ADD CONSTRAINT "usage_operations_http_status_range"
  CHECK (
    "http_status" IS NULL
    OR ("http_status" >= 100 AND "http_status" <= 599)
  );

ALTER TABLE "usage_ledger"
ADD CONSTRAINT "usage_ledger_quantity_positive"
  CHECK ("quantity" > 0),
ADD CONSTRAINT "usage_ledger_amounts_nonnegative"
  CHECK (
    ("cost_amount" IS NULL OR "cost_amount" >= 0)
    AND ("charge_amount" IS NULL OR "charge_amount" >= 0)
  );

CREATE OR REPLACE FUNCTION "prevent_financial_ledger_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'Table % is append-only and cannot be modified or deleted',
    TG_TABLE_NAME
    USING ERRCODE = '55000';
  RETURN NULL;
END;
$$;

CREATE TRIGGER "wallet_transactions_append_only_row"
BEFORE UPDATE OR DELETE ON "wallet_transactions"
FOR EACH ROW
EXECUTE FUNCTION "prevent_financial_ledger_mutation"();

CREATE TRIGGER "wallet_transactions_append_only_truncate"
BEFORE TRUNCATE ON "wallet_transactions"
FOR EACH STATEMENT
EXECUTE FUNCTION "prevent_financial_ledger_mutation"();

CREATE TRIGGER "usage_ledger_append_only_row"
BEFORE UPDATE OR DELETE ON "usage_ledger"
FOR EACH ROW
EXECUTE FUNCTION "prevent_financial_ledger_mutation"();

CREATE TRIGGER "usage_ledger_append_only_truncate"
BEFORE TRUNCATE ON "usage_ledger"
FOR EACH STATEMENT
EXECUTE FUNCTION "prevent_financial_ledger_mutation"();
