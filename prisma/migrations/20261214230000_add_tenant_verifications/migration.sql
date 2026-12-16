CREATE TYPE "TenantVerificationStatus" AS ENUM (
    'pending',
    'approved',
    'rejected',
    'withdrawn'
);

CREATE TABLE "tenant_verifications" (
    "id" TEXT NOT NULL,
    "app_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "verification_type" TEXT NOT NULL DEFAULT 'company',
    "legal_name" TEXT NOT NULL,
    "registration_no" TEXT,
    "contact_name" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "status" "TenantVerificationStatus" NOT NULL DEFAULT 'pending',
    "materials" JSONB,
    "submitted_by" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_verifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tenant_verifications_app_id_tenant_id_status_idx"
ON "tenant_verifications"("app_id", "tenant_id", "status");

CREATE INDEX "tenant_verifications_status_submitted_at_idx"
ON "tenant_verifications"("status", "submitted_at");

CREATE INDEX "tenant_verifications_registration_no_idx"
ON "tenant_verifications"("registration_no");
