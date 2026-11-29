import { z } from 'zod';

export const shopItemIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const redeemCouponSchema = z.object({
  code: z.string().trim().min(1).max(64),
});
