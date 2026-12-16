CREATE TABLE "workflows" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "workflow_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "draft_version" INTEGER NOT NULL DEFAULT 1,
    "published_version" INTEGER,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_versions" (
    "id" TEXT NOT NULL,
    "workflow_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "graph" JSONB NOT NULL,
    "validation" JSONB,
    "change_summary" TEXT,
    "created_by" TEXT,
    "published_by" TEXT,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_test_runs" (
    "id" TEXT NOT NULL,
    "workflow_id" TEXT NOT NULL,
    "workflow_version_id" TEXT,
    "input" JSONB,
    "output" JSONB,
    "status" TEXT NOT NULL,
    "latency_ms" INTEGER,
    "error_message" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_test_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workflows_app_id_tenant_id_workflow_key_key"
ON "workflows"("app_id", "tenant_id", "workflow_key");

CREATE INDEX "workflows_app_id_tenant_id_status_updated_at_idx"
ON "workflows"("app_id", "tenant_id", "status", "updated_at");

CREATE UNIQUE INDEX "workflow_versions_workflow_id_version_key"
ON "workflow_versions"("workflow_id", "version");

CREATE INDEX "workflow_versions_workflow_id_status_created_at_idx"
ON "workflow_versions"("workflow_id", "status", "created_at");

CREATE INDEX "workflow_test_runs_workflow_id_created_at_idx"
ON "workflow_test_runs"("workflow_id", "created_at");

ALTER TABLE "workflow_versions"
ADD CONSTRAINT "workflow_versions_workflow_id_fkey"
FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "workflow_test_runs"
ADD CONSTRAINT "workflow_test_runs_workflow_id_fkey"
FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
