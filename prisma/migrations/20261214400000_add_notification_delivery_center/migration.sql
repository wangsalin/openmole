CREATE TYPE "NotificationOutboxStatus" AS ENUM (
  'pending',
  'processing',
  'succeeded',
  'failed',
  'cancelled'
);

CREATE TYPE "NotificationAttemptStatus" AS ENUM (
  'processing',
  'succeeded',
  'failed'
);

CREATE TABLE "notification_templates" (
  "id" TEXT NOT NULL,
  "scope_key" TEXT NOT NULL,
  "app_id" TEXT,
  "tenant_id" TEXT,
  "template_key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "channel" TEXT NOT NULL DEFAULT 'email',
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "variables" JSONB,
  "status" "CommonStatus" NOT NULL DEFAULT 'active',
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_templates_channel_email"
    CHECK ("channel" = 'email'),
  CONSTRAINT "notification_templates_key_nonempty"
    CHECK (length("template_key") > 0),
  CONSTRAINT "notification_templates_subject_nonempty"
    CHECK (length("subject") > 0),
  CONSTRAINT "notification_templates_body_nonempty"
    CHECK (length("body") > 0)
);

CREATE UNIQUE INDEX "notification_templates_scope_key_template_key_channel_key"
ON "notification_templates"("scope_key", "template_key", "channel");

CREATE INDEX "notification_templates_app_id_tenant_id_status_idx"
ON "notification_templates"("app_id", "tenant_id", "status");

CREATE INDEX "notification_templates_status_updated_at_idx"
ON "notification_templates"("status", "updated_at");

CREATE TABLE "notification_outbox" (
  "id" TEXT NOT NULL,
  "dedupe_key" TEXT NOT NULL,
  "announcement_id" TEXT,
  "template_id" TEXT,
  "app_id" TEXT,
  "tenant_id" TEXT,
  "user_id" TEXT,
  "channel" TEXT NOT NULL DEFAULT 'email',
  "recipient" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" "NotificationOutboxStatus" NOT NULL DEFAULT 'pending',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_at" TIMESTAMP(3),
  "sent_at" TIMESTAMP(3),
  "provider_message_id" TEXT,
  "last_error" TEXT,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_outbox_channel_email"
    CHECK ("channel" = 'email'),
  CONSTRAINT "notification_outbox_recipient_nonempty"
    CHECK (length("recipient") > 0),
  CONSTRAINT "notification_outbox_attempts_nonnegative"
    CHECK ("attempt_count" >= 0 AND "max_attempts" > 0)
);

CREATE UNIQUE INDEX "notification_outbox_dedupe_key_key"
ON "notification_outbox"("dedupe_key");

CREATE INDEX "notification_outbox_status_available_at_idx"
ON "notification_outbox"("status", "available_at");

CREATE INDEX "notification_outbox_announcement_id_status_idx"
ON "notification_outbox"("announcement_id", "status");

CREATE INDEX "notification_outbox_app_id_tenant_id_created_at_idx"
ON "notification_outbox"("app_id", "tenant_id", "created_at");

CREATE INDEX "notification_outbox_recipient_created_at_idx"
ON "notification_outbox"("recipient", "created_at");

CREATE TABLE "notification_delivery_attempts" (
  "id" TEXT NOT NULL,
  "outbox_id" TEXT NOT NULL,
  "attempt_number" INTEGER NOT NULL,
  "status" "NotificationAttemptStatus" NOT NULL DEFAULT 'processing',
  "provider_message_id" TEXT,
  "error_message" TEXT,
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMP(3),

  CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_delivery_attempts_number_positive"
    CHECK ("attempt_number" > 0)
);

CREATE UNIQUE INDEX "notification_delivery_attempts_outbox_id_attempt_number_key"
ON "notification_delivery_attempts"("outbox_id", "attempt_number");

CREATE INDEX "notification_delivery_attempts_status_started_at_idx"
ON "notification_delivery_attempts"("status", "started_at");

ALTER TABLE "notification_delivery_attempts"
ADD CONSTRAINT "notification_delivery_attempts_outbox_id_fkey"
FOREIGN KEY ("outbox_id") REFERENCES "notification_outbox"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "announcements"
ADD COLUMN "email_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "notification_template_id" TEXT;

CREATE INDEX "announcements_notification_template_id_idx"
ON "announcements"("notification_template_id");
