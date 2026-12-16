CREATE TABLE "oauth_authorization_requests" (
  "id" TEXT NOT NULL,
  "state_hash" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "code_verifier_ciphertext" TEXT NOT NULL,
  "nonce" TEXT NOT NULL,
  "redirect_uri" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "oauth_authorization_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "oauth_authorization_requests_state_hash_key"
ON "oauth_authorization_requests"("state_hash");

CREATE INDEX "oauth_authorization_requests_expires_at_idx"
ON "oauth_authorization_requests"("expires_at");

CREATE TABLE "oauth_identities" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_account_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "display_name" TEXT,
  "avatar_url" TEXT,
  "last_login_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "oauth_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "oauth_identities_provider_provider_account_id_key"
ON "oauth_identities"("provider", "provider_account_id");

CREATE INDEX "oauth_identities_user_id_idx"
ON "oauth_identities"("user_id");

CREATE INDEX "oauth_identities_email_idx"
ON "oauth_identities"("email");

CREATE TABLE "oauth_exchange_codes" (
  "id" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "oauth_exchange_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "oauth_exchange_codes_code_hash_key"
ON "oauth_exchange_codes"("code_hash");

CREATE INDEX "oauth_exchange_codes_expires_at_idx"
ON "oauth_exchange_codes"("expires_at");

CREATE INDEX "oauth_exchange_codes_user_id_idx"
ON "oauth_exchange_codes"("user_id");
