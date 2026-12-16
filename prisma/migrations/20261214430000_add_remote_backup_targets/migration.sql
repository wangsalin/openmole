ALTER TABLE "backup_policies"
ADD COLUMN "target_mode" TEXT NOT NULL DEFAULT 'local';

ALTER TABLE "backup_runs"
ADD COLUMN "remote_storage_snapshot" JSONB,
ADD COLUMN "remote_object_key" TEXT,
ADD COLUMN "remote_upload_status" TEXT NOT NULL DEFAULT 'pending',
ADD COLUMN "remote_uploaded_at" TIMESTAMP(3),
ADD COLUMN "remote_upload_error" TEXT,
ADD COLUMN "remote_deleted_at" TIMESTAMP(3);

CREATE INDEX "backup_runs_remote_upload_status_created_at_idx"
ON "backup_runs"("remote_upload_status", "created_at");
