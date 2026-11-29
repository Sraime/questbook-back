import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  prisma,
  resetDatabase,
  signIn,
  type TestContext,
} from './helpers/test-app.js';
import { readFileSync } from 'node:fs';
import { legalVersions } from '../src/modules/auth/legal.js';

const months = [
  'janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre',
];

/// La date « en vigueur depuis le 22 septembre 2026 » d'une page, en
/// `2026-09-22`.
function pageVersion(file: string): string {
  const html = readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8');
  const match = html.match(/en vigueur depuis le (\d{1,2}) (\S+) (\d{4})/);
  if (!match) throw new Error(`${file} ne dit pas depuis quand il est en vigueur`);
  const [, day, month, year] = match;
  const index = months.indexOf(month.normalize('NFD').replace(/\p{M}/gu, ''));
  return `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/// Publier un texte, c'est changer sa page et sa version ensemble : une page
/// neuve sans version ne redemanderait rien a personne, une version neuve
/// sans page ferait accepter un texte qui n'existe pas.
describe('les versions publiees', () => {
  it('sont les dates que les pages affichent', () => {
    expect(pageVersion('conditions-utilisation.html')).toBe(legalVersions.terms);
    expect(pageVersion('confidentialite.html')).toBe(legalVersions.privacy);
  });
});

let context: TestContext;

beforeEach(async () => {
  await resetDatabase();
  context = await createTestApp();
});

afterAll(async () => {
  await prisma.$disconnect();
});

/// L'app barre son premier écran sur `termsAcceptedAt`. La date doit donc
/// voyager avec chaque reponse d'authentification, et non se demander à part.
describe('conditions d’utilisation', () => {
  it('un compte neuf n’a rien accepté', async () => {
    const me = await signIn(context, 'me');

    const response = await context.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: me.authHeader,
    });

    expect(response.json().termsAcceptedAt).toBeNull();
  });

  it('accepter se voit partout ensuite', async () => {
    const me = await signIn(context, 'me');

    const accepted = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
      headers: me.authHeader,
    });

    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().termsAcceptedAt).toEqual(expect.any(String));

    const me2 = await context.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: me.authHeader,
    });
    expect(me2.json().termsAcceptedAt).toBe(accepted.json().termsAcceptedAt);

    // Et au rafraichissement, sans quoi une app relancee redemanderait.
    const refreshed = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: me.refreshToken },
    });
    expect(refreshed.json().user.termsAcceptedAt).toBe(
      accepted.json().termsAcceptedAt,
    );
  });

  it('accepter deux fois ne déplace pas la date', async () => {
    const me = await signIn(context, 'me');

    const first = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
      headers: me.authHeader,
    });

    // Une app relancee deux fois sur un reseau capricieux ne doit pas
    // repousser le moment ou le compte a dit oui.
    const second = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
      headers: me.authHeader,
    });

    expect(second.statusCode).toBe(200);
    expect(second.json().termsAcceptedAt).toBe(first.json().termsAcceptedAt);
  });

  it('une nouvelle version rend l’accord caduc, et dit quel texte a changé', async () => {
    const me = await signIn(context, 'me');
    const first = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
      headers: me.authHeader,
    });
    expect(first.json().legalChanges).toEqual([]);

    // Ce que fait un deploiement qui publie une nouvelle politique : le
    // compte garde la version d'avant.
    await prisma.user.update({
      where: { id: me.userId },
      data: { privacyVersion: '2026-01-01' },
    });

    const me2 = await context.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: me.authHeader,
    });
    expect(me2.json()).toMatchObject({ termsAcceptedAt: null, legalChanges: ['privacy'] });

    const refreshed = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: me.refreshToken },
    });
    expect(refreshed.json().user.termsAcceptedAt).toBeNull();

    const again = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
      headers: me.authHeader,
    });
    expect(again.json()).toMatchObject({ legalChanges: [] });
    expect(again.json().termsAcceptedAt).not.toBe(first.json().termsAcceptedAt);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: me.userId } });
    expect([stored.termsVersion, stored.privacyVersion]).toEqual([
      legalVersions.terms,
      legalVersions.privacy,
    ]);
  });

  it('un compte neuf n’a rien vu changer : tout est neuf pour lui', async () => {
    const me = await signIn(context, 'me');

    const response = await context.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: me.authHeader,
    });

    expect(response.json().legalChanges).toEqual([]);
  });

  it('personne d’anonyme n’accepte pour un autre', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/v1/auth/terms',
    });

    expect(response.statusCode).toBe(401);
  });
});
