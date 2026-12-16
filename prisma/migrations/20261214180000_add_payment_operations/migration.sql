CREATE TABLE "payment_channels" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mode" TEXT NOT NULL DEFAULT 'sandbox',
    "config" JSONB,
    "secret_ref" TEXT,
    "webhook_path" TEXT NOT NULL,
    "last_checked_at" TIMESTAMP(3),
    "last_check_status" TEXT,
    "last_check_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_channels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_channels_app_id_provider_key"
ON "payment_channels"("app_id", "provider");

CREATE INDEX "payment_channels_app_id_enabled_idx"
ON "payment_channels"("app_id", "enabled");

CREATE TABLE "subscription_renewals" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "previous_end_at" TIMESTAMP(3) NOT NULL,
    "new_end_at" TIMESTAMP(3) NOT NULL,
    "quotas_created" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_renewals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscription_renewals_subscription_id_idempotency_key_key"
ON "subscription_renewals"("subscription_id", "idempotency_key");

CREATE INDEX "subscription_renewals_app_id_tenant_id_created_at_idx"
ON "subscription_renewals"("app_id", "tenant_id", "created_at");
