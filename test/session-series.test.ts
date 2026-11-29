import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  prisma,
  resetDatabase,
  signIn,
  type SignedInUser,
  type TestContext,
} from './helpers/test-app.js';
import { createTable, joinTable } from './helpers/tables.js';

let context: TestContext;

beforeEach(async () => {
  await resetDatabase();
  context = await createTestApp();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const past = '2026-01-10T19:00:00.000Z';
const future = '2099-01-10T19:00:00.000Z';

async function setup() {
  const gm = await signIn(context, 'gm');
  const alice = await signIn(context, 'alice');
  const table = await createTable(context, gm);
  await joinTable(context, gm, alice, table.id);

  const scenario = await prisma.scenario.create({
    data: {
      title: 'Le manoir Corbitt',
      description: 'Une maison hantee',
      context: 'Providence, 1923',
      minRecommendedPlayers: 2,
      maxRecommendedPlayers: 4,
      averageDurationMinutes: 180,
      rundownMarkdown: '# Deroule',
      clues: { create: [{ sortOrder: 0, title: 'Le journal', contentMarkdown: 'Page 12' }] },
    },
    include: { clues: true },
  });
  await prisma.scenarioOwnership.create({ data: { userId: gm.userId, scenarioId: scenario.id } });

  return { gm, alice, tableId: table.id as string, scenario };
}

const createSession = (
  as: SignedInUser,
  tableId: string,
  payload: Record<string, unknown>,
) =>
  context.app.inject({
    method: 'POST',
    url: `/api/v1/tables/${tableId}/sessions`,
    headers: as.authHeader,
    payload: { title: 'Soiree', location: 'Chez Robin', startsAt: past, ...payload },
  });

const call = (as: SignedInUser, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) =>
  context.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: as.authHeader,
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });

describe('a session that continues another', () => {
  it('starts its own series when it continues nothing', async () => {
    const { gm, tableId } = await setup();

    const created = await createSession(gm, tableId, {});

    expect(created.statusCode).toBe(201);
    expect(created.json().seriesId).toBe(created.json().id);
  });

  it('shares the npcs, clues, sharings and board of the series', async () => {
    const { gm, alice, tableId, scenario } = await setup();
    const first = (await createSession(gm, tableId, { scenarioId: scenario.id })).json();

    const npc = (await call(gm, 'POST', `/sessions/${first.id}/npcs`, { name: 'Corbitt' })).json();
    const clue = (
      await call(gm, 'POST', `/sessions/${first.id}/clues`, { title: 'Lettre', contentMarkdown: 'Fuis' })
    ).json();
    await call(gm, 'PUT', `/sessions/${first.id}/clues/${clue.id}/access`, { userIds: [alice.userId] });
    await call(gm, 'PUT', `/sessions/${first.id}/clues/${scenario.clues[0].id}/access`, {
      userIds: [alice.userId],
    });
    await call(gm, 'PUT', `/sessions/${first.id}/board`, { tokens: '[{"id":"a"}]', mapId: 'cave' });

    const next = await createSession(gm, tableId, { startsAt: future, continuesSessionId: first.id });
    expect(next.statusCode).toBe(201);
    const second = next.json();
    expect(second.seriesId).toBe(first.id);
    expect(second.scenarioId).toBe(scenario.id);

    const npcs = (await call(gm, 'GET', `/sessions/${second.id}/npcs`)).json().npcs;
    expect(npcs.map((each: { id: string }) => each.id)).toContain(npc.id);

    const mine = (await call(alice, 'GET', `/sessions/${second.id}/clues/mine`)).json().clues;
    expect(mine.map((each: { title: string }) => each.title).sort()).toEqual(['Le journal', 'Lettre']);

    const board = (await call(alice, 'GET', `/sessions/${second.id}/board`)).json();
    expect(board).toMatchObject({ sessionId: second.id, tokens: '[{"id":"a"}]', mapId: 'cave' });

    // Ce qui change sur la suite change sur la premiere, et inversement.
    await call(gm, 'PATCH', `/sessions/${second.id}/npcs/${npc.id}`, { name: 'Corbitt le vieux' });
    const fromFirst = (await call(gm, 'GET', `/sessions/${first.id}/npcs`)).json().npcs;
    expect(fromFirst.find((each: { id: string }) => each.id === npc.id).name).toBe('Corbitt le vieux');
  });

  it('joins the series of the session it continues, however far down', async () => {
    const { gm, tableId } = await setup();
    const first = (await createSession(gm, tableId, {})).json();
    const second = (await createSession(gm, tableId, { continuesSessionId: first.id })).json();

    const third = (await createSession(gm, tableId, { startsAt: future, continuesSessionId: second.id })).json();
    const branch = (await createSession(gm, tableId, { startsAt: future, continuesSessionId: first.id })).json();

    expect([second.seriesId, third.seriesId, branch.seriesId]).toEqual([first.id, first.id, first.id]);
  });

  it('changes the scenario of the whole series at once', async () => {
    const { gm, alice, tableId, scenario } = await setup();
    const first = (await createSession(gm, tableId, { scenarioId: scenario.id })).json();
    const second = (await createSession(gm, tableId, { startsAt: future, continuesSessionId: first.id })).json();
    await call(gm, 'PUT', `/sessions/${second.id}/clues/${scenario.clues[0].id}/access`, {
      userIds: [alice.userId],
    });

    const patched = await call(gm, 'PATCH', `/sessions/${second.id}`, { scenarioId: null });
    expect(patched.statusCode).toBe(200);

    const reread = await prisma.gameSession.findUniqueOrThrow({ where: { id: first.id } });
    expect(reread.scenarioId).toBeNull();
    expect(await prisma.scenarioClueAccess.count()).toBe(0);
  });

  it('refuses another scenario than the series plays', async () => {
    const { gm, tableId, scenario } = await setup();
    const first = (await createSession(gm, tableId, {})).json();

    const response = await createSession(gm, tableId, {
      continuesSessionId: first.id,
      scenarioId: scenario.id,
    });

    expect(response.statusCode).toBe(400);
  });

  it('only continues a session of the table that has taken place', async () => {
    const { gm, tableId } = await setup();
    const upcoming = (await createSession(gm, tableId, { startsAt: future })).json();
    const cancelled = (await createSession(gm, tableId, {})).json();
    await context.app.inject({
      method: 'DELETE',
      url: `/api/v1/sessions/${cancelled.id}`,
      headers: gm.authHeader,
    });
    const elsewhere = await createTable(context, gm);
    const foreign = (await createSession(gm, elsewhere.id, {})).json();

    expect((await createSession(gm, tableId, { continuesSessionId: upcoming.id })).statusCode).toBe(409);
    expect((await createSession(gm, tableId, { continuesSessionId: cancelled.id })).statusCode).toBe(409);
    expect((await createSession(gm, tableId, { continuesSessionId: foreign.id })).statusCode).toBe(404);
  });
});
