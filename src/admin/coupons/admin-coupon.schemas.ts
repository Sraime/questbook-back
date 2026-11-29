import { z } from 'zod';
import { normalizeCouponCode } from '../../modules/shop/shop.service.js';

export const couponParamsSchema = z.object({ id: z.string().uuid() });

/// Ce qu'un joueur recopie depuis un message : sans caractere qu'un clavier de
/// telephone cache, et assez long pour ne pas se deviner au hasard.
const couponCode = z
  .string()
  .transform(normalizeCouponCode)
  .pipe(
    z
      .string()
      .regex(
        /^[A-Z0-9-]{4,32}$/,
        'Le code ne prend que des lettres, des chiffres et des tirets, de 4 à 32 caractères',
      ),
  );

const couponFields = {
  expiresAt: z.string().datetime({ offset: true }),
  maxUses: z.number().int().min(1).max(100_000),
  active: z.boolean(),
};

/// Le code et l'article ne changent plus une fois le coupon cree : ceux qui
/// l'ont utilise ont recu cet article-la, par ce code-la.
export const createCouponSchema = z.object({
  ...couponFields,
  code: couponCode,
  itemId: z.string().uuid(),
  active: couponFields.active.default(true),
});

export const updateCouponSchema = z
  .object(couponFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Au moins un champ doit etre fourni',
  });

export type CreateCouponInput = z.infer<typeof createCouponSchema>;
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;
