ALTER TABLE "user_sessions"
ADD COLUMN "refresh_token_hash" TEXT,
ADD COLUMN "previous_refresh_token_hash" TEXT,
ADD COLUMN "refresh_expires_at" TIMESTAMP(3),
ADD COLUMN "refresh_rotated_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "user_sessions_refresh_token_hash_key"
ON "user_sessions"("refresh_token_hash");

CREATE INDEX "user_sessions_previous_refresh_token_hash_idx"
ON "user_sessions"("previous_refresh_token_hash");
