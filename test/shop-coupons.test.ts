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

let context: TestContext;
let admin: FastifyInstance;
let adminHeader: { authorization: string };

beforeEach(async () => {
  await resetDatabase();
  context = await createTestApp();
  admin = await createAdminTestApp();
  const account = await seedAdmin();
  const signedIn = await admin.inject({
    method: 'POST',
    url: '/admin/auth/session',
    payload: { login: account.login, password: account.password, totp: totpFor(account) },
  });
  adminHeader = { authorization: `Bearer ${signedIn.json().token}` };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const inAWeek = () => new Date(Date.now() + 7 * 24 * 3600e3);

/// A priced token that is no longer on sale: neither stops a coupon.
async function pricedToken() {
  return prisma.shopItem.create({
    data: {
      title: 'Le gardien',
      type: 'asset',
      description: '',
      priceCents: 499,
      imageKey: 'asset',
      assetKey: 'gardien',
      available: false,
    },
  });
}

async function scenario(title = 'Le Phare de Kerloc’h') {
  return prisma.scenario.create({
    data: {
      title,
      description: 'Un gardien disparaît.',
      context: 'Kerloc’h, 1924.',
      minRecommendedPlayers: 2,
      maxRecommendedPlayers: 5,
      averageDurationMinutes: 180,
      rundownMarkdown: '## Mise en place',
    },
  });
}

async function coupon(
  itemId: string,
  options: { code?: string; maxUses?: number; expiresAt?: Date; active?: boolean } = {},
) {
  return prisma.shopCoupon.create({
    data: {
      code: options.code ?? 'NOEL2026',
      itemId,
      maxUses: options.maxUses ?? 10,
      expiresAt: options.expiresAt ?? inAWeek(),
      active: options.active ?? true,
    },
  });
}

function redeem(authHeader: { authorization: string }, code: string) {
  return context.app.inject({
    method: 'POST',
    url: '/api/v1/shop/coupons/redeem',
    headers: authHeader,
    payload: { code },
  });
}

describe('redeeming a coupon', () => {
  it('requires a signed-in caller', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/shop/coupons/redeem',
      payload: { code: 'NOEL2026' },
    });

    expect(response.statusCode).toBe(401);
  });

  it('hands over a priced, withdrawn article and spends one use', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id);
    const { authHeader, userId } = await signIn(context, 'google-player');

    // Typed the way a player copies it from a message.
    const response = await redeem(authHeader, '  noel 2026 ');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      alreadyOwned: false,
      item: { id: token.id, owned: true },
    });
    const ownership = await prisma.shopItemOwnership.findUniqueOrThrow({
      where: { userId_itemId: { userId, itemId: token.id } },
    });
    expect(ownership.source).toBe('coupon');
    const after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(1);
  });

  it('opens a scenario to its reader', async () => {
    const adventure = await scenario();
    const item = await prisma.shopItem.create({
      data: {
        title: adventure.title,
        type: 'scenario',
        description: '',
        priceCents: 999,
        imageKey: 'scenario',
        scenarioId: adventure.id,
      },
    });
    await coupon(item.id);
    const { authHeader, userId } = await signIn(context, 'google-player');

    expect((await redeem(authHeader, 'NOEL2026')).statusCode).toBe(200);

    const ownership = await prisma.scenarioOwnership.findUnique({
      where: { userId_scenarioId: { userId, scenarioId: adventure.id } },
    });
    expect(ownership).not.toBeNull();
  });

  it('gives everything a bundle holds', async () => {
    const token = await pricedToken();
    const adventure = await scenario();
    const bundle = await prisma.shopItem.create({
      data: {
        title: 'Le coffret',
        type: 'bundle',
        description: '',
        priceCents: 1999,
        imageKey: 'bundle',
        bundleEntries: {
          create: [
            { assetItemId: token.id, sortOrder: 0 },
            { scenarioId: adventure.id, sortOrder: 1 },
          ],
        },
      },
    });
    await coupon(bundle.id);
    const { authHeader, userId } = await signIn(context, 'google-player');

    const response = await redeem(authHeader, 'NOEL2026');

    expect(response.statusCode).toBe(200);
    expect(response.json().item.contents).toEqual([
      expect.objectContaining({ kind: 'asset', owned: true }),
      expect.objectContaining({ kind: 'scenario', owned: true }),
    ]);
    const owned = await prisma.shopItemOwnership.findMany({ where: { userId } });
    expect(owned.map((row) => row.itemId).sort()).toEqual([bundle.id, token.id].sort());
  });

  it('refuses a code nobody created', async () => {
    const { authHeader } = await signIn(context, 'google-player');

    const response = await redeem(authHeader, 'INCONNU');

    expect(response.statusCode).toBe(404);
    expect(response.json().error.message).toBe('Ce code ne correspond à aucun coupon.');
  });

  it('refuses an expired coupon, and spends nothing', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id, { expiresAt: new Date(Date.now() - 1000) });
    const { authHeader, userId } = await signIn(context, 'google-player');

    const response = await redeem(authHeader, 'NOEL2026');

    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toBe('Ce coupon a expiré.');
    expect(await prisma.shopItemOwnership.count({ where: { userId } })).toBe(0);
    const after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(0);
  });

  it('refuses a coupon switched off in the backoffice', async () => {
    const token = await pricedToken();
    await coupon(token.id, { active: false });
    const { authHeader } = await signIn(context, 'google-player');

    const response = await redeem(authHeader, 'NOEL2026');

    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toBe('Ce coupon n’est plus valable.');
  });

  it('refuses once every use is spent', async () => {
    const token = await pricedToken();
    await coupon(token.id, { maxUses: 1 });
    const first = await signIn(context, 'google-first');
    const second = await signIn(context, 'google-second');

    expect((await redeem(first.authHeader, 'NOEL2026')).statusCode).toBe(200);
    const response = await redeem(second.authHeader, 'NOEL2026');

    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toBe(
      'Ce coupon a déjà été utilisé autant de fois que possible.',
    );
  });

  it('spends no use on an article already owned, nor on a replay', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id);
    const { authHeader, userId } = await signIn(context, 'google-player');
    await prisma.shopItemOwnership.create({ data: { userId, itemId: token.id } });

    const owned = await redeem(authHeader, 'NOEL2026');

    expect(owned.statusCode).toBe(200);
    expect(owned.json()).toMatchObject({ alreadyOwned: true, item: { id: token.id } });
    let after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(0);

    // Owned through the coupon itself this time: typing it again is the same.
    const other = await signIn(context, 'google-other');
    expect((await redeem(other.authHeader, 'NOEL2026')).json().alreadyOwned).toBe(false);
    expect((await redeem(other.authHeader, 'NOEL2026')).json().alreadyOwned).toBe(true);
    after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(1);
  });

  it('lets only one of two players take the last use at once', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id, { maxUses: 1 });
    const first = await signIn(context, 'google-first');
    const second = await signIn(context, 'google-second');

    const responses = await Promise.all([
      redeem(first.authHeader, 'NOEL2026'),
      redeem(second.authHeader, 'NOEL2026'),
    ]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    const after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(1);
    expect(await prisma.shopItemOwnership.count({ where: { itemId: token.id } })).toBe(1);
  });

  it('spends one use when the same account sends the code twice at once', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id);
    const { authHeader } = await signIn(context, 'google-player');

    const responses = await Promise.all([
      redeem(authHeader, 'NOEL2026'),
      redeem(authHeader, 'NOEL2026'),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    const after = await prisma.shopCoupon.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.usedCount).toBe(1);
  });

  it('slows down whoever tries codes one after the other', async () => {
    const { authHeader } = await signIn(context, 'google-player');

    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await redeem(authHeader, `ESSAI${attempt}`)).statusCode).toBe(404);
    }
    const response = await redeem(authHeader, 'ESSAI10');

    expect(response.statusCode).toBe(429);
    expect(response.json().error.message).toBe(
      'Trop d’essais d’affilée : réessaie dans quelques minutes.',
    );
  });
});

