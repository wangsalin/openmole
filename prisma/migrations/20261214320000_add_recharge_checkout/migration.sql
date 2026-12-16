CREATE TYPE "OrderKind" AS ENUM ('plan', 'recharge');

CREATE TYPE "RechargeRefundClaimStatus" AS ENUM ('pending', 'settled');

ALTER TABLE "orders"
ADD COLUMN "kind" "OrderKind" NOT NULL DEFAULT 'plan',
ADD COLUMN "recharge_package_id" TEXT,
ADD COLUMN "product_snapshot" JSONB,
ADD COLUMN "payment_expires_at" TIMESTAMP(3),
ADD COLUMN "cancelled_at" TIMESTAMP(3);

CREATE INDEX "orders_app_id_tenant_id_kind_created_at_idx"
ON "orders"("app_id", "tenant_id", "kind", "created_at");

CREATE TABLE "recharge_refund_claims" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "requested_points" INTEGER NOT NULL,
  "recovered_points" INTEGER NOT NULL DEFAULT 0,
  "outstanding_points" INTEGER NOT NULL DEFAULT 0,
  "status" "RechargeRefundClaimStatus" NOT NULL DEFAULT 'pending',
  "settled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "recharge_refund_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recharge_refund_claims_points_nonnegative"
    CHECK (
      "requested_points" > 0
      AND "recovered_points" >= 0
      AND "outstanding_points" >= 0
    ),
  CONSTRAINT "recharge_refund_claims_points_equation"
    CHECK (
      "requested_points" = "recovered_points" + "outstanding_points"
    ),
  CONSTRAINT "recharge_refund_claims_status_settled"
    CHECK (
      ("status" = 'settled' AND "outstanding_points" = 0)
      OR ("status" = 'pending' AND "outstanding_points" > 0)
    )
);

CREATE UNIQUE INDEX "recharge_refund_claims_order_id_key"
ON "recharge_refund_claims"("order_id");

CREATE INDEX "recharge_refund_claims_app_id_tenant_id_status_created_at_idx"
ON "recharge_refund_claims"("app_id", "tenant_id", "status", "created_at");
