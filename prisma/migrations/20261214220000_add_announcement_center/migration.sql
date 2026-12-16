CREATE TABLE "announcements" (
    "id" TEXT NOT NULL,
    "app_id" TEXT,
    "tenant_id" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'info',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "starts_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_by" TEXT NOT NULL,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcement_receipts" (
    "id" TEXT NOT NULL,
    "announcement_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_receipts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "announcements_status_published_at_expires_at_idx"
ON "announcements"("status", "published_at", "expires_at");

CREATE INDEX "announcements_app_id_tenant_id_status_idx"
ON "announcements"("app_id", "tenant_id", "status");

CREATE INDEX "announcements_created_at_idx"
ON "announcements"("created_at");

CREATE UNIQUE INDEX "announcement_receipts_announcement_id_user_id_key"
ON "announcement_receipts"("announcement_id", "user_id");

CREATE INDEX "announcement_receipts_user_id_read_at_idx"
ON "announcement_receipts"("user_id", "read_at");

ALTER TABLE "announcement_receipts"
ADD CONSTRAINT "announcement_receipts_announcement_id_fkey"
FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
