import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../../lib/errors.js';
import { BoardService } from './board.service.js';
import { ClueService } from './clue.service.js';
import { NpcService } from './npc.service.js';
import { ProjectionService } from '../projection/projection.service.js';
import { SessionService } from './session.service.js';
import {
  attendanceCharacterSchema,
  attendanceSchema,
  createClueSchema,
  createNpcSchema,
  tokenBodySchema,
  patchClueSchema,
  patchNpcSchema,
  patchSessionSchema,
  replaceBoardSchema,
  replaceBoardSetSchema,
  sessionAttendeeParamsSchema,
  sessionClueParamsSchema,
  sessionIdParamsSchema,
  sessionNpcParamsSchema,
  setClueAccessSchema,
} from './table.schemas.js';

export interface SessionRoutesOptions {
  publicBaseUrl: string;
}

/// Sessions are created under their table (see `table.routes.ts`) but read and
/// updated by their own id, so a notification can link straight to one.
const sessionRoutes: FastifyPluginAsync<SessionRoutesOptions> = async (
  fastify,
  options,
) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const service = new SessionService(app.prisma, app.notifications);
  const npcs = new NpcService(app.prisma);
  const clues = new ClueService(app.prisma);
  const boards = new BoardService(app.prisma);
  const projections = new ProjectionService(app.prisma, options);

  app.addHook('preHandler', app.authenticate);

  app.get(
    '/:id',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => service.get(request.user.sub, request.params.id),
  );

  app.patch(
    '/:id',
    { schema: { params: sessionIdParamsSchema, body: patchSessionSchema } },
    async (request) => service.patch(request.user.sub, request.params.id, request.body),
  );

  /// Cancelling rather than deleting: players who had already answered should
  /// still see what happened to the evening they had blocked out.
  app.delete(
    '/:id',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => {
      const session = await service.cancel(request.user.sub, request.params.id);
      app.boardLive.closeProjections(
        request.params.id,
        'Cette séance a été annulée.',
      );
      return session;
    },
  );

  app.put(
    '/:id/attendance',
    { schema: { params: sessionIdParamsSchema, body: attendanceSchema } },
    async (request) =>
      service.setAttendance(
        request.user.sub,
        request.params.id,
        request.body.status,
        request.body.characterId,
      ),
  );

  /// Split from the answer above so a player can confirm now and decide who
  /// they are playing later, and so the game master hears about the two
  /// changes separately.
  app.put(
    '/:id/attendance/character',
    { schema: { params: sessionIdParamsSchema, body: attendanceCharacterSchema } },
    async (request) =>
      service.setAttendanceCharacter(
        request.user.sub,
        request.params.id,
        request.body.characterId,
      ),
  );

  /// The one way to read someone else's sheet: they registered it for a session
  /// you are both at. Addressed by player rather than by character id, so the
  /// authorisation is legible in the URL.
  app.get(
    '/:id/attendances/:userId/character',
    { schema: { params: sessionAttendeeParamsSchema } },
    async (request) =>
      service.getAttendanceCharacter(
        request.user.sub,
        request.params.id,
        request.params.userId,
      ),
  );

  app.put(
    '/:id/attendances/:userId/token',
    { schema: { params: sessionAttendeeParamsSchema, body: tokenBodySchema } },
    async (request) =>
      service.setAttendanceToken(
        request.user.sub,
        request.params.id,
        request.params.userId,
        request.body.token,
      ),
  );

  // --- Non-player characters ---
  //
  // Game-master-only, reads included: what the game master has prepared is
  // exactly what the players are not supposed to know.

  app.get(
    '/:id/npcs',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => ({ npcs: await npcs.list(request.user.sub, request.params.id) }),
  );

  app.post(
    '/:id/npcs',
    { schema: { params: sessionIdParamsSchema, body: createNpcSchema } },
    async (request, reply) => {
      const npc = await npcs.create(request.user.sub, request.params.id, request.body);
      return reply.code(201).send(npc);
    },
  );

  app.patch(
    '/:id/npcs/:npcId',
    { schema: { params: sessionNpcParamsSchema, body: patchNpcSchema } },
    async (request) =>
      npcs.patch(
        request.user.sub,
        request.params.id,
        request.params.npcId,
        request.body,
      ),
  );

  app.delete(
    '/:id/npcs/:npcId',
    { schema: { params: sessionNpcParamsSchema } },
    async (request, reply) => {
      await npcs.remove(request.user.sub, request.params.id, request.params.npcId);
      return reply.code(204).send();
    },
  );

  // Its own route rather than a field of the patch above: a scenario's
  // character refuses every edit, yet takes a token like any other.
  app.put(
    '/:id/npcs/:npcId/token',
    { schema: { params: sessionNpcParamsSchema, body: tokenBodySchema } },
    async (request) =>
      npcs.setToken(
        request.user.sub,
        request.params.id,
        request.params.npcId,
        request.body.token,
      ),
  );

  // --- Clues ---
  //
  // The inverse of the non-player characters above: prepared the same way, but
  // meant to cross the screen. Composing stays game-master-only; `mine` is the
  // one door a player knocks on, and it answers with their clues alone.

  app.get(
    '/:id/clues',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => ({ clues: await clues.list(request.user.sub, request.params.id) }),
  );

  // Before `/:id/clues/:clueId`, or `mine` would be read as an id.
  app.get(
    '/:id/clues/mine',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => ({
      clues: await clues.listForPlayer(request.user.sub, request.params.id),
    }),
  );

  app.post(
    '/:id/clues',
    { schema: { params: sessionIdParamsSchema, body: createClueSchema } },
    async (request, reply) => {
      const clue = await clues.create(request.user.sub, request.params.id, request.body);
      return reply.code(201).send(clue);
    },
  );

  app.patch(
    '/:id/clues/:clueId',
    { schema: { params: sessionClueParamsSchema, body: patchClueSchema } },
    async (request) =>
      clues.patch(
        request.user.sub,
        request.params.id,
        request.params.clueId,
        request.body,
      ),
  );

  app.delete(
    '/:id/clues/:clueId',
    { schema: { params: sessionClueParamsSchema } },
    async (request, reply) => {
      await clues.remove(request.user.sub, request.params.id, request.params.clueId);
      return reply.code(204).send();
    },
  );

  app.put(
    '/:id/clues/:clueId/access',
    { schema: { params: sessionClueParamsSchema, body: setClueAccessSchema } },
    async (request) =>
      clues.setAccess(
        request.user.sub,
        request.params.id,
        request.params.clueId,
        request.body,
      ),
  );

  // --- The board ---
  //
  // The mirror image of the non-player characters above: every member reads,
  // only the game master writes. A board is meant to be seen.

  app.get(
    '/:id/board',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => boards.get(request.user.sub, request.params.id),
  );

  app.put(
    '/:id/board',
    { schema: { params: sessionIdParamsSchema, body: replaceBoardSchema } },
    async (request) => {
      const { board, set } = await boards.replace(
        request.user.sub,
        request.params.id,
        request.body,
      );

      // After the write, never before: a listener told of a move the database
      // then refused would be showing a board that does not exist.
      app.boardLive.publish(request.params.id, board);
      app.boardLive.publishSet(request.params.id, set);

      return board;
    },
  );

  // Tous les plateaux que le MJ prepare. Lus et ecrits par lui seul : leurs
  // noms disent ce qui attend la table.
  app.get(
    '/:id/boards',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => boards.getSet(request.user.sub, request.params.id),
  );

  app.put(
    '/:id/boards',
    { schema: { params: sessionIdParamsSchema, body: replaceBoardSetSchema } },
    async (request) => {
      const { board, set } = await boards.replaceSet(
        request.user.sub,
        request.params.id,
        request.body,
      );

      app.boardLive.publish(request.params.id, board);
      app.boardLive.publishSet(request.params.id, set);

      return set;
    },
  );

  // --- Le mode projection ---
  //
  // Le lien public d'un ecran de salle. Le MJ seul le cree, le remplace ou le
  // coupe ; ce qu'il ouvre vit dans `projection.routes.ts`.

  app.get(
    '/:id/projection',
    { schema: { params: sessionIdParamsSchema } },
    async (request) => projections.status(request.user.sub, request.params.id),
  );

  app.post(
    '/:id/projection',
    { schema: { params: sessionIdParamsSchema } },
    async (request, reply) => {
      const link = await projections.create(request.user.sub, request.params.id);
      // Le lien d'avant ne vaut plus rien : ses ecrans s'eteignent.
      app.boardLive.closeProjections(
        request.params.id,
        'Le MJ a remplacé ce lien de projection.',
      );
      return reply.code(201).send(link);
    },
  );

  app.delete(
    '/:id/projection',
    { schema: { params: sessionIdParamsSchema } },
    async (request, reply) => {
      await projections.revoke(request.user.sub, request.params.id);
      app.boardLive.closeProjections(
        request.params.id,
        'Le MJ a arrêté la projection.',
      );
      return reply.code(204).send();
    },
  );

  // Le canal temps reel. Le joueur le prefere a une interrogation
  // periodique : un pion qu'on voit bouger trois secondes apres le MJ donne
  // l'impression de regarder un enregistrement, et une table qui joue ne
  // supporte pas ce decalage.
  //
  // Le premier message porte le plateau entier, avant tout mouvement : sans
  // lui le joueur devrait aussi appeler `GET`, et verrait un plateau vide
  // jusqu'au geste suivant du MJ.
  app.get(
    '/:id/board/live',
    { websocket: true, schema: { params: sessionIdParamsSchema } },
    async (socket, request) => {
      const sessionId = request.params.id;

      let snapshot;
      try {
        snapshot = await boards.snapshot(request.user.sub, sessionId);
      } catch (error) {
        // La poignee de main a deja abouti : on ne peut plus repondre 404, il
        // ne reste qu'a dire pourquoi et raccrocher.
        socket.send(
          JSON.stringify({
            type: 'error',
            message:
              error instanceof AppError ? error.message : 'Board unavailable',
          }),
        );
        socket.close();
        return;
      }

      const { board, set } = snapshot;
      app.boardLive.join(sessionId, socket, set !== null);
      socket.on('close', () => app.boardLive.leave(sessionId, socket));
      // Sans cela, une connexion coupee sans fermeture propre resterait dans
      // la salle et chaque poussee tenterait de l'atteindre.
      socket.on('error', () => app.boardLive.leave(sessionId, socket));

      socket.send(JSON.stringify({ type: 'board', board }));
      if (set) socket.send(JSON.stringify({ type: 'boards', set }));
    },
  );
};

export default sessionRoutes;
