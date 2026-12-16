CREATE TABLE "ai_cost_rules" (
    "id" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "modality" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "input_token_price_per_million" DECIMAL(18,8),
    "output_token_price_per_million" DECIMAL(18,8),
    "unit_price" DECIMAL(18,8),
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "review_notes" TEXT,
    "created_by" TEXT,
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_cost_rules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_cost_rules_version_key"
ON "ai_cost_rules"("provider_key", "model_key", "modality", "currency", "version");

CREATE INDEX "ai_cost_rules_effective_idx"
ON "ai_cost_rules"("provider_key", "model_key", "modality", "status", "effective_from");
