import type { PrismaClient, User } from '@prisma/client';
import { conflict, unauthorized } from '../../lib/errors.js';
import { DECOY_PASSWORD_HASH, verifyPassword } from '../../lib/password.js';
import { hashToken, randomToken } from '../../lib/tokens.js';
import { legalVersions, pendingLegal, type LegalDocument } from './legal.js';
import { requireNotSuspended } from './suspension.js';
import type { AppleVerifier } from './apple-verifier.js';
import type { GoogleVerifier } from './google-verifier.js';
import { grantStarterScenarios } from '../scenarios/scenario.service.js';

/// Lu par le joueur : l'app l'affiche tel quel sous le formulaire.
const DEMO_REJECTED = 'Identifiant ou mot de passe incorrect.';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface AuthResult extends AuthTokens {
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  /// Null for an Apple account that kept its address to itself.
  email: string | null;
  displayName: string | null;
  pictureUrl: string | null;

  /// Nul tant que le compte n'a pas accepté les versions en vigueur des
  /// conditions d'utilisation et de la politique de confidentialité.
  /// Voyage avec chaque réponse d'authentification — connexion, rafraîchisse-
  /// ment, `/me` — parce que l'app barre l'écran là-dessus : le lui faire
  /// demander à part ajouterait un appel là où il n'en faut aucun.
  ///
  /// Nul aussi quand un texte a changé depuis : c'est ce qui fait redemander
  /// leur accord aux apps déjà publiées, qui ne connaissent que ce champ.
  termsAcceptedAt: string | null;

  /// Les textes qui ont changé depuis le dernier accord du compte, pour que
  /// l'app dise ce qu'elle redemande. Vide pour un compte qui n'a encore
  /// rien accepté : rien n'a changé pour lui, tout est neuf.
  legalChanges: LegalDocument[];

  /// Vrai tant que le joueur n'a pas choisi son pseudo : l'app le lui demande
  /// juste apres son accord aux textes. Une app qui ne connait pas ce champ
  /// l'ignore, et le pseudo reste celui du fournisseur, comme avant.
  needsDisplayName: boolean;
}

/// Signs a short-lived access token. Injected rather than imported so the
/// service stays free of any Fastify dependency.
export type AccessTokenSigner = (payload: { sub: string }) => string;

export interface AuthServiceOptions {
  prisma: PrismaClient;
  google: GoogleVerifier;
  apple: AppleVerifier;
  signAccessToken: AccessTokenSigner;
  accessTokenTtl: string;
  refreshTokenTtlDays: number;
}

export const toPublicUser = (user: User): PublicUser => {
  const pending = pendingLegal(user);
  const accepted = pending.length === 0 ? user.termsAcceptedAt : null;
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    pictureUrl: user.pictureUrl,
    termsAcceptedAt: accepted?.toISOString() ?? null,
    legalChanges: user.termsAcceptedAt === null ? [] : pending,
    needsDisplayName: user.displayNameChosenAt === null,
  };
};

export class AuthService {
  constructor(private readonly options: AuthServiceOptions) {}

  /// Sign-up and sign-in are the same call: the first ID token for a Google
  /// account creates the user, later ones just refresh its profile.
  ///
  /// Everything is refreshed from Google except the display name. Google gives
  /// the first one, and from then on the pseudonym belongs to Questbook: a
  /// player who renamed themselves here would otherwise be silently renamed
  /// back at their next sign-in.
  async signInWithGoogle(idToken: string): Promise<AuthResult> {
    const identity = await this.options.google.verify(idToken);

    const user = await this.options.prisma.user.upsert({
      where: { googleSub: identity.sub },
      create: {
        googleSub: identity.sub,
        email: identity.email.trim().toLowerCase(),
        displayName: identity.displayName,
        pictureUrl: identity.pictureUrl,
        locale: identity.locale,
      },
      update: {
        email: identity.email.trim().toLowerCase(),
        pictureUrl: identity.pictureUrl,
        locale: identity.locale,
      },
    });

    // Avant tout le reste : se reconnecter ne doit pas contourner la mesure,
    // et un compte suspendu n'a ni invitation a reclamer ni scenario a
    // recevoir.
    requireNotSuspended(user);

    await this.claimInvitations(user.id, user.email);
    await grantStarterScenarios(this.options.prisma, user.id);

    const tokens = await this.issueTokens(user);
    return { ...tokens, user: toPublicUser(user) };
  }

