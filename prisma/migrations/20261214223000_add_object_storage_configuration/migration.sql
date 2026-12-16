CREATE TABLE "object_storage_configurations" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 's3',
    "display_name" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'us-east-1',
    "bucket" TEXT NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "use_ssl" BOOLEAN NOT NULL DEFAULT false,
    "path_style" BOOLEAN NOT NULL DEFAULT true,
    "access_key_ref" TEXT NOT NULL,
    "secret_key_ref" TEXT NOT NULL,
    "allow_private_network" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_checked_at" TIMESTAMP(3),
    "last_check_status" TEXT,
    "last_check_message" TEXT,
    "last_check_latency_ms" INTEGER,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "object_storage_configurations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "object_storage_configurations_purpose_key"
ON "object_storage_configurations"("purpose");

CREATE INDEX "object_storage_configurations_enabled_idx"
ON "object_storage_configurations"("enabled");
