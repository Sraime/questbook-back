import type { PrismaClient } from '@prisma/client';

/// Combien de temps le journal d'audit du backoffice se garde. La politique de
/// confidentialite annonce un an : changer ce nombre, c'est changer la page.
export const auditRetentionDays = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface HousekeepingResult {
  auditEntriesDeleted: number;
  invitationsExpired: number;
}

/// Ce que la politique de confidentialite promet d'effacer avec le temps, et
/// que rien d'autre n'efface : aucune requete ne passe sur une invitation
/// oubliee, ni sur une ligne d'audit vieille d'un an.
///
/// - Une invitation expiree passe en `expired` et perd son adresse. Celles
///   qu'on accepte, decline ou retire la perdent deja a ce moment-la.
/// - Le journal d'audit ne garde qu'un an.
///
/// Idempotente : la relancer ne fait rien de plus.
export async function housekeep(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<HousekeepingResult> {
  const [audit, invitations] = await prisma.$transaction([
    prisma.adminAuditEntry.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - auditRetentionDays * DAY_MS) } },
    }),
    prisma.tableInvitation.updateMany({
      where: { status: 'pending', expiresAt: { lt: now } },
      data: { status: 'expired', email: null },
    }),
  ]);

  return { auditEntriesDeleted: audit.count, invitationsExpired: invitations.count };
}
