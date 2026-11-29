import type { Prisma } from '@prisma/client';

/// What handing an article over needs to know about it.
export const grantableSelect = {
  id: true,
  type: true,
  scenarioId: true,
  bundleEntries: { select: { assetItemId: true, scenarioId: true } },
} as const satisfies Prisma.ShopItemSelect;

export type GrantableItem = Prisma.ShopItemGetPayload<{ select: typeof grantableSelect }>;

/// Writes down that `userId` owns the article, and everything a bundle holds.
/// Shared by the purchase and the coupon, which differ only in what got the
/// article and whether it may be had at all.
///
/// Idempotent: what is already owned is skipped, so a double tap or a bundle
/// that overlaps one's collection never fails.
export async function grantItem(
  tx: Prisma.TransactionClient,
  userId: string,
  item: GrantableItem,
  source: 'purchase' | 'coupon',
): Promise<void> {
  const assetItemIds = item.bundleEntries.flatMap((entry) =>
    entry.assetItemId ? [entry.assetItemId] : [],
  );
  const scenarioIds = [
    ...item.bundleEntries.flatMap((entry) => (entry.scenarioId ? [entry.scenarioId] : [])),
    ...(item.type === 'scenario' && item.scenarioId ? [item.scenarioId] : []),
  ];

  await tx.shopItemOwnership.createMany({
    data: [{ userId, itemId: item.id, source }],
    skipDuplicates: true,
  });

  // `purchase` rather than `coupon` or `bundle`: the backoffice refuses to
  // take back a scenario that was paid for, and one obtained by a coupon or
  // a bundle was had the same way as far as the player can tell.
  // Reading an adventure stays gated by `ScenarioOwnership`, so nothing
  // downstream has to learn about the shop.
  if (scenarioIds.length > 0) {
    await tx.scenarioOwnership.createMany({
      data: scenarioIds.map((scenarioId) => ({ userId, scenarioId, source: 'purchase' })),
      skipDuplicates: true,
    });
  }

  if (item.type !== 'bundle') {
    return;
  }

  // The articles that sell the bundled adventures are marked owned too, or
  // the shop would go on offering to sell what one already has.
  const scenarioItems =
    scenarioIds.length === 0
      ? []
      : await tx.shopItem.findMany({
          where: { type: 'scenario', scenarioId: { in: scenarioIds } },
          select: { id: true },
        });

  await tx.shopItemOwnership.createMany({
    data: [...assetItemIds, ...scenarioItems.map((row) => row.id)].map((id) => ({
      userId,
      itemId: id,
      source: 'bundle',
    })),
    skipDuplicates: true,
  });
}
