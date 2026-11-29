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
  type SignedInUser,
  type TestContext,
} from './helpers/test-app.js';

let context: TestContext;
let user: SignedInUser;

beforeEach(async () => {
  await resetDatabase();
  context = await createTestApp();
  user = await signIn(context);
});

afterAll(async () => {
  await prisma.$disconnect();
});

let order = 0;

function insertItem(options: {
  title: string;
  type?: string;
  assetKey?: string | null;
  scenarioId?: string;
  pinned?: boolean;
  available?: boolean;
}) {
  order += 1;
  return prisma.shopItem.create({
    data: {
      title: options.title,
      type: options.type ?? 'asset',
      description: '',
      priceCents: 0,
      imageKey: 'logo_mark',
      assetKey: options.assetKey === undefined ? `key_${order}` : options.assetKey,
      scenarioId: options.scenarioId ?? null,
      pinned: options.pinned ?? false,
      available: options.available ?? true,
      sortOrder: order,
    },
  });
}

function insertMap(key: string) {
  return prisma.asset.create({
    data: {
      key,
      name: key,
      kind: 'map',
      image: Buffer.from('png-bytes'),
      imageType: 'image/png',
      imageHash: `hash-${key}`,
      width: 800,
      height: 600,
    },
  });
}

function insertScenario(title = 'Le Phare de Kerloc’h') {
  return prisma.scenario.create({
    data: {
      title,
      description: 'Un gardien disparait sur la cote.',
      context: 'Kerloc’h, 1924.',
      minRecommendedPlayers: 2,
      maxRecommendedPlayers: 5,
      averageDurationMinutes: 180,
      rundownMarkdown: '## Mise en place',
    },
  });
}

async function browse(query: string, header = user.authHeader) {
  const response = await context.app.inject({
    method: 'GET',
    url: `/api/v1/shop/catalogue${query}`,
    headers: header,
  });
  return response;
}

const titles = (body: { items: { title: string }[] }) => body.items.map((item) => item.title);

describe('browsing the shop', () => {
  it('requires a signed-in caller', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/v1/shop/catalogue' });

    expect(response.statusCode).toBe(401);
  });

  it('opens on what is pinned, whatever its kind', async () => {
    const scenario = await insertScenario();
    await insertItem({ title: 'Le Grand Ancien', pinned: true });
    await insertItem({ title: 'Une goule' });
    await insertItem({ title: 'Le Phare', type: 'scenario', assetKey: null, scenarioId: scenario.id, pinned: true });
    await insertItem({ title: 'Pack de depart', type: 'bundle', assetKey: null });

    const response = await browse('');

    expect(response.statusCode).toBe(200);
    expect(titles(response.json())).toEqual(['Le Grand Ancien', 'Le Phare']);
    expect(response.json().total).toBe(2);
    expect(response.json().nextOffset).toBeNull();
  });

  it('tells a map from a token by the kind of its hosted asset', async () => {
    await insertMap('carte_crypte');
    await insertItem({ title: 'La crypte', assetKey: 'carte_crypte' });
    await insertItem({ title: 'Une goule', assetKey: 'goule' });
    // Embedded in the app, with no hosted row: a token, never a map.
    await insertItem({ title: 'Le Grand Ancien', assetKey: 'grand_ancien' });
    await insertItem({ title: 'Pack de depart', type: 'bundle', assetKey: null });

    expect(titles((await browse('?category=map')).json())).toEqual(['La crypte']);
    expect(titles((await browse('?category=token')).json())).toEqual([
      'Une goule',
      'Le Grand Ancien',
    ]);
    expect(titles((await browse('?category=bundle')).json())).toEqual(['Pack de depart']);
  });

  it('searches a title regardless of case and accents', async () => {
    await insertItem({ title: 'La Clairière' });
    await insertItem({ title: 'Le Grand Ancien' });

    expect(titles((await browse('?category=token&q=CLAIRIERE')).json())).toEqual(['La Clairière']);
    expect(titles((await browse('?category=token&q=%20ancien%20')).json())).toEqual([
      'Le Grand Ancien',
    ]);
    expect((await browse('?category=token&q=vampire')).json()).toEqual({
      items: [],
      total: 0,
      nextOffset: null,
    });
  });

  it('ignores a search on the pinned shelf, which offers none', async () => {
    await insertItem({ title: 'Le Grand Ancien', pinned: true });

    expect(titles((await browse('?category=featured&q=goule')).json())).toEqual([
      'Le Grand Ancien',
    ]);
  });

  it('pages a shelf in catalogue order', async () => {
    for (const title of ['A', 'B', 'C', 'D', 'E']) {
      await insertItem({ title });
    }

    const first = (await browse('?category=token&limit=2')).json();
    expect(titles(first)).toEqual(['A', 'B']);
    expect(first.total).toBe(5);
    expect(first.nextOffset).toBe(2);

    const last = (await browse('?category=token&limit=2&offset=4')).json();
    expect(titles(last)).toEqual(['E']);
    expect(last.nextOffset).toBeNull();
  });

  it('hides a withdrawn article, unless the caller owns it', async () => {
    const owned = await insertItem({ title: 'Ancienne goule', available: false });
    await insertItem({ title: 'Ancien spectre', available: false });
    await prisma.shopItemOwnership.create({ data: { userId: user.userId, itemId: owned.id } });

    const body = (await browse('?category=token')).json();
    expect(titles(body)).toEqual(['Ancienne goule']);
    expect(body.items[0].owned).toBe(true);
  });

  it('counts a scenario received by gift as an article owned, even withdrawn', async () => {
    const gift = await insertScenario();
    await insertItem({ title: gift.title, type: 'scenario', assetKey: null, scenarioId: gift.id, available: false });
    const sold = await insertScenario('Le Dernier Train de Nuit');
    await insertItem({ title: sold.title, type: 'scenario', assetKey: null, scenarioId: sold.id });
    await prisma.scenarioOwnership.create({ data: { userId: user.userId, scenarioId: gift.id } });

    const body = (await browse('?category=scenario')).json();
    expect(body.items.map((item: { title: string; owned: boolean }) => [item.title, item.owned])).toEqual([
      [gift.title, true],
      [sold.title, false],
    ]);
  });

  it('refuses a category it does not know', async () => {
    expect((await browse('?category=potion')).statusCode).toBe(400);
    expect((await browse('?category=token&limit=500')).statusCode).toBe(400);
  });

  it('still lists everything on /items, which older apps read', async () => {
    await insertItem({ title: 'Le Grand Ancien', pinned: true });
    await insertItem({ title: 'Une goule' });

    const response = await context.app.inject({
      method: 'GET',
      url: '/api/v1/shop/items',
      headers: user.authHeader,
    });

    expect(response.json().items).toHaveLength(2);
  });
});

