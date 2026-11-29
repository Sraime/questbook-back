import { Prisma, type PrismaClient } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { grantableSelect, grantItem } from './shop.grant.js';

/// What a card in the shop shows: a picture, a title, a type and a price.
/// `owned` is what makes the buy button disappear, so it travels with the
/// listing rather than in a call of its own.
export interface ShopItemSummaryDto {
  id: string;
  title: string;
  type: string;
  /// Carried in the listing, not held back for the detail: a `scenario`
  /// article is shown full width with a few lines of what it is about, and
  /// an adventure one cannot read anything about is an adventure nobody
  /// opens. Asset rows ignore it.
  description: string;
  priceCents: number;
  imageKey: string;
  /// Set when the server hosts the article's own picture, served by
  /// `GET /shop/items/:id/image`. Bundles have one; the app names its cached
  /// copy after this hash, so a new picture is fetched once.
  imageHash: string | null;
  /// Present on `asset` articles. Carried in the summary on purpose: the app
  /// derives the tokens an account may pose from this one listing, rather
  /// than asking again item by item.
  assetKey: string | null;
  /// False once withdrawn. Only an owner still sees such an article.
  available: boolean;
  owned: boolean;
}

/// One thing a bundle hands over, and whether the reader already has it:
/// buying a bundle that overlaps what one owns is allowed, but should not
/// come as a surprise.
export interface ShopBundleEntryDto {
  kind: 'asset' | 'scenario';
  title: string;
  /// The `asset` article, for an asset.
  itemId: string | null;
  assetKey: string | null;
  scenarioId: string | null;
  owned: boolean;
}

export interface ShopItemDetailDto extends ShopItemSummaryDto {
  scenarioId: string | null;
  /// What a bundle contains, in the order the backoffice set. Empty for
  /// any other article.
  contents: ShopBundleEntryDto[];
}

const summarySelect = {
  id: true,
  title: true,
  type: true,
  description: true,
  priceCents: true,
  imageKey: true,
  imageHash: true,
  assetKey: true,
  available: true,
} as const;

const detailSelect = {
  ...summarySelect,
  scenarioId: true,
} as const;

const entriesSelect = (userId: string) =>
  ({
    orderBy: { sortOrder: 'asc' },
    select: {
      assetItem: {
        select: {
          id: true,
          title: true,
          assetKey: true,
          ownerships: { where: { userId }, select: { id: true } },
        },
      },
      scenario: {
        select: {
          id: true,
          title: true,
          ownerships: { where: { userId }, select: { id: true } },
        },
      },
    },
  }) satisfies Prisma.ShopItem$bundleEntriesArgs;

export class ShopService {
  constructor(private readonly prisma: PrismaClient) {}

