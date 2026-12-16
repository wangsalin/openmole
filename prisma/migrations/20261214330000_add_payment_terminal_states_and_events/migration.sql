ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'expired';

ALTER TABLE "payment_transactions"
ADD COLUMN "provider_event_id" TEXT;

CREATE UNIQUE INDEX "payment_transactions_app_id_provider_provider_event_id_key"
ON "payment_transactions"("app_id", "provider", "provider_event_id");

CREATE INDEX "payment_transactions_app_id_tenant_id_order_id_idx"
ON "payment_transactions"("app_id", "tenant_id", "order_id");
