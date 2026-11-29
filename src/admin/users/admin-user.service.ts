import { Prisma, type PrismaClient } from '@prisma/client';
import { badRequest, notFound } from '../../lib/errors.js';
import { isSuspended } from '../../modules/auth/suspension.js';
import { recordAudit } from '../audit.js';
import type {
  DeleteUserInput,
  ListUsersQuery,
  SuspendUserInput,
} from './admin-user.schemas.js';

export interface AdminUserDetail {
  id: string;
  email: string | null;
  displayName: string | null;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  /// Ce qu'une fermeture detruirait, montre avant qu'on la demande.
  ownedTables: number;
  characters: number;
  openReports: number;
}

/// Une ligne de la liste : de quoi reconnaitre le compte, et savoir s'il y a
/// quelque chose a regarder — une mesure en cours, des dossiers ouverts.
export interface AdminUserSummary {
  id: string;
  email: string | null;
  displayName: string | null;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  openReports: number;
}

export interface AdminUserPage {
  items: AdminUserSummary[];
  total: number;
  page: number;
  limit: number;
}

/// Un jour de la courbe : les inscrits du jour, et le total au soir.
export interface GrowthDay {
  date: string;
  added: number;
  total: number;
}

export interface UserGrowth {
  days: GrowthDay[];
  total: number;
  added: number;
}

/// Tout ce que le compte a dans le jeu, pour le juger sur pieces.
export interface AdminUserFile extends AdminUserDetail {
  scenarios: Array<{ id: string; title: string; source: string; grantedAt: string }>;
  tables: Array<{
    id: string;
    title: string;
    role: string;
    members: number;
    joinedAt: string;
  }>;
  sessions: {
    total: number;
    items: Array<{
      id: string;
      title: string;
      startsAt: string;
      status: string;
      tableId: string;
      tableTitle: string;
      gameMaster: boolean;
      /// Sa reponse a la convocation, nulle tant qu'il n'a rien dit.
      attendance: string | null;
    }>;
  };
  investigators: Array<{
    id: string;
    name: string;
    occupation: string | null;
    systemId: string;
    updatedAt: string;
  }>;
  assets: Array<{ itemId: string; title: string; source: string; acquiredAt: string }>;
  reports: Array<{
    id: string;
    status: string;
    contentType: string;
    reason: string;
    resolution: string | null;
    createdAt: string;
  }>;
}

/// Les seances montrees sur la fiche. Un MJ assidu en a des centaines, et
/// la fiche sert a juger un comportement recent, pas a archiver.
const SESSIONS_SHOWN = 30;

const GROWTH_DAYS = 30;

/// Une mesure encore active.
///
/// Une suspension datee expire d'elle-meme, sans que rien ne la balaie :
/// `suspendedAt` reste pose apres l'echeance. Filtrer sur sa seule presence
/// remplirait donc la liste de comptes deja revenus, et c'est exactement ce
/// qu'on ne veut pas montrer a quelqu'un qui cherche qui est encore dehors.
const activeSuspension = (at: Date): Prisma.UserWhereInput => ({
  suspendedAt: { not: null },
  OR: [{ suspendedUntil: null }, { suspendedUntil: { gt: at } }],
});

export class AdminUserService {
  constructor(private readonly prisma: PrismaClient) {}

