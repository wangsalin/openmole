CREATE TABLE "backup_policies" (
    "id" TEXT NOT NULL,
    "singleton_key" TEXT NOT NULL DEFAULT 'global',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "interval_hours" INTEGER NOT NULL DEFAULT 24,
    "retention_count" INTEGER NOT NULL DEFAULT 7,
    "include_database" BOOLEAN NOT NULL DEFAULT true,
    "include_objects" BOOLEAN NOT NULL DEFAULT true,
    "object_prefix" TEXT,
    "last_scheduled_at" TIMESTAMP(3),
    "next_run_at" TIMESTAMP(3),
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "backup_policies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "backup_policies_singleton_key_key"
ON "backup_policies"("singleton_key");

CREATE TABLE "backup_runs" (
    "id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "include_database" BOOLEAN NOT NULL,
    "include_objects" BOOLEAN NOT NULL,
    "object_prefix" TEXT,
    "requested_by" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "archive_file_name" TEXT,
    "archive_path" TEXT,
    "size_bytes" BIGINT,
    "sha256" TEXT,
    "object_count" INTEGER,
    "error_message" TEXT,
    "verification_status" TEXT NOT NULL DEFAULT 'pending',
    "verification_message" TEXT,
    "verification_details" JSONB,
    "verified_at" TIMESTAMP(3),
    "retention_expires_at" TIMESTAMP(3),
    "archive_deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backup_runs_status_created_at_idx"
ON "backup_runs"("status", "created_at");

CREATE INDEX "backup_runs_trigger_created_at_idx"
ON "backup_runs"("trigger", "created_at");