describe('coupons in the backoffice', () => {
  const create = (body: Record<string, unknown>) =>
    admin.inject({ method: 'POST', url: '/admin/coupons', headers: adminHeader, payload: body });

  it('is closed to whoever is not signed in', async () => {
    const response = await admin.inject({ method: 'GET', url: '/admin/coupons' });

    expect(response.statusCode).toBe(401);
  });

  it('offers every article, withdrawn ones included', async () => {
    const token = await pricedToken();

    const response = await admin.inject({
      method: 'GET',
      url: '/admin/coupons/articles',
      headers: adminHeader,
    });

    expect(response.json()).toEqual([
      { id: token.id, title: 'Le gardien', type: 'asset', available: false },
    ]);
  });

  it('creates a coupon a player can then redeem, without logging its code', async () => {
    const token = await pricedToken();
    const expiresAt = inAWeek().toISOString();

    const response = await create({ code: 'noel-2026', itemId: token.id, expiresAt, maxUses: 3 });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      code: 'NOEL-2026',
      item: { id: token.id, title: 'Le gardien', type: 'asset' },
      expiresAt,
      maxUses: 3,
      usedCount: 0,
      active: true,
    });

    const { authHeader } = await signIn(context, 'google-player');
    expect((await redeem(authHeader, 'Noel-2026')).statusCode).toBe(200);

    const listed = await admin.inject({ method: 'GET', url: '/admin/coupons', headers: adminHeader });
    expect(listed.json()[0].usedCount).toBe(1);

    const audit = await prisma.adminAuditEntry.findFirstOrThrow({
      where: { action: 'coupon.create' },
    });
    expect(audit.details).not.toContain('NOEL');
  });

  it('refuses a code already taken, malformed, or a date already past', async () => {
    const token = await pricedToken();
    await coupon(token.id);
    const base = { itemId: token.id, expiresAt: inAWeek().toISOString(), maxUses: 1 };

    const taken = await create({ ...base, code: 'noel2026' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.message).toBe('Ce code est déjà pris par un autre coupon');

    expect((await create({ ...base, code: 'NO' })).statusCode).toBe(400);
    expect((await create({ ...base, code: 'NOËL2026' })).statusCode).toBe(400);

    const past = await create({
      ...base,
      code: 'PASSE',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(past.statusCode).toBe(400);
    expect(past.json().error.message).toBe('La date limite est déjà passée');

    const unknown = await create({ ...base, code: 'FANTOME', itemId: crypto.randomUUID() });
    expect(unknown.statusCode).toBe(400);
  });

  it('switches a coupon off, and keeps its cap above what was spent', async () => {
    const token = await pricedToken();
    const created = await coupon(token.id, { maxUses: 5 });
    await prisma.shopCoupon.update({ where: { id: created.id }, data: { usedCount: 2 } });
    const update = (body: Record<string, unknown>) =>
      admin.inject({
        method: 'PATCH',
        url: `/admin/coupons/${created.id}`,
        headers: adminHeader,
        payload: body,
      });

    const tooLow = await update({ maxUses: 1 });
    expect(tooLow.statusCode).toBe(400);

    const off = await update({ active: false, maxUses: 2 });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ active: false, maxUses: 2, usedCount: 2 });

    const { authHeader } = await signIn(context, 'google-player');
    expect((await redeem(authHeader, 'NOEL2026')).statusCode).toBe(409);
    expect(await prisma.adminAuditEntry.count({ where: { action: 'coupon.update' } })).toBe(1);
  });
});
