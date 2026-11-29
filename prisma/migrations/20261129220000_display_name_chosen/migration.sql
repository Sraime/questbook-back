-- Le pseudo se demande a la creation du compte. Les comptes deja la jouent
-- sous leur nom depuis des semaines : ils ne sont pas interroges.
ALTER TABLE "users" ADD COLUMN "display_name_chosen_at" TIMESTAMP(3);

UPDATE "users" SET "display_name_chosen_at" = "created_at";