  /// Les comptes, les derniers inscrits d'abord.
  ///
  /// Avec `suspended`, l'ordre change parce que la question change : **les
  /// suspensions indefinies d'abord**, seules a attendre une decision
  /// humaine — personne ne les reverra jamais si cet ecran ne les montre
  /// pas — puis les datees, par echeance la plus proche.
  async list(query: ListUsersQuery, at: Date = new Date()): Promise<AdminUserPage> {
    const search = query.q?.trim();
    const where: Prisma.UserWhereInput = {
      AND: [
        search
          ? {
              OR: [
                { displayName: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {},
        query.suspended ? activeSuspension(at) : {},
      ],
    };

    const orderBy: Prisma.UserOrderByWithRelationInput[] = query.suspended
      ? [{ suspendedUntil: { sort: 'asc', nulls: 'first' } }, { suspendedAt: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'asc' }];

    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          _count: { select: { reportsAbout: { where: { status: 'open' } } } },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      limit: query.limit,
      items: users.map((user) => ({
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: user.createdAt.toISOString(),
        suspended: isSuspended(user, at),
        suspendedAt: user.suspendedAt?.toISOString() ?? null,
        suspendedUntil: user.suspendedUntil?.toISOString() ?? null,
        suspensionReason: user.suspensionReason,
        openReports: user._count.reportsAbout,
      })),
    };
  }

  /// Le nombre de comptes sur les trente derniers jours, jour par jour.
  ///
  /// Les jours sont ceux de Paris : un inscrit de 0 h 30 compte pour le jour
  /// qui commence, pas pour la veille comme en UTC. Un compte ferme sort de
  /// la courbe **retroactivement** — il n'y a pas d'historique, seulement
  /// les dates d'inscription des comptes qui existent encore.
  async growth(): Promise<UserGrowth> {
    const rows = await this.prisma.$queryRaw<Array<{ day: string; added: number; total: number }>>`
      WITH days AS (
        SELECT generate_series(
          (now() AT TIME ZONE 'Europe/Paris')::date - ${GROWTH_DAYS - 1}::int,
          (now() AT TIME ZONE 'Europe/Paris')::date,
          interval '1 day'
        )::date AS day
      ),
      signups AS (
        SELECT (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Paris')::date AS day
        FROM users
      )
      SELECT
        to_char(days.day, 'YYYY-MM-DD') AS day,
        (SELECT count(*) FROM signups WHERE signups.day = days.day)::int AS added,
        (SELECT count(*) FROM signups WHERE signups.day <= days.day)::int AS total
      FROM days
      ORDER BY days.day
    `;

    const days = rows.map((row) => ({ date: row.day, added: row.added, total: row.total }));
    return {
      days,
      total: days.at(-1)?.total ?? 0,
      added: days.reduce((sum, day) => sum + day.added, 0),
    };
  }

  async detail(id: string): Promise<AdminUserDetail> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        _count: { select: { ownedTables: true, characters: true } },
      },
    });

    if (!user) {
      throw notFound('Compte introuvable');
    }

    const openReports = await this.prisma.report.count({
      where: { reportedUserId: id, status: 'open' },
    });

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      createdAt: user.createdAt.toISOString(),
      suspended: isSuspended(user),
      suspendedAt: user.suspendedAt?.toISOString() ?? null,
      suspendedUntil: user.suspendedUntil?.toISOString() ?? null,
      suspensionReason: user.suspensionReason,
      ownedTables: user._count.ownedTables,
      characters: user._count.characters,
      openReports,
    };
  }

  /// La fiche complete : ce qu'il possede, ou il joue, et ce qu'on lui
  /// reproche. Les seances sont celles des tables dont il est membre,
  /// qu'il y ait repondu ou non.
  async file(id: string): Promise<AdminUserFile> {
    const detail = await this.detail(id);

    const sessionsWhere: Prisma.GameSessionWhereInput = {
      table: { members: { some: { userId: id } } },
    };

    const [scenarios, memberships, sessionTotal, sessions, investigators, assets, reports] =
      await this.prisma.$transaction([
        this.prisma.scenarioOwnership.findMany({
          where: { userId: id },
          orderBy: { grantedAt: 'desc' },
          include: { scenario: { select: { title: true } } },
        }),
        this.prisma.tableMember.findMany({
          where: { userId: id },
          orderBy: { joinedAt: 'desc' },
          include: {
            table: { select: { title: true, _count: { select: { members: true } } } },
          },
        }),
        this.prisma.gameSession.count({ where: sessionsWhere }),
        this.prisma.gameSession.findMany({
          where: sessionsWhere,
          orderBy: { startsAt: 'desc' },
          take: SESSIONS_SHOWN,
          include: {
            table: { select: { title: true, ownerId: true } },
            attendances: { where: { userId: id }, select: { status: true } },
          },
        }),
        this.prisma.character.findMany({
          where: { userId: id, deletedAt: null },
          orderBy: { updatedAt: 'desc' },
        }),
        this.prisma.shopItemOwnership.findMany({
          where: { userId: id, item: { type: 'asset' } },
          orderBy: { acquiredAt: 'desc' },
          include: { item: { select: { title: true } } },
        }),
        this.prisma.report.findMany({
          where: { reportedUserId: id },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    return {
      ...detail,
      scenarios: scenarios.map((ownership) => ({
        id: ownership.scenarioId,
        title: ownership.scenario.title,
        source: ownership.source,
        grantedAt: ownership.grantedAt.toISOString(),
      })),
      tables: memberships.map((membership) => ({
        id: membership.tableId,
        title: membership.table.title,
        role: membership.role,
        members: membership.table._count.members,
        joinedAt: membership.joinedAt.toISOString(),
      })),
      sessions: {
        total: sessionTotal,
        items: sessions.map((session) => ({
          id: session.id,
          title: session.title,
          startsAt: session.startsAt.toISOString(),
          status: session.status,
          tableId: session.tableId,
          tableTitle: session.table.title,
          gameMaster: session.table.ownerId === id,
          attendance: session.attendances[0]?.status ?? null,
        })),
      },
      investigators: investigators.map((character) => ({
        id: character.id,
        name: character.name,
        occupation: character.occupation,
        systemId: character.systemId,
        updatedAt: character.updatedAt.toISOString(),
      })),
      assets: assets.map((ownership) => ({
        itemId: ownership.itemId,
        title: ownership.item.title,
        source: ownership.source,
        acquiredAt: ownership.acquiredAt.toISOString(),
      })),
      reports: reports.map((report) => ({
        id: report.id,
        status: report.status,
        contentType: report.contentType,
        reason: report.reason,
        resolution: report.resolution,
        createdAt: report.createdAt.toISOString(),
      })),
    };
  }

  /// Suspendre plutot que supprimer.
  ///
  /// Fermer est irreversible et emporte les tables que le compte animait : la
  /// bonne reponse a quelqu'un qui n'a rien a faire la, une reponse
  /// disproportionnee a un titre de seance grossier.
  async suspend(
    id: string,
    adminId: string,
    input: SuspendUserInput,
    at: Date = new Date(),
  ): Promise<AdminUserDetail> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw notFound('Compte introuvable');
    }

    const until = input.until === undefined ? null : new Date(input.until);
    if (until !== null && until <= at) {
      throw badRequest('Une suspension qui expire dans le passe ne suspend rien.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { suspendedAt: at, suspendedUntil: until, suspensionReason: input.reason },
      });

      // Les jetons de rafraichissement partent avec : sans cela, la session en
      // cours vivrait ses trente jours. Le controle a la connexion et au
      // rafraichissement reste necessaire, pour le jeton emis entre-temps.
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: at },
      });

      await recordAudit(tx, {
        adminId,
        action: 'user.suspend',
        targetType: 'user',
        targetId: id,
        details: { until: until?.toISOString() ?? null },
      });
    });

    return this.detail(id);
  }

  async lift(id: string, adminId: string): Promise<AdminUserDetail> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw notFound('Compte introuvable');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { suspendedAt: null, suspendedUntil: null, suspensionReason: null },
      });

      await recordAudit(tx, {
        adminId,
        action: 'user.unsuspend',
        targetType: 'user',
        targetId: id,
      });
    });

    return this.detail(id);
  }

  /// Le meme `user.delete` que `DELETE /auth/me`, et les memes cascades — y
  /// compris les tables que le compte animait, `GameTable.ownerId` etant en
  /// cascade et une table sans MJ etant une salle morte.
  ///
  /// C'est le seul endroit du produit ou un tiers detruit les donnees de
  /// quelqu'un. La ligne d'audit est ecrite **avant** la suppression, et hors
  /// de sa transaction : `admin_audit_log` ne pointe pas vers `users`, mais
  /// une trace qui disparaitrait avec ce qu'elle trace ne vaudrait rien.
  async remove(id: string, adminId: string, input: DeleteUserInput): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { _count: { select: { ownedTables: true } } },
    });

    if (!user) {
      throw notFound('Compte introuvable');
    }

    // Un compte Apple peut n'avoir aucune adresse : c'est alors son
    // identifiant qu'on recopie.
    const expected = user.email ?? user.id;
    if (input.confirmEmail.trim().toLowerCase() !== expected.toLowerCase()) {
      throw badRequest("L'adresse de confirmation ne correspond pas a ce compte.");
    }

    await recordAudit(this.prisma, {
      adminId,
      action: 'user.delete',
      targetType: 'user',
      targetId: id,
      details: { email: user.email, ownedTables: user._count.ownedTables },
    });

    await this.prisma.user.delete({ where: { id } });
  }
}
