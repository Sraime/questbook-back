-- Plusieurs plateaux par suite de seances. Les colonnes existantes restent la
-- copie du plateau courant : rien a reprendre dans les lignes deja ecrites.
ALTER TABLE "session_boards" ADD COLUMN "boards" TEXT;
ALTER TABLE "session_boards" ADD COLUMN "current_board_id" TEXT;
