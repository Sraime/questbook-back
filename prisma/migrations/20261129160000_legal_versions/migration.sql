-- Les versions des textes qu'un compte a acceptes, pour lui redemander son
-- accord quand l'un d'eux change.
ALTER TABLE "users" ADD COLUMN "terms_version" TEXT;
ALTER TABLE "users" ADD COLUMN "privacy_version" TEXT;

-- Les comptes qui ont deja accepte l'ont fait sur les seules versions jamais
-- publiees : les conditions du 22 septembre 2026, la politique du 21, en
-- ligne ensemble depuis le 22.
UPDATE "users"
SET "terms_version" = '2026-09-22', "privacy_version" = '2026-09-21'
WHERE "terms_accepted_at" IS NOT NULL;
