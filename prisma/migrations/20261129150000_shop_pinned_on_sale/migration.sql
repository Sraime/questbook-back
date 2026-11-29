-- Un article hors vente n'est pas a la une : la une est le rayon sur lequel
-- la boutique s'ouvre, et on n'y montre pas ce qui ne se vend pas.
--
-- Le backoffice applique deja la regle ; la contrainte la garde contre tout
-- autre chemin, une migration ou une requete ecrite a la main. Prisma ne
-- sait pas la decrire dans le schema, elle ne vit qu'ici.
UPDATE "shop_items" SET "pinned" = false WHERE "pinned" AND NOT "available";

ALTER TABLE "shop_items"
  ADD CONSTRAINT "shop_items_pinned_on_sale" CHECK (NOT "pinned" OR "available");
