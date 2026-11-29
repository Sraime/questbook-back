import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditRetentionDays, housekeep } from '../src/lib/housekeeping.js';
import { createTestApp, prisma, resetDatabase, signIn, type TestContext } from './helpers/test-app.js';
import { createTable, invite, redeem } from './helpers/tables.js';

const DAY_MS = 24 * 60 * 60 * 1000;

let context: TestContext;

beforeEach(async () => {
  await resetDatabase();
  context = await createTestApp();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('housekeeping', () => {
  it('deletes audit lines older than a year, and only those', async () => {
    const now = new Date();
    await prisma.adminAuditEntry.createMany({
      data: [
        { action: 'login.failure', createdAt: new Date(now.getTime() - (auditRetentionDays + 1) * DAY_MS) },
        { action: 'login.failure', createdAt: new Date(now.getTime() - (auditRetentionDays - 1) * DAY_MS) },
      ],
    });

    const result = await housekeep(prisma, now);

    expect(result.auditEntriesDeleted).toBe(1);
    const left = await prisma.adminAuditEntry.findMany();
    expect(left).toHaveLength(1);
    expect(left[0].createdAt.getTime()).toBeGreaterThan(now.getTime() - auditRetentionDays * DAY_MS);
  });

  it('forgets the address of an invitation nobody answered in time', async () => {
    const gm = await signIn(context, 'gm');
    const player = await signIn(context, 'player');
    const table = await createTable(context, gm);
    const token = await invite(context, gm, table.id, player.email);
    await prisma.tableInvitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const result = await housekeep(prisma);

    expect(result.invitationsExpired).toBe(1);
    const row = await prisma.tableInvitation.findFirstOrThrow();
    expect(row.status).toBe('expired');
    expect(row.email).toBeNull();

    // Le lien dit toujours pourquoi il ne marche plus.
    const response = await redeem(context, player, token);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toBe('Cette invitation a expiré.');

    // Et le MJ ne la voit plus parmi celles qui attendent.
    const seen = await context.app.inject({
      method: 'GET',
      url: `/api/v1/tables/${table.id}`,
      headers: gm.authHeader,
    });
    expect(seen.json().pendingInvitations).toEqual([]);
  });

  it('leaves an invitation that is still open alone', async () => {
    const gm = await signIn(context, 'gm');
    const table = await createTable(context, gm);
    await invite(context, gm, table.id, 'ami@example.com');

    const result = await housekeep(prisma);

    expect(result.invitationsExpired).toBe(0);
    const row = await prisma.tableInvitation.findFirstOrThrow();
    expect(row.status).toBe('pending');
    expect(row.email).toBe('ami@example.com');
  });
});
