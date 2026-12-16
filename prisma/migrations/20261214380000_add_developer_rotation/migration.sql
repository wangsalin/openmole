ALTER TABLE "api_keys"
ADD COLUMN "rotated_from_id" TEXT;

ALTER TABLE "webhooks"
ADD COLUMN "previous_secret_ref" TEXT,
ADD COLUMN "previous_secret_expires_at" TIMESTAMP(3);

CREATE INDEX "api_keys_rotated_from_id_idx"
ON "api_keys"("rotated_from_id");
