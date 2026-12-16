CREATE TYPE "UsageOperationStatus" AS ENUM (
  'pending',
  'succeeded',
  'failed',
  'expired'
);

ALTER TABLE "wallet_reservations"
ADD COLUMN "expires_at" TIMESTAMP(3);

CREATE INDEX "wallet_reservations_status_expires_at_idx"
ON "wallet_reservations"("status", "expires_at");

CREATE TABLE "usage_operations" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "feature_key" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "status" "UsageOperationStatus" NOT NULL DEFAULT 'pending',
  "quota_bucket_id" TEXT,
  "wallet_reservation_id" TEXT,
  "usage_ledger_id" TEXT,
  "ai_call_log_id" TEXT,
  "http_status" INTEGER,
  "response" JSONB,
  "error_code" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "usage_operations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "usage_operations_app_id_tenant_id_idempotency_key_key"
ON "usage_operations"("app_id", "tenant_id", "idempotency_key");

CREATE INDEX "usage_operations_app_id_tenant_id_created_at_idx"
ON "usage_operations"("app_id", "tenant_id", "created_at");

CREATE INDEX "usage_operations_status_expires_at_idx"
ON "usage_operations"("status", "expires_at");
