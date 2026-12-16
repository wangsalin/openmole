CREATE TYPE "AiCallOperationType" AS ENUM (
  'retry',
  'refund',
  'write_off',
  'review',
  'note'
);

CREATE TYPE "AiCallOperationStatus" AS ENUM (
  'pending',
  'succeeded',
  'failed'
);

ALTER TABLE "ai_call_logs"
  ADD COLUMN "source_type" TEXT,
  ADD COLUMN "source_id" TEXT;

CREATE INDEX "ai_call_logs_source_type_source_id_idx"
  ON "ai_call_logs"("source_type", "source_id");

CREATE TABLE "ai_call_operations" (
  "id" TEXT NOT NULL,
  "ai_call_log_id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT,
  "type" "AiCallOperationType" NOT NULL,
  "status" "AiCallOperationStatus" NOT NULL DEFAULT 'pending',
  "idempotency_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "review_status" TEXT,
  "points" INTEGER,
  "note" TEXT,
  "workflow_run_id" TEXT,
  "wallet_transaction_id" TEXT,
  "usage_ledger_id" TEXT,
  "created_by" TEXT,
  "error_message" TEXT,
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_call_operations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_call_operations_ai_call_log_id_idempotency_key_key"
  ON "ai_call_operations"("ai_call_log_id", "idempotency_key");

CREATE INDEX "ai_call_operations_app_id_tenant_id_created_at_idx"
  ON "ai_call_operations"("app_id", "tenant_id", "created_at");

CREATE INDEX "ai_call_operations_ai_call_log_id_created_at_idx"
  ON "ai_call_operations"("ai_call_log_id", "created_at");

CREATE TABLE "ai_worker_heartbeats" (
  "id" TEXT NOT NULL,
  "queue_name" TEXT NOT NULL,
  "worker_id" TEXT NOT NULL,
  "hostname" TEXT,
  "pid" INTEGER,
  "version" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL,
  "heartbeat_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_worker_heartbeats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_worker_heartbeats_queue_name_worker_id_key"
  ON "ai_worker_heartbeats"("queue_name", "worker_id");

CREATE INDEX "ai_worker_heartbeats_queue_name_heartbeat_at_idx"
  ON "ai_worker_heartbeats"("queue_name", "heartbeat_at");
