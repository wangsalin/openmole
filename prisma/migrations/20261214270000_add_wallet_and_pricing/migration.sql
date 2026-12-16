CREATE TYPE "WalletTransactionType" AS ENUM (
  'recharge',
  'gift',
  'adjustment',
  'usage',
  'refund'
);

CREATE TYPE "WalletReservationStatus" AS ENUM (
  'reserved',
  'confirmed',
  'released'
);

ALTER TABLE "plan_features"
ADD COLUMN "unit_price_points" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "advanced_addon_points" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "pricing_note" TEXT;

ALTER TABLE "plans"
ADD COLUMN "gift_points" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "storage_quota_mb" INTEGER;

CREATE TABLE "tenant_wallets" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "reserved_balance" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 0,
  "low_balance_threshold" INTEGER NOT NULL DEFAULT 100,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tenant_wallets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_wallets_app_id_tenant_id_key"
ON "tenant_wallets"("app_id", "tenant_id");

CREATE INDEX "tenant_wallets_app_id_balance_idx"
ON "tenant_wallets"("app_id", "balance");

CREATE TABLE "wallet_reservations" (
  "id" TEXT NOT NULL,
  "wallet_id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "points" INTEGER NOT NULL,
  "status" "WalletReservationStatus" NOT NULL DEFAULT 'reserved',
  "idempotency_key" TEXT NOT NULL,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "created_by" TEXT,
  "confirmed_at" TIMESTAMP(3),
  "released_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "wallet_reservations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wallet_reservations_wallet_id_idempotency_key_key"
ON "wallet_reservations"("wallet_id", "idempotency_key");

CREATE INDEX "wallet_reservations_app_id_tenant_id_status_created_at_idx"
ON "wallet_reservations"("app_id", "tenant_id", "status", "created_at");

CREATE INDEX "wallet_reservations_reference_type_reference_id_idx"
ON "wallet_reservations"("reference_type", "reference_id");

CREATE TABLE "wallet_transactions" (
  "id" TEXT NOT NULL,
  "wallet_id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "type" "WalletTransactionType" NOT NULL,
  "points" INTEGER NOT NULL,
  "balance_before" INTEGER NOT NULL,
  "balance_after" INTEGER NOT NULL,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "note" TEXT,
  "idempotency_key" TEXT,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wallet_transactions_wallet_id_idempotency_key_key"
ON "wallet_transactions"("wallet_id", "idempotency_key");

CREATE INDEX "wallet_transactions_app_id_tenant_id_created_at_idx"
ON "wallet_transactions"("app_id", "tenant_id", "created_at");

CREATE INDEX "wallet_transactions_reference_type_reference_id_idx"
ON "wallet_transactions"("reference_type", "reference_id");

CREATE TABLE "recharge_packages" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'CNY',
  "base_points" INTEGER NOT NULL,
  "gift_rate" DECIMAL(7,2) NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "status" "CommonStatus" NOT NULL DEFAULT 'active',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "recharge_packages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recharge_packages_app_id_name_key"
ON "recharge_packages"("app_id", "name");

CREATE INDEX "recharge_packages_app_id_status_sort_order_idx"
ON "recharge_packages"("app_id", "status", "sort_order");
