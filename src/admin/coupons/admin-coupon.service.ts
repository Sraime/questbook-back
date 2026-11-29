import { Prisma, type PrismaClient } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { recordAudit } from '../audit.js';
import type { CreateCouponInput, UpdateCouponInput } from './admin-coupon.schemas.js';

/// Un article de la boutique, tel qu'un coupon le designe.
export interface CouponArticle {
  id: string;
  title: string;
  /// `asset`, `scenario` ou `bundle`.
  type: string;
  available: boolean;
}

export interface AdminCoupon {
  id: string;
  code: string;
  item: CouponArticle;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdAt: string;
}

const articleSelect = {
  id: true,
  title: true,
  type: true,
  available: true,
} as const satisfies Prisma.ShopItemSelect;

const couponInclude = {
  item: { select: articleSelect },
} as const satisfies Prisma.ShopCouponInclude;

type CouponRow = Prisma.ShopCouponGetPayload<{ include: typeof couponInclude }>;

/// Les coupons de la boutique : un code qui donne un article, jusqu'a une date
/// et pour un nombre d'utilisations.
///
/// Un coupon ne se supprime pas, il se desactive : qui l'a utilise reste
/// lisible, et l'article reste a ceux qui l'ont obtenu.
export class AdminCouponService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(): Promise<AdminCoupon[]> {
    const rows = await this.prisma.shopCoupon.findMany({
      include: couponInclude,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toAdminCoupon);
  }

  /// Tout ce qu'un coupon peut donner, retire de la vente compris : un code
  /// distribue peut offrir ce que la boutique ne montre plus.
  async articles(): Promise<CouponArticle[]> {
    return this.prisma.shopItem.findMany({
      select: articleSelect,
      orderBy: [{ type: 'asc' }, { title: 'asc' }],
    });
  }

  async create(adminId: string, input: CreateCouponInput): Promise<AdminCoupon> {
    const item = await this.prisma.shopItem.findUnique({
      where: { id: input.itemId },
      select: { id: true, title: true },
    });
    if (!item) {
      throw badRequest("L'article choisi n'existe pas");
    }
    assertFuture(input.expiresAt);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const coupon = await tx.shopCoupon.create({
          data: {
            code: input.code,
            itemId: item.id,
            expiresAt: new Date(input.expiresAt),
            maxUses: input.maxUses,
            active: input.active,
          },
          include: couponInclude,
        });

        // Pas le code : le journal ne garde aucun secret, et celui-ci donne
        // un article a qui le tape.
        await recordAudit(tx, {
          adminId,
          action: 'coupon.create',
          targetType: 'shop_coupon',
          targetId: coupon.id,
          details: {
            itemId: item.id,
            title: item.title,
            maxUses: input.maxUses,
            expiresAt: input.expiresAt,
            active: input.active,
          },
        });

        return coupon;
      });
      return toAdminCoupon(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw conflict('Ce code est déjà pris par un autre coupon');
      }
      throw error;
    }
  }

  async update(id: string, adminId: string, input: UpdateCouponInput): Promise<AdminCoupon> {
    const coupon = await this.prisma.shopCoupon.findUnique({ where: { id } });
    if (!coupon) {
      throw notFound('Coupon introuvable');
    }
    if (input.maxUses !== undefined && input.maxUses < coupon.usedCount) {
      throw badRequest(
        `Ce coupon a déjà servi ${coupon.usedCount} fois : le plafond ne peut pas descendre en dessous`,
      );
    }
    if (input.expiresAt !== undefined) {
      assertFuture(input.expiresAt);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.shopCoupon.update({
        where: { id },
        data: {
          ...(input.expiresAt !== undefined ? { expiresAt: new Date(input.expiresAt) } : {}),
          ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        include: couponInclude,
      });

      await recordAudit(tx, {
        adminId,
        action: 'coupon.update',
        targetType: 'shop_coupon',
        targetId: id,
        details: input,
      });

      return row;
    });

    return toAdminCoupon(updated);
  }
}

/// Une date deja passee ferait un coupon mort-ne : c'est une faute de saisie.
function assertFuture(expiresAt: string): void {
  if (new Date(expiresAt).getTime() <= Date.now()) {
    throw badRequest('La date limite est déjà passée');
  }
}

function toAdminCoupon(row: CouponRow): AdminCoupon {
  return {
    id: row.id,
    code: row.code,
    item: row.item,
    expiresAt: row.expiresAt.toISOString(),
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
  };
}
