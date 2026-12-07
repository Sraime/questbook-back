import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/password.js';
import { createTestApp, prisma, resetDatabase, type TestContext } from './helpers/test-app.js';

describe('Demo accounts', () => {
  let context: TestContext;

  const LOGIN = 'questbook-demo';
  const PASSWORD = 'un-mot-de-passe-de-demo';

  beforeAll(async () => {
    context = await createTestApp();
  });

  afterAll(async () => {
    await context.app.close();
    await prisma.$disconnect();
  });

  beforeEach(resetDatabase);

  const seedDemo = async () =>
    prisma.user.create({
      data: {
        demoAccount: {
          create: { login: LOGIN, passwordHash: await hashPassword(PASSWORD) },
        },
      },
    });

  const signInWithDemo = (login: string, password: string) =>
    context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/demo',
      payload: { login, password },
    });

  it('signs in with the login and password an administrator created', async () => {
    const user = await seedDemo();

    const response = await signInWithDemo(LOGIN, PASSWORD);

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user.id).toBe(user.id);
    expect(body.user.email).toBeNull();
    // Comme un joueur qui arrive : les textes a accepter, le pseudo a choisir.
    expect(body.user.termsAcceptedAt).toBeNull();
    expect(body.user.needsDisplayName).toBe(true);

    const me = await context.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    expect(me.json().id).toBe(user.id);
  });

  it('ignores the case and the spaces around the login', async () => {
    await seedDemo();

    const response = await signInWithDemo('  QuestBook-Demo ', PASSWORD);
    expect(response.statusCode).toBe(200);
  });

  it('refuses a wrong password and an unknown login with the same answer', async () => {
    await seedDemo();

    const wrongPassword = await signInWithDemo(LOGIN, 'pas-le-bon-mot-de-passe');
    const unknownLogin = await signInWithDemo('personne', PASSWORD);

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownLogin.statusCode).toBe(401);
    expect(wrongPassword.json().error).toEqual(unknownLogin.json().error);
  });

  it('opens no account: there is nothing to sign up to', async () => {
    const response = await signInWithDemo('nouveau-venu', 'un-mot-de-passe-quelconque');

    expect(response.statusCode).toBe(401);
    expect(await prisma.user.count()).toBe(0);
  });

  it('keeps a suspended demo account out', async () => {
    const user = await seedDemo();
    await prisma.user.update({
      where: { id: user.id },
      data: { suspendedAt: new Date(), suspensionReason: 'Essai' },
    });

    const response = await signInWithDemo(LOGIN, PASSWORD);
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('erases the data of a deleted demo account but keeps the login usable', async () => {
    // Les stores font essayer la suppression du compte : le relecteur suivant
    // doit pouvoir se connecter quand meme.
    const before = await seedDemo();
    const session = (await signInWithDemo(LOGIN, PASSWORD)).json();

    const deleted = await context.app.inject({
      method: 'DELETE',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    expect(deleted.statusCode).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: before.id } })).toBeNull();

    const again = await signInWithDemo(LOGIN, PASSWORD);
    expect(again.statusCode).toBe(200);
    expect(again.json().user.id).not.toBe(before.id);
    expect(again.json().user.termsAcceptedAt).toBeNull();
  });

  it('bounds the password before hashing it', async () => {
    const response = await signInWithDemo(LOGIN, 'x'.repeat(10_000));
    expect(response.statusCode).toBe(400);
  });
});
