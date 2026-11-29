-- Toute aventure a desormais son article, comme tout asset. Celles qui n'en
-- ont pas, ecrites depuis le backoffice ou importees, en recoivent un ici.
--
-- Hors vente : rien n'apparait en boutique sans qu'on l'y mette depuis le
-- backoffice. Le titre et le resume sont ceux de l'aventure, le glyphe
-- `scroll` celui que l'app donne a une aventure faute d'illustration.
INSERT INTO "shop_items" (
  "id",
  "title",
  "type",
  "description",
  "price_cents",
  "image_key",
  "scenario_id",
  "sort_order",
  "available",
  "updated_at"
)
SELECT
  gen_random_uuid(),
  s."title",
  'scenario',
  s."description",
  0,
  'scroll',
  s."id",
  (SELECT COALESCE(MAX("sort_order"), 0) FROM "shop_items")
    + ROW_NUMBER() OVER (ORDER BY s."title"),
  false,
  CURRENT_TIMESTAMP
FROM "scenarios" s
WHERE NOT EXISTS (SELECT 1 FROM "shop_items" i WHERE i."scenario_id" = s."id");