describe('pinning from the backoffice', () => {
  let admin: FastifyInstance;
  let adminHeader: { authorization: string };

  beforeEach(async () => {
    admin = await createAdminTestApp();
    const account = await seedAdmin();
    const signedIn = await admin.inject({
      method: 'POST',
      url: '/admin/auth/session',
      payload: { login: account.login, password: account.password, totp: totpFor(account) },
    });
    adminHeader = { authorization: `Bearer ${signedIn.json().token}` };
  });

  const patch = (url: string, payload: Record<string, unknown>) =>
    admin.inject({ method: 'PATCH', url, headers: adminHeader, payload });

  it('pins an asset, and the shop opens on it', async () => {
    const item = await insertItem({ title: 'Le Grand Ancien', assetKey: 'grand_ancien' });

    const response = await patch(`/admin/assets/${item.id}`, { pinned: true });

    expect(response.statusCode).toBe(200);
    expect(response.json().pinned).toBe(true);
    expect(titles((await browse('')).json())).toEqual(['Le Grand Ancien']);

    const audit = await prisma.adminAuditEntry.findFirst({ where: { action: 'asset.update' } });
    expect(JSON.parse(audit?.details ?? '{}')).toMatchObject({ pinned: true });
  });

  it('pins a bundle', async () => {
    const item = await insertItem({ title: 'Pack de depart', type: 'bundle', assetKey: null });

    const response = await patch(`/admin/bundles/${item.id}`, { pinned: true });

    expect(response.statusCode).toBe(200);
    expect(response.json().pinned).toBe(true);
    expect(titles((await browse('')).json())).toEqual(['Pack de depart']);
  });

  it('pins the articles selling a scenario without aging the scenario', async () => {
    const scenario = await insertScenario();
    await insertItem({ title: 'Le Phare', type: 'scenario', assetKey: null, scenarioId: scenario.id });
    const before = (await prisma.scenario.findUniqueOrThrow({ where: { id: scenario.id } })).updatedAt;

    const response = await patch(`/admin/scenarios/${scenario.id}`, { pinned: true });

    expect(response.statusCode).toBe(200);
    expect(response.json().pinned).toBe(true);
    expect(titles((await browse('')).json())).toEqual(['Le Phare']);
    // The date is what tells an app its downloaded copy is stale.
    const after = (await prisma.scenario.findUniqueOrThrow({ where: { id: scenario.id } })).updatedAt;
    expect(after).toEqual(before);

    expect((await patch(`/admin/scenarios/${scenario.id}`, { pinned: false })).json().pinned).toBe(
      false,
    );
    expect((await browse('')).json().items).toEqual([]);
  });

  it('takes an article off the front shelf when it is withdrawn', async () => {
    const item = await insertItem({ title: 'Le Grand Ancien', assetKey: 'grand_ancien', pinned: true });

    const response = await patch(`/admin/assets/${item.id}`, { available: false });

    expect(response.json()).toMatchObject({ available: false, pinned: false });
    expect((await browse('')).json().items).toEqual([]);
  });

  it('refuses to pin an article that is not on sale', async () => {
    const bundle = await insertItem({ title: 'Pack', type: 'bundle', assetKey: null, available: false });
    const scenario = await insertScenario();
    await insertItem({ title: scenario.title, type: 'scenario', assetKey: null, scenarioId: scenario.id, available: false });

    expect((await patch(`/admin/bundles/${bundle.id}`, { pinned: true })).statusCode).toBe(400);
    expect((await patch(`/admin/scenarios/${scenario.id}`, { pinned: true })).statusCode).toBe(400);
    expect(
      (await patch(`/admin/bundles/${bundle.id}`, { available: true, pinned: true })).json().pinned,
    ).toBe(true);
  });

  it('cannot hold a withdrawn article on the front shelf, whatever writes it', async () => {
    await expect(insertItem({ title: 'Goule', available: false, pinned: true })).rejects.toThrow();
  });

  it('gives back its article to a scenario that had none, when it is put on sale', async () => {
    const scenario = await insertScenario();

    const response = await patch(`/admin/scenarios/${scenario.id}`, { available: true, pinned: true });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ shopItems: 1, available: true, pinned: true });
    expect(titles((await browse('')).json())).toEqual([scenario.title]);
  });
});