  /// The whole catalogue, owned or not — unlike scenarios, whose list is only
  /// what you hold. A shop that hid what you have not bought would have
  /// nothing to sell.
  ///
  /// A withdrawn article stays in the list of whoever owns it: the app reads
  /// the tokens an account may pose from this listing, and withdrawing an
  /// article must not take it back from those who have it. That is also how
  /// an asset that only ever came in a bundle reaches its owner's drawer.
  async list(userId: string): Promise<ShopItemSummaryDto[]> {
    const rows = await this.prisma.shopItem.findMany({
      where: { OR: [{ available: true }, { ownerships: { some: { userId } } }] },
      select: {
        ...summarySelect,
        ownerships: { where: { userId }, select: { id: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    });

    return rows.map(({ ownerships, ...item }) => ({
      ...item,
      owned: ownerships.length > 0,
    }));
  }

  async get(userId: string, itemId: string): Promise<ShopItemDetailDto> {
    const row = await this.prisma.shopItem.findUnique({
      where: { id: itemId },
      select: {
        ...detailSelect,
        ownerships: { where: { userId }, select: { id: true } },
        bundleEntries: entriesSelect(userId),
      },
    });

    if (!row) {
      throw notFound('Shop item not found');
    }

    const { ownerships, bundleEntries, ...item } = row;
    return {
      ...item,
      owned: ownerships.length > 0,
      contents: bundleEntries.map(({ assetItem, scenario }): ShopBundleEntryDto =>
        assetItem
          ? {
              kind: 'asset',
              title: assetItem.title,
              itemId: assetItem.id,
              assetKey: assetItem.assetKey,
              scenarioId: null,
              owned: assetItem.ownerships.length > 0,
            }
          : {
              kind: 'scenario',
              title: scenario?.title ?? '',
              itemId: null,
              assetKey: null,
              scenarioId: scenario?.id ?? null,
              owned: (scenario?.ownerships.length ?? 0) > 0,
            },
      ),
    };
  }

  /// The article's own picture. Readable by any signed-in account, like the
  /// listing it illustrates.
  async image(itemId: string): Promise<{ bytes: Buffer; type: string; hash: string }> {
    const row = await this.prisma.shopItem.findUnique({
      where: { id: itemId },
      select: { image: true, imageType: true, imageHash: true },
    });

    if (!row?.image || !row.imageType || !row.imageHash) {
      throw notFound('This item has no picture of its own');
    }

    return { bytes: Buffer.from(row.image), type: row.imageType, hash: row.imageHash };
  }

  /// Hands the article over. There is no payment yet, so this only writes
  /// ownership down.
  ///
  /// Idempotent rather than a 409 on an article already held: a double tap
  /// must not surface an error, and the day money changes hands that is
  /// exactly the property worth having. The same goes for a bundle that
  /// overlaps what one has: what is already owned is simply skipped.
  async purchase(userId: string, itemId: string): Promise<ShopItemDetailDto> {
    const item = await this.prisma.shopItem.findUnique({
      where: { id: itemId },
      select: {
        ...grantableSelect,
        priceCents: true,
        available: true,
        ownerships: { where: { userId }, select: { id: true } },
      },
    });

    if (!item) {
      throw notFound('Shop item not found');
    }

    // Already owned stays idempotent: a double tap that lands after the
    // withdrawal must not turn into an error.
    if (!item.available && item.ownerships.length === 0) {
      throw badRequest('This item is no longer for sale');
    }

    // The free article is the only one there is until payment exists.
    // Without this, a priced article would be given away. A bundle's own
    // price is what counts, not that of what it holds.
    if (item.priceCents > 0) {
      throw badRequest('Payment is not available yet');
    }

    await this.prisma.$transaction((tx) => grantItem(tx, userId, item, 'purchase'));

    return this.get(userId, item.id);
  }

  /// Hands over the article a coupon names, for free, whatever its price and
  /// even once withdrawn: a code given away is a promise made outside the
  /// shop.
  ///
  /// An article already owned spends no use, and neither does a replay of
  /// the same code: the answer says so, and the app takes the player to the
  /// article all the same. The messages are read by the player as is.
  async redeemCoupon(userId: string, rawCode: string): Promise<RedeemedCouponDto> {
    const code = normalizeCouponCode(rawCode);
    const coupon = await this.prisma.shopCoupon.findUnique({
      where: { code },
      select: {
        id: true,
        itemId: true,
        active: true,
        expiresAt: true,
        usedCount: true,
        maxUses: true,
        item: {
          select: {
            ...grantableSelect,
            ownerships: { where: { userId }, select: { id: true } },
          },
        },
      },
    });

    if (!coupon) {
      throw notFound('Ce code ne correspond à aucun coupon.');
    }

    if (coupon.item.ownerships.length > 0) {
      return { item: await this.get(userId, coupon.itemId), alreadyOwned: true };
    }

    if (!coupon.active) {
      throw conflict('Ce coupon n’est plus valable.');
    }
    const now = new Date();
    if (coupon.expiresAt.getTime() <= now.getTime()) {
      throw conflict('Ce coupon a expiré.');
    }
    if (coupon.usedCount >= coupon.maxUses) {
      throw conflict('Ce coupon a déjà été utilisé autant de fois que possible.');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Conditional rather than a plain increment: two players taking the
        // last use at the same instant both pass the checks above, and only
        // one may get the article.
        const spent = await tx.shopCoupon.updateMany({
          where: {
            id: coupon.id,
            active: true,
            expiresAt: { gt: now },
            usedCount: { lt: tx.shopCoupon.fields.maxUses },
          },
          data: { usedCount: { increment: 1 } },
        });
        if (spent.count === 0) {
          throw conflict('Ce coupon a déjà été utilisé autant de fois que possible.');
        }

        await tx.shopCouponRedemption.create({ data: { couponId: coupon.id, userId } });
        await grantItem(tx, userId, coupon.item, 'coupon');
      });
    } catch (error) {
      // The same account sending the code twice at once: the second waits
      // on the first, then trips the unique pair. It owns the article now,
      // and its use was rolled back with the rest.
      if (!isUniqueViolation(error)) throw error;
      const item = await this.get(userId, coupon.itemId);
      // Or the article was taken back since: the code gave it once already.
      if (!item.owned) throw conflict('Tu as déjà utilisé ce coupon.');
      return { item, alreadyOwned: true };
    }

    return { item: await this.get(userId, coupon.itemId), alreadyOwned: false };
  }
}

export interface RedeemedCouponDto {
  item: ShopItemDetailDto;
  /// The account had the article before: nothing was spent.
  alreadyOwned: boolean;
}

/// How a code is compared, typed in the app or saved from the backoffice:
/// a player copying `noel 2026` from a message should not be refused for it.
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
