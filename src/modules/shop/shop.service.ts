import { Prisma, type PrismaClient } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { grantableSelect, grantItem } from './shop.grant.js';
import type { BrowseShopQuery } from './shop.schemas.js';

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

/// Whether the caller holds an article. A scenario reaches an account by
/// other roads than its article - the welcome gift, a grant to named
/// accounts, a bundle - and whoever already has the adventure must not be
/// offered it again.
const ownedSelect = (userId: string) =>
  ({
    ownerships: { where: { userId }, select: { id: true } },
    scenario: { select: { ownerships: { where: { userId }, select: { id: true } } } },
  }) as const;

const isOwned = (row: {
  ownerships: unknown[];
  scenario: { ownerships: unknown[] } | null;
}): boolean => row.ownerships.length > 0 || (row.scenario?.ownerships.length ?? 0) > 0;

const ownedWhere = (userId: string): Prisma.ShopItemWhereInput[] => [
  { ownerships: { some: { userId } } },
  { scenario: { ownerships: { some: { userId } } } },
];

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
      where: { OR: [{ available: true }, ...ownedWhere(userId)] },
      select: { ...summarySelect, ...ownedSelect(userId) },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    });

    return rows.map(({ ownerships, scenario, ...item }) => ({
      ...item,
      owned: isOwned({ ownerships, scenario }),
    }));
  }

  /// One shelf of the shop, a page at a time: what is pinned, or one kind of
  /// article, optionally narrowed by its title.
  ///
  /// Filtered and paged here rather than in SQL. The catalogue holds dozens
  /// of articles, and two things a `where` cannot say cheaply are needed: a
  /// map and a token are both `asset` articles, told apart only by the kind
  /// of their hosted `Asset`; and a title is matched without accents, so
  /// "clairiere" finds "Clairière".
  async browse(userId: string, query: BrowseShopQuery): Promise<ShopPageDto> {
    const visible = await this.list(userId);
    const mapKeys =
      query.category === 'map' || query.category === 'token'
        ? new Set(
            (
              await this.prisma.asset.findMany({ where: { kind: 'map' }, select: { key: true } })
            ).map((asset) => asset.key),
          )
        : new Set<string>();
    const isMap = (item: ShopItemSummaryDto) =>
      item.assetKey !== null && mapKeys.has(item.assetKey);

    const pinned = new Set(
      query.category === 'featured'
        ? (
            await this.prisma.shopItem.findMany({ where: { pinned: true }, select: { id: true } })
          ).map((row) => row.id)
        : [],
    );

    const inCategory = visible.filter((item) => {
      switch (query.category) {
        case 'featured':
          return pinned.has(item.id);
        case 'token':
          return item.type === 'asset' && !isMap(item);
        case 'map':
          return item.type === 'asset' && isMap(item);
        default:
          return item.type === query.category;
      }
    });

    const needle = query.category === 'featured' ? '' : fold(query.q ?? '');
    const matching =
      needle === '' ? inCategory : inCategory.filter((item) => fold(item.title).includes(needle));

    const end = query.offset + query.limit;
    return {
      items: matching.slice(query.offset, end),
      total: matching.length,
      nextOffset: end < matching.length ? end : null,
    };
  }

  async get(userId: string, itemId: string): Promise<ShopItemDetailDto> {
    const row = await this.prisma.shopItem.findUnique({
      where: { id: itemId },
      select: {
        ...detailSelect,
        ...ownedSelect(userId),
        bundleEntries: entriesSelect(userId),
      },
    });

    if (!row) {
      throw notFound('Shop item not found');
    }

    const { ownerships, scenario, bundleEntries, ...item } = row;
    return {
      ...item,
      owned: isOwned({ ownerships, scenario }),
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
            ...ownedSelect(userId),
          },
        },
      },
    });

    if (!coupon) {
      throw notFound('Ce code ne correspond à aucun coupon.');
    }

    if (isOwned(coupon.item)) {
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

export interface ShopPageDto {
  items: ShopItemSummaryDto[];
  /// Every article of the shelf, for a count the app can show.
  total: number;
  /// Where the next page starts, or `null` once the shelf is exhausted.
  nextOffset: number | null;
}

/// Lower case, accents dropped: what a title is searched by.
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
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
