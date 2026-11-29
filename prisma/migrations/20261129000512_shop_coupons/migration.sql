-- CreateTable
CREATE TABLE "shop_coupons" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "max_uses" INTEGER NOT NULL,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_coupon_redemptions" (
    "id" TEXT NOT NULL,
    "coupon_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "redeemed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_coupon_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_coupons_code_key" ON "shop_coupons"("code");

-- CreateIndex
CREATE INDEX "shop_coupons_item_id_idx" ON "shop_coupons"("item_id");

-- CreateIndex
CREATE INDEX "shop_coupon_redemptions_user_id_idx" ON "shop_coupon_redemptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_coupon_redemptions_coupon_id_user_id_key" ON "shop_coupon_redemptions"("coupon_id", "user_id");

-- AddForeignKey
ALTER TABLE "shop_coupons" ADD CONSTRAINT "shop_coupons_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "shop_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_coupon_redemptions" ADD CONSTRAINT "shop_coupon_redemptions_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "shop_coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_coupon_redemptions" ADD CONSTRAINT "shop_coupon_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma cannot express these. The last one is what makes the cap hold even
-- if a future write forgets the conditional update the redeem route uses.
ALTER TABLE "shop_coupons"
  ADD CONSTRAINT "shop_coupons_uses_check"
  CHECK ("max_uses" > 0 AND "used_count" >= 0 AND "used_count" <= "max_uses");
