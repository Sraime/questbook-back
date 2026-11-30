import type { FastifyInstance } from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createAdminTestApp,
  createTestApp,
  prisma,
  resetDatabase,
  seedAdmin,
  signIn,
  totpFor,
  type TestContext,
} from './helpers/test-app.js';
import { createTable } from './helpers/tables.js';

let product: TestContext;
let admin: FastifyInstance;
let authHeader: { authorization: string };

beforeEach(async () => {
  await resetDatabase();
  product = await createTestApp();
  admin = await createAdminTestApp();
  const account = await seedAdmin();

  const signedIn = await admin.inject({
    method: 'POST',
    url: '/admin/auth/session',
    payload: { login: account.login, password: account.password, totp: totpFor(account) },
  });
  authHeader = { authorization: `Bearer ${signedIn.json().token}` };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const get = (url: string) => admin.inject({ method: 'GET', url, headers: authHeader });

async function player(sub: string, displayName: string, email: string) {
  const user = await signIn(product, sub);
  await prisma.user.update({ where: { id: user.userId }, data: { displayName, email } });
  return user;
}

describe('the list of accounts', () => {
  it('finds an account by its name or its address, whatever the case', async () => {
    const marie = await player('marie', 'Marie Curieuse', 'marie@example.com');
    const paul = await player('paul', 'Paul', 'paul.dupont@example.com');
    await player('autre', 'Autre', 'autre@example.com');

    const byName = (await get('/admin/users?q=curieuse')).json();
    expect(byName.items.map((u: { id: string }) => u.id)).toEqual([marie.userId]);

    const byAddress = (await get('/admin/users?q=DUPONT')).json();
    expect(byAddress.items.map((u: { id: string }) => u.id)).toEqual([paul.userId]);
  });

  it('pages through the newest first, and says how many there are in all', async () => {
    for (const [index, sub] of ['a', 'b', 'c'].entries()) {
      const user = await signIn(product, sub);
      await prisma.user.update({
        where: { id: user.userId },
        data: { createdAt: new Date(Date.UTC(2026, 10, 1 + index)), displayName: sub },
      });
    }

    const first = (await get('/admin/users?limit=2')).json();
    const second = (await get('/admin/users?limit=2&page=2')).json();

    expect(first.total).toBe(3);
    expect(first.items.map((u: { displayName: string }) => u.displayName)).toEqual(['c', 'b']);
    expect(second.items.map((u: { displayName: string }) => u.displayName)).toEqual(['a']);
  });

  it('says which accounts have open reports against them', async () => {
    const target = await player('cible', 'Cible', 'cible@example.com');
    const reporter = await player('temoin', 'Temoin', 'temoin@example.com');
    await prisma.report.create({
      data: {
        reporterId: reporter.userId,
        reportedUserId: target.userId,
        contentType: 'user',
        contentId: target.userId,
        snapshot: '{}',
        reason: 'Insultes.',
      },
    });

    const listed = (await get('/admin/users?q=cible')).json();

    expect(listed.items[0]).toMatchObject({ openReports: 1, suspended: false });
  });

  it('is closed to anyone without a session', async () => {
    const anonymous = await admin.inject({ method: 'GET', url: '/admin/users' });

    expect(anonymous.statusCode).toBe(401);
  });
});

describe('the growth of the player base', () => {
  it('counts the last thirty days, each with its sign-ups and its running total', async () => {
    const old = await signIn(product, 'ancien');
    await prisma.user.update({
      where: { id: old.userId },
      data: { createdAt: new Date(Date.now() - 90 * 86_400_000) },
    });
    await signIn(product, 'nouveau');
    await signIn(product, 'nouvelle');

    const growth = (await get('/admin/users/growth')).json();

    expect(growth.days).toHaveLength(30);
    expect(growth).toMatchObject({ total: 3, added: 2 });
    // L'ancien compte est la des le premier jour, les deux neufs le dernier.
    expect(growth.days[0]).toMatchObject({ total: 1 });
    expect(growth.days.at(-1)).toMatchObject({ added: 2, total: 3 });
  });
});

describe('the file of an account', () => {
  it('shows what it owns, where it plays, and what it is reproached for', async () => {
    const gm = await player('mj', 'MJ', 'mj@example.com');
    const reporter = await player('temoin', 'Temoin', 'temoin@example.com');
    const table = await createTable(product, gm, 'La Table');

    await prisma.gameSession.create({
      data: {
        id: 'premiere-seance',
        seriesId: 'premiere-seance',
        tableId: table.id,
        title: 'Premiere seance',
        startsAt: new Date(),
        location: 'Chez moi',
      },
    });
    await prisma.character.create({
      data: {
        id: 'perso-1',
        userId: gm.userId,
        systemId: 'call_of_cthulhu_classique',
        name: 'Ernest',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    await prisma.character.create({
      data: {
        id: 'perso-efface',
        userId: gm.userId,
        systemId: 'call_of_cthulhu_classique',
        name: 'Efface',
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: new Date(),
      },
    });
    const item = await prisma.shopItem.create({
      data: { title: 'Goule', type: 'asset', description: '', imageKey: 'x', assetKey: 'goule' },
    });
    await prisma.shopItemOwnership.create({ data: { userId: gm.userId, itemId: item.id } });
    await prisma.report.create({
      data: {
        reporterId: reporter.userId,
        reportedUserId: gm.userId,
        contentType: 'table',
        contentId: table.id,
        snapshot: '{}',
        reason: 'Titre grossier.',
      },
    });

    const response = await get(`/admin/users/${gm.userId}/file`);

    expect(response.statusCode).toBe(200);
    const file = response.json();
    expect(file.tables).toEqual([
      expect.objectContaining({ title: 'La Table', role: 'gm', members: 1 }),
    ]);
    expect(file.sessions).toMatchObject({
      total: 1,
      items: [{ title: 'Premiere seance', tableTitle: 'La Table', gameMaster: true }],
    });
    // Un investigateur efface n'est plus le sien.
    expect(file.investigators.map((c: { name: string }) => c.name)).toEqual(['Ernest']);
    expect(file.assets).toEqual([expect.objectContaining({ title: 'Goule' })]);
    expect(file.reports).toEqual([
      expect.objectContaining({ reason: 'Titre grossier.', status: 'open' }),
    ]);
    expect(file.openReports).toBe(1);
  });

  it('answers 404 for an account that does not exist', async () => {
    const response = await get('/admin/users/00000000-0000-4000-8000-000000000000/file');

    expect(response.statusCode).toBe(404);
  });
});
