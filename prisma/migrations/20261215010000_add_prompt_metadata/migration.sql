ALTER TABLE "prompts"
ADD COLUMN "category" TEXT NOT NULL DEFAULT 'general',
ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "applicable_scenario_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "context_policy" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX "prompts_app_id_tenant_id_category_idx"
ON "prompts"("app_id", "tenant_id", "category");

CREATE INDEX "prompts_tags_idx"
ON "prompts" USING GIN ("tags");

CREATE INDEX "prompts_applicable_scenario_keys_idx"
ON "prompts" USING GIN ("applicable_scenario_keys");
