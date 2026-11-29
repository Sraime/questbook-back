import type { Prisma } from '@prisma/client';

export interface ScenarioArticleInput {
  available?: boolean;
  priceCents?: number;
  pinned?: boolean;
}

/// L'article qui vend une aventure en boutique. Toute aventure en a un, comme
/// tout asset : c'est lui qui porte le prix, la mise en vente et la une.
///
/// Hors vente par defaut, pour qu'une aventure tout juste ecrite ou importee
/// ne paraisse pas en boutique avant d'avoir ete relue. Son titre et son
/// resume sont ceux de l'aventure, et le backoffice les tient a jour.
export async function createScenarioArticle(
  tx: Prisma.TransactionClient,
  scenario: { id: string; title: string; description: string },
  input: ScenarioArticleInput = {},
): Promise<void> {
  const last = await tx.shopItem.aggregate({ _max: { sortOrder: true } });
  await tx.shopItem.create({
    data: {
      title: scenario.title,
      type: 'scenario',
      description: scenario.description,
      priceCents: input.priceCents ?? 0,
      // Le glyphe que l'app donne a une aventure, faute d'illustration.
      imageKey: 'scroll',
      scenarioId: scenario.id,
      available: input.available ?? false,
      pinned: input.pinned ?? false,
      sortOrder: (last._max.sortOrder ?? 0) + 1,
    },
  });
}
