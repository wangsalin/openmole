CREATE TYPE "MfaChallengePurpose" AS ENUM ('login', 'enrollment');

ALTER TABLE "users"
ADD COLUMN "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "mfa_secret_ciphertext" TEXT,
ADD COLUMN "mfa_enrolled_at" TIMESTAMP(3),
ADD COLUMN "mfa_failed_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "mfa_locked_until" TIMESTAMP(3),
ADD COLUMN "mfa_last_used_step" INTEGER;

ALTER TABLE "users"
ADD CONSTRAINT "users_mfa_failed_attempts_nonnegative"
  CHECK ("mfa_failed_attempts" >= 0),
ADD CONSTRAINT "users_mfa_last_used_step_nonnegative"
  CHECK ("mfa_last_used_step" IS NULL OR "mfa_last_used_step" >= 0);

CREATE TABLE "mfa_challenges" (
  "id" TEXT NOT NULL,
  "challenge_hash" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "purpose" "MfaChallengePurpose" NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "ip" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "mfa_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mfa_challenges_attempts_range"
    CHECK ("attempts" >= 0 AND "attempts" <= "max_attempts"),
  CONSTRAINT "mfa_challenges_max_attempts_positive"
    CHECK ("max_attempts" > 0)
);

CREATE UNIQUE INDEX "mfa_challenges_challenge_hash_key"
ON "mfa_challenges"("challenge_hash");

CREATE INDEX "mfa_challenges_user_id_purpose_consumed_at_idx"
ON "mfa_challenges"("user_id", "purpose", "consumed_at");

CREATE INDEX "mfa_challenges_expires_at_idx"
ON "mfa_challenges"("expires_at");

CREATE TABLE "user_mfa_recovery_codes" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "used_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "user_mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "user_mfa_recovery_codes_user_id_used_at_idx"
ON "user_mfa_recovery_codes"("user_id", "used_at");