  /// Même porte que `signInWithGoogle`, pour le fournisseur qu'Apple impose à
  /// toute app dont la seule connexion est un service tiers.
  ///
  /// Trois différences avec Google, et elles viennent toutes du jeton :
  ///
  /// - **Il ne porte ni nom ni photo.** Apple ne remet le nom qu'une fois, au
  ///   client, à la toute première autorisation. C'est donc lui qui le passe
  ///   ici, et on ne lui fait pas plus confiance qu'au renommage : le joueur
  ///   peut le changer ensuite, et c'est tout ce que ce champ vaut.
  /// - **L'adresse peut manquer**, si le compte a été autorisé sans la
  ///   partager. Le compte se crée quand même, sans adresse : une table se
  ///   rejoint par le code du lien d'invitation, pas par l'adresse à laquelle
  ///   il a été envoyé.
  /// - **Rien ne se rafraîchit aux connexions suivantes.** L'adresse d'un
  ///   relais privé est stable, et c'est la seule chose qu'Apple redonne.
  async signInWithApple(identityToken: string, displayName?: string): Promise<AuthResult> {
    const identity = await this.options.apple.verify(identityToken);

    const existing = await this.options.prisma.user.findUnique({
      where: { appleSub: identity.sub },
    });

    if (existing) {
      requireNotSuspended(existing);

      const tokens = await this.issueTokens(existing);
      return { ...tokens, user: toPublicUser(existing) };
    }

    if (identity.email && !identity.emailVerified) {
      throw unauthorized('Apple account email is not verified');
    }

    const email = identity.email ? identity.email.trim().toLowerCase() : null;
    const trimmedName = displayName?.trim();

    const user = await this.options.prisma.user
      .create({
        data: {
          appleSub: identity.sub,
          email,
          displayName: trimmedName && trimmedName.length > 0 ? trimmedName : null,
        },
      })
      .catch((cause: unknown) => {
        // Cette adresse a déjà un compte, créé par une connexion Google. Les
        // rapprocher demanderait de prouver que c'est le même humain, ce
        // qu'aucun des deux jetons ne dit ; le refus nommé laisse au moins le
        // joueur revenir par la porte qu'il connaît.
        if ((cause as { code?: string }).code === 'P2002') {
          throw conflict('This email already signs in to Questbook with Google');
        }
        throw cause;
      });

    await this.claimInvitations(user.id, user.email);
    await grantStarterScenarios(this.options.prisma, user.id);

    const tokens = await this.issueTokens(user);
    return { ...tokens, user: toPublicUser(user) };
  }

  /// La porte des relecteurs des stores : un login et un mot de passe crees
  /// par un administrateur, jamais par une route.
  ///
  /// Un seul message pour toutes les facons d'echouer, et le meme temps de
  /// reponse pour un login inconnu : le refus ne dit pas quel compte existe.
  /// Pas de verrouillage apres quelques echecs, contrairement au backoffice :
  /// le login est connu de quiconque lit la fiche du store, et verrouiller
  /// laisserait n'importe qui fermer la porte au relecteur. La limite de debit
  /// de la route et la longueur du mot de passe suffisent.
  async signInWithDemo(login: string, password: string): Promise<AuthResult> {
    const account = await this.options.prisma.demoAccount.findUnique({
      where: { login: login.trim().toLowerCase() },
      include: { user: true },
    });

    const valid = await verifyPassword(
      password,
      account?.passwordHash ?? DECOY_PASSWORD_HASH,
    );
    if (!account || !valid) {
      throw unauthorized(DEMO_REJECTED);
    }

    requireNotSuspended(account.user);
    await grantStarterScenarios(this.options.prisma, account.userId);

    const tokens = await this.issueTokens(account.user);
    return { ...tokens, user: toPublicUser(account.user) };
  }

