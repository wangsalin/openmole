ALTER TABLE "backup_runs"
ADD COLUMN "target" TEXT NOT NULL DEFAULT 'local-volume';

CREATE TABLE "backup_drills" (
    "id" TEXT NOT NULL,
    "backup_run_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "report_sha256" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3) NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "stages" JSONB NOT NULL,
    "notes" TEXT,
    "performed_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_drills_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "backup_drills_backup_run_id_report_sha256_key"
ON "backup_drills"("backup_run_id", "report_sha256");

CREATE INDEX "backup_drills_backup_run_id_created_at_idx"
ON "backup_drills"("backup_run_id", "created_at");

CREATE INDEX "backup_drills_status_created_at_idx"
ON "backup_drills"("status", "created_at");
