CREATE TABLE "ai_scenarios" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "scope_key" TEXT NOT NULL,
    "scenario_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "group_key" TEXT NOT NULL DEFAULT 'general',
    "driver_mode" TEXT NOT NULL DEFAULT 'prompt',
    "target_key" TEXT,
    "target_version" INTEGER,
    "output_type" TEXT NOT NULL DEFAULT 'text',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "guards" JSONB,
    "sub_features" JSONB,
    "created_by" TEXT NOT NULL,
    "updated_by" TEXT,
    "published_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_scenarios_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_scenarios_app_id_scope_key_scenario_key_key"
ON "ai_scenarios"("app_id", "scope_key", "scenario_key");

CREATE INDEX "ai_scenarios_app_id_tenant_id_status_sort_order_idx"
ON "ai_scenarios"("app_id", "tenant_id", "status", "sort_order");

CREATE INDEX "ai_scenarios_app_id_group_key_sort_order_idx"
ON "ai_scenarios"("app_id", "group_key", "sort_order");
