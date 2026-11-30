import type { PrismaClient, SessionBoard } from '@prisma/client';
import { notFound } from '../../lib/errors.js';
import { requireGameMaster, requireMembership } from './table.access.js';
import type { ReplaceBoardInput, ReplaceBoardSetInput } from './table.schemas.js';

export interface SessionBoardDto {
  sessionId: string;
  /// The same opaque JSON the app stores locally. The server does not read
  /// what a pawn is: it would have to learn the shape of every future one,
  /// and a board it failed to parse is a board nobody can see.
  tokens: string;
  mapId: string | null;
  revision: number;
  updatedAt: string;
}

/// Un des plateaux que le MJ prepare. Son nom ne quitte jamais le MJ.
export interface BoardEntryDto {
  id: string;
  name: string;
  tokens: string;
  mapId: string | null;
}

/// Tous les plateaux d'une suite, et celui que la table regarde. Reserve au
/// MJ, sur chacun de ses appareils.
export interface BoardSetDto {
  sessionId: string;
  boards: BoardEntryDto[];
  currentBoardId: string;
  revision: number;
  updatedAt: string;
}

/// Le plateau unique d'avant, tel qu'une app sans plateaux multiples l'a
/// pousse. L'app le nomme de la meme facon en convertissant le sien : les
/// deux se retrouvent sous le meme id au lieu de se dedoubler.
export const LEGACY_BOARD_ID = 'principal';
export const LEGACY_BOARD_NAME = 'Plateau principal';

/// The id is the evening asked for, not the series the row is stored under:
/// a listener compares it with the session it opened.
const toDto = (sessionId: string, row: SessionBoard): SessionBoardDto => ({
  sessionId,
  tokens: row.tokens,
  mapId: row.mapId,
  revision: row.revision,
  updatedAt: row.updatedAt.toISOString(),
});

const toSetDto = (sessionId: string, row: SessionBoard | null): BoardSetDto => ({
  sessionId,
  ...boardsOf(row),
  revision: row?.revision ?? 0,
  updatedAt: (row?.updatedAt ?? new Date(0)).toISOString(),
});

/// Les plateaux d'une ligne, ou le plateau unique qu'elle portait avant eux.
/// Le JSON a ete valide a l'ecriture ; le relire de travers rendrait quand
/// meme le plateau que voient les joueurs plutot que rien.
function boardsOf(row: SessionBoard | null): { boards: BoardEntryDto[]; currentBoardId: string } {
  if (row?.boards) {
    try {
      const boards = JSON.parse(row.boards) as BoardEntryDto[];
      if (Array.isArray(boards) && boards.length > 0) {
        const current = boards.find((board) => board.id === row.currentBoardId) ?? boards[0]!;
        return { boards, currentBoardId: current.id };
      }
    } catch {
      // Retombe sur le plateau courant, ci-dessous.
    }
  }

  return {
    boards: [
      {
        id: LEGACY_BOARD_ID,
        name: LEGACY_BOARD_NAME,
        tokens: row?.tokens ?? '[]',
        mapId: row?.mapId ?? null,
      },
    ],
    currentBoardId: LEGACY_BOARD_ID,
  };
}

/// What everyone at the table looks at while the game master runs the
/// evening.
///
/// The asymmetry is the whole design: **every member reads, only the game
/// master writes.** Unlike the non-player characters next door, whose reads
/// are game-master-only — a board is meant to be seen, a prepared creature is
/// meant not to be.
///
/// Le plateau est celui de la suite : une seance qui en poursuit une autre
/// reprend la carte et les pions la ou on les avait laisses.
///
/// Le MJ en prepare plusieurs, mais la table n'en voit qu'un, le courant :
/// c'est lui seul que `get` rend, et les autres restent entre les mains du MJ.
export class BoardService {
  constructor(private readonly prisma: PrismaClient) {}

  /// An empty board rather than a 404 when nothing has been pushed yet: the
  /// session exists and a player may open it before the game master has
  /// placed anything. Telling them "not found" would look like a failure
  /// where there is simply nothing yet.
  async get(userId: string, sessionId: string): Promise<SessionBoardDto> {
    const { seriesId } = await this.membership(userId, sessionId);

    const row = await this.prisma.sessionBoard.findUnique({
      where: { sessionId: seriesId },
    });

    if (!row) {
      return {
        sessionId,
        tokens: '[]',
        mapId: null,
        revision: 0,
        updatedAt: new Date(0).toISOString(),
      };
    }

    return toDto(sessionId, row);
  }

  /// Tous les plateaux, pour le MJ seul : leurs noms et ceux qu'il n'a pas
  /// encore montres disent ce qui attend la table.
  async getSet(userId: string, sessionId: string): Promise<BoardSetDto> {
    const seriesId = await this.requireGameMasterOfSession(userId, sessionId);
    const row = await this.prisma.sessionBoard.findUnique({
      where: { sessionId: seriesId },
    });
    return toSetDto(sessionId, row);
  }