  /// Rotates the refresh token: the presented one is revoked and a brand new
  /// pair is returned, so a stolen token is usable at most once.
  async refresh(refreshToken: string): Promise<AuthResult> {
    const stored = await this.options.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });

    if (!stored || stored.revokedAt !== null || stored.expiresAt <= new Date()) {
      throw unauthorized('Refresh token is invalid, expired or already used');
    }

    // Suspendre revoque les jetons du compte, mais un jeton emis entre-temps
    // ferait vivre la session trente jours de plus. Le controle est donc ici
    // aussi, et il precede la rotation : un compte suspendu ne repart pas avec
    // une paire fraiche.
    requireNotSuspended(stored.user);

    await this.options.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await this.issueTokens(stored.user);
    return { ...tokens, user: toPublicUser(stored.user) };
  }

  /// Idempotent on purpose: signing out with an already-dead token is a
  /// success from the client's point of view.
  async logout(refreshToken: string): Promise<void> {
    await this.options.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.options.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async findUser(userId: string): Promise<User | null> {
    return this.options.prisma.user.findUnique({ where: { id: userId } });
  }

  /// Erases the account and everything the database hangs off it: characters,
  /// memberships, answers, notifications, purchases, and the tables the user
  /// runs — with the sessions and memberships of the players who had joined
  /// them. Every relation to `User` cascades, so one delete is the whole of it.
  ///
  /// This destroys other people's data, which is deliberate: a table without
  /// its game master is a dead room, and there is no way to hand it over from
  /// here. The client is the one that must say so before calling.
  ///
  /// Idempotent: deleting an account that is already gone is a success.
  ///
  /// Un compte de demonstration renait vide sous le meme login. Les stores
  /// font essayer la suppression du compte : sans cela, le premier relecteur
  /// a le faire fermerait la porte au suivant.
  async deleteAccount(userId: string): Promise<void> {
    await this.options.prisma.$transaction(async (tx) => {
      const demo = await tx.demoAccount.findUnique({ where: { userId } });
      await tx.user.deleteMany({ where: { id: userId } });

      if (demo) {
        await tx.user.create({
          data: {
            demoAccount: {
              create: { login: demo.login, passwordHash: demo.passwordHash },
            },
          },
        });
      }
    });
  }

  /// Renames the account. The display name is the only thing a user may change
  /// about their profile: the email and the picture belong to Google.
  ///
  /// Also the answer to the question a new account is asked: keeping the
  /// name the provider gave is renaming to it, and it counts as a choice.
  async rename(userId: string, displayName: string): Promise<PublicUser> {
    const user = await this.options.prisma.user
      .update({
        where: { id: userId },
        data: { displayName, displayNameChosenAt: new Date() },
      })
      .catch(() => null);

    if (!user) {
      throw unauthorized('Account no longer exists');
    }
    return toPublicUser(user);
  }

  /// Enregistre l'acceptation des versions en vigueur des deux textes : ce
  /// sont celles que les liens de l'écran ouvraient.
  ///
  /// Idempotent, mais **sans réécrire la date** : ce qui compte est le moment
  /// où le compte a dit oui, et un second appel — l'app relancée deux fois
  /// sur un réseau capricieux — ne doit pas le déplacer. Seule une nouvelle
  /// version la déplace, puisqu'il y a alors un nouvel accord.
  async acceptTerms(userId: string): Promise<PublicUser> {
    const user = await this.options.prisma.user
      .findUnique({ where: { id: userId } })
      .catch(() => null);

    if (!user) {
      throw unauthorized('Account no longer exists');
    }
    if (user.termsAcceptedAt && pendingLegal(user).length === 0) return toPublicUser(user);

    return toPublicUser(
      await this.options.prisma.user.update({
        where: { id: userId },
        data: {
          termsAcceptedAt: new Date(),
          termsVersion: legalVersions.terms,
          privacyVersion: legalVersions.privacy,
        },
      }),
    );
  }

  /// Invitations sent to a mailbox before it had an account become visible
  /// the moment that address signs in.
  private async claimInvitations(userId: string, email: string | null): Promise<void> {
    if (email === null) return;

    await this.options.prisma.tableInvitation.updateMany({
      where: { email, invitedUserId: null, status: 'pending' },
      data: { invitedUserId: userId },
    });
  }

  private async issueTokens(user: User): Promise<AuthTokens> {
    const refreshToken = randomToken();
    const expiresAt = new Date(
      Date.now() + this.options.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    );

    await this.options.prisma.refreshToken.create({
      data: { tokenHash: hashToken(refreshToken), userId: user.id, expiresAt },
    });

    return {
      accessToken: this.options.signAccessToken({ sub: user.id }),
      refreshToken,
      expiresIn: this.options.accessTokenTtl,
    };
  }
}
