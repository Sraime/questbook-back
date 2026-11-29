-- Une invitation close ne garde plus l'adresse a laquelle elle a ete envoyee.
ALTER TABLE "table_invitations" ALTER COLUMN "email" DROP NOT NULL;

UPDATE "table_invitations"
SET "email" = NULL
WHERE "status" <> 'pending';

UPDATE "table_invitations"
SET "status" = 'expired', "email" = NULL
WHERE "status" = 'pending' AND "expires_at" < now();

-- Le journal d'audit ne nomme plus personne par son adresse : la ligne survit
-- au compte, l'adresse ne doit pas.
UPDATE "admin_audit_log"
SET "details" = ("details"::jsonb - 'email')::text
WHERE "details" IS NOT NULL AND ("details"::jsonb) ? 'email';

-- Un an de journal, pas davantage.
DELETE FROM "admin_audit_log" WHERE "created_at" < now() - interval '365 days';
