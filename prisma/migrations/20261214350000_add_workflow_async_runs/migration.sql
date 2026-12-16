ALTER TABLE "workflow_test_runs"
  ADD COLUMN "app_id" TEXT,
  ADD COLUMN "tenant_id" TEXT,
  ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'dry-run',
  ADD COLUMN "request" JSONB,
  ADD COLUMN "progress" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "idempotency_key" TEXT,
  ADD COLUMN "request_hash" TEXT,
  ADD COLUMN "job_id" TEXT,
  ADD COLUMN "operation_id" TEXT,
  ADD COLUMN "error_code" TEXT,
  ADD COLUMN "cancel_requested_at" TIMESTAMP(3),
  ADD COLUMN "queued_at" TIMESTAMP(3),
  ADD COLUMN "started_at" TIMESTAMP(3),
  ADD COLUMN "completed_at" TIMESTAMP(3),
  ADD COLUMN "deadline_at" TIMESTAMP(3),
  ADD COLUMN "heartbeat_at" TIMESTAMP(3),
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "workflow_test_runs" AS run
SET
  "app_id" = workflow."app_id",
  "tenant_id" = workflow."tenant_id",
  "mode" = CASE
    WHEN jsonb_typeof(run."output") = 'object'
      AND run."output"->>'mode' IN ('live', 'dry-run')
      THEN run."output"->>'mode'
    ELSE 'dry-run'
  END,
  "progress" = CASE
    WHEN run."status" = 'succeeded' THEN 100
    ELSE 0
  END,
  "error_code" = run."error_message",
  "queued_at" = run."created_at",
  "started_at" = CASE
    WHEN run."status" IN ('running', 'succeeded', 'failed')
      THEN run."created_at"
    ELSE NULL
  END,
  "completed_at" = CASE
    WHEN run."status" IN ('succeeded', 'failed', 'blocked', 'rejected')
      THEN run."created_at"
    ELSE NULL
  END,
  "updated_at" = run."created_at"
FROM "workflows" AS workflow
WHERE workflow."id" = run."workflow_id";

ALTER TABLE "workflow_test_runs"
  ALTER COLUMN "app_id" SET NOT NULL;

CREATE UNIQUE INDEX "workflow_test_runs_idempotency_key"
  ON "workflow_test_runs"("app_id", "tenant_id", "idempotency_key");

CREATE INDEX "workflow_test_runs_scope_status_idx"
  ON "workflow_test_runs"("app_id", "tenant_id", "status", "created_at");

CREATE INDEX "workflow_test_runs_deadline_idx"
  ON "workflow_test_runs"("status", "deadline_at");

CREATE INDEX "workflow_test_runs_heartbeat_idx"
  ON "workflow_test_runs"("status", "heartbeat_at");
