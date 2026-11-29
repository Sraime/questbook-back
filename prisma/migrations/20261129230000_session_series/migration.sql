-- Chaque seance existante commence sa propre suite : ses ressources sont deja
-- rangees sous son id, qui devient celui de la suite.
ALTER TABLE "game_sessions" ADD COLUMN "series_id" TEXT;
UPDATE "game_sessions" SET "series_id" = "id";
ALTER TABLE "game_sessions" ALTER COLUMN "series_id" SET NOT NULL;

CREATE INDEX "game_sessions_series_id_idx" ON "game_sessions"("series_id");
