CREATE TABLE "knowledge_index_versions" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "knowledge_base_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'pending',
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "task_id" TEXT,
    "created_by" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_index_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "knowledge_index_versions_knowledge_base_id_version_key"
ON "knowledge_index_versions"("knowledge_base_id", "version");

CREATE INDEX "knowledge_index_versions_app_id_tenant_id_created_at_idx"
ON "knowledge_index_versions"("app_id", "tenant_id", "created_at");

CREATE INDEX "knowledge_index_versions_knowledge_base_id_created_at_idx"
ON "knowledge_index_versions"("knowledge_base_id", "created_at");

CREATE INDEX "knowledge_index_versions_status_created_at_idx"
ON "knowledge_index_versions"("status", "created_at");
