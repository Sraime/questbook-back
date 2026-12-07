/// Cree un compte de demonstration, ou change le mot de passe de celui qui
/// porte ce login.
///
/// Ces comptes servent aux relecteurs des stores, que Google empeche de se
/// connecter a un compte Google depuis leurs locaux. Aucune route ne les cree :
/// un joueur passe par Google ou Apple, et seul ce script, sur le serveur, en
/// ouvre un.
///
///   npx tsx src/admin/cli/create-demo.ts questbook-demo
///   npx tsx src/admin/cli/create-demo.ts questbook-demo --reset   # autre mot de passe
///
/// Le compte s'ouvre vide, comme celui d'un joueur qui arrive : il acceptera
/// les conditions d'utilisation et choisira son pseudo a sa premiere connexion.
import { existsSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../lib/password.js';
import { askHidden, closePrompt } from './prompt.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const MIN_PASSWORD_LENGTH = 12;

const prisma = new PrismaClient();

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const login = args.find((arg) => !arg.startsWith('--'))?.trim().toLowerCase();

  if (!login) {
    console.error('Usage: npx tsx src/admin/cli/create-demo.ts <login> [--reset]');
    process.exitCode = 1;
    return;
  }

  const existing = await prisma.demoAccount.findUnique({ where: { login } });

  if (existing && !reset) {
    console.error(
      `Le login "${login}" existe deja. Relancer avec --reset pour lui donner un nouveau mot de passe.`,
    );
    process.exitCode = 1;
    return;
  }

  console.log('');
  console.log(`Choisir un mot de passe, ${MIN_PASSWORD_LENGTH} caracteres au moins.`);
  console.log(
    process.stdin.isTTY
      ? 'La frappe reste invisible : ni caracteres, ni asterisques.'
      : "Ce terminal n'est pas un TTY : la frappe s'affichera en clair.",
  );
  console.log('');

  const password = await askHidden('Mot de passe : ');
  const confirmation = await askHidden('Confirmer     : ');

  if (password !== confirmation) {
    console.error('Les deux saisies different.');
    process.exitCode = 1;
    return;
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    console.error(`Au moins ${MIN_PASSWORD_LENGTH} caracteres.`);
    process.exitCode = 1;
    return;
  }

  const passwordHash = await hashPassword(password);

  if (existing) {
    // Changer le mot de passe ferme aussi les sessions ouvertes avec l'ancien.
    await prisma.$transaction([
      prisma.demoAccount.update({ where: { login }, data: { passwordHash } }),
      prisma.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  } else {
    await prisma.user.create({
      data: { demoAccount: { create: { login, passwordHash } } },
    });
  }

  console.log('');
  console.log(
    existing
      ? `Mot de passe du compte de demonstration "${login}" change.`
      : `Compte de demonstration "${login}" cree.`,
  );
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    closePrompt();
    return prisma.$disconnect();
  });