  /// Remplace tous les plateaux d'un bloc, et recopie le courant la ou les
  /// joueurs le lisent. Changer de plateau courant n'est rien d'autre que
  /// cette ecriture avec un autre `currentBoardId`.
  async replaceSet(
    userId: string,
    sessionId: string,
    input: ReplaceBoardSetInput,
  ): Promise<{ board: SessionBoardDto; set: BoardSetDto }> {
    const seriesId = await this.requireGameMasterOfSession(userId, sessionId);

    const boards: BoardEntryDto[] = input.boards.map((board) => ({
      id: board.id,
      name: board.name,
      tokens: board.tokens,
      mapId: board.mapId ?? null,
    }));
    const current = boards.find((board) => board.id === input.currentBoardId)!;
    const data = {
      tokens: current.tokens,
      mapId: current.mapId,
      boards: JSON.stringify(boards),
      currentBoardId: current.id,
    };

    const row = await this.prisma.sessionBoard.upsert({
      where: { sessionId: seriesId },
      create: { sessionId: seriesId, ...data, revision: 1 },
      update: { ...data, revision: { increment: 1 } },
    });

    return { board: toDto(sessionId, row), set: toSetDto(sessionId, row) };
  }

  /// Replaces the whole board, and does not merge.
  ///
  /// Only one account ever writes here, so the last push wins and there is
  /// nothing to reconcile. A partial update would be worse than useless: the
  /// device already holds the complete truth, and sending a diff would let
  /// the two drift apart the first time a message went missing.
  ///
  /// C'est l'ecriture d'une app qui ne connait qu'un plateau : elle remplace
  /// le courant, et laisse les autres en place.
  async replace(
    userId: string,
    sessionId: string,
    input: ReplaceBoardInput,
  ): Promise<{ board: SessionBoardDto; set: BoardSetDto }> {
    const seriesId = await this.requireGameMasterOfSession(userId, sessionId);

    const existing = await this.prisma.sessionBoard.findUnique({
      where: { sessionId: seriesId },
    });
    const tokens = input.tokens;
    const mapId = input.mapId ?? null;
    const boards = existing?.boards
      ? (() => {
          const { boards: all, currentBoardId } = boardsOf(existing);
          return {
            boards: JSON.stringify(
              all.map((board) => (board.id === currentBoardId ? { ...board, tokens, mapId } : board)),
            ),
            currentBoardId,
          };
        })()
      : {};

    const row = await this.prisma.sessionBoard.upsert({
      where: { sessionId: seriesId },
      create: {
        sessionId: seriesId,
        tokens,
        mapId,
        revision: 1,
      },
      update: {
        tokens,
        mapId,
        ...boards,
        revision: { increment: 1 },
      },
    });

    return { board: toDto(sessionId, row), set: toSetDto(sessionId, row) };
  }

  /// Ce qu'un socket recoit a son ouverture : le plateau courant pour tout le
  /// monde, et pour le MJ tous les plateaux en plus.
  async snapshot(
    userId: string,
    sessionId: string,
  ): Promise<{ board: SessionBoardDto; set: BoardSetDto | null }> {
    const { seriesId, isGameMaster } = await this.membership(userId, sessionId);
    const row = await this.prisma.sessionBoard.findUnique({
      where: { sessionId: seriesId },
    });

    const board = row
      ? toDto(sessionId, row)
      : {
          sessionId,
          tokens: '[]',
          mapId: null,
          revision: 0,
          updatedAt: new Date(0).toISOString(),
        };
    return { board, set: isGameMaster ? toSetDto(sessionId, row) : null };
  }

  /// Which table an account must belong to in order to see this board — and
  /// whether the account is its game master. Read once here so the WebSocket
  /// handshake can authorise a listener without repeating the query.
  ///
  /// 404 rather than 403 for a session the caller cannot see, like everywhere
  /// else: a caller must not be able to probe which ids exist.
  async membership(
    userId: string,
    sessionId: string,
  ): Promise<{ tableId: string; seriesId: string; isGameMaster: boolean }> {
    const session = await this.prisma.gameSession.findUnique({
      where: { id: sessionId },
      select: { tableId: true, seriesId: true },
    });

    if (!session) {
      throw notFound('Session not found');
    }

    const role = await requireMembership(this.prisma, userId, session.tableId);
    return { tableId: session.tableId, seriesId: session.seriesId, isGameMaster: role === 'gm' };
  }

  private async requireGameMasterOfSession(
    userId: string,
    sessionId: string,
  ): Promise<string> {
    const session = await this.prisma.gameSession.findUnique({
      where: { id: sessionId },
      select: { tableId: true, seriesId: true },
    });

    if (!session) {
      throw notFound('Session not found');
    }

    await requireGameMaster(this.prisma, userId, session.tableId);
    return session.seriesId;
  }
}
