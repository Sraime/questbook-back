import { z } from 'zod';

export const shopItemIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const shopCategories = ['featured', 'token', 'map', 'scenario', 'bundle'] as const;
export type ShopCategory = (typeof shopCategories)[number];

export const browseShopSchema = z.object({
  category: z.enum(shopCategories).default('featured'),
  /// Ignored under `featured`, which the app shows without a search field.
  q: z.string().trim().max(80).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});

export type BrowseShopQuery = z.infer<typeof browseShopSchema>;

export const redeemCouponSchema = z.object({
  code: z.string().trim().min(1).max(64),
});
