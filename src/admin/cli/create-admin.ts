/// Cree un compte du backoffice, ou reinitialise celui qui porte ce login.
///
/// Il n'y a pas de route d'inscription : un backoffice qui en ouvrirait une
/// donnerait a Internet le formulaire qu'on cherche justement a lui cacher.
/// Un compte se cree donc ici, sur le serveur, la main sur le clavier.
///
///   npx tsx scripts/create-admin.ts robin
///   npx tsx scripts/create-admin.ts robin --reset   # meme login, tout neuf
///
/// Le secret TOTP s'affiche une fois, sous la forme d'une URI `otpauth://` a
/// scanner. Il n'est pas reaffichable ensuite : la base n'en garde que de quoi
/// verifier un code, et le perdre veut dire relancer ce script avec `--reset`.
import { existsSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { toString } from 'qrcode';
import { hashPassword } from '../../lib/password.js';
import { generateTotpSecret, totpProvisioningUri } from '../../lib/totp.js';
import { askHidden, closePrompt } from './prompt.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const MIN_PASSWORD_LENGTH = 12;

const prisma = new PrismaClient();

const main = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const login = args.find((arg) => !arg.startsWith('--'));

  if (!login) {
    console.error('Usage: npx tsx scripts/create-admin.ts <login> [--reset]');
    process.exitCode = 1;
    return;
  }

  const existing = await prisma.adminUser.findUnique({ where: { login } });

  if (existing && !reset) {
    console.error(
      `Le login "${login}" existe deja. Relancer avec --reset pour lui donner un nouveau mot de passe et un nouveau secret TOTP.`,
    );
    process.exitCode = 1;
    return;
  }

  // Annonce l'invisibilite de la frappe, et surtout : se termine par un saut
  // de ligne. Les invites qui suivent n'en ont pas, et un terminal ne rend pas
  // toujours une ligne incomplete — on croit alors le script fige, on l'arrete,
  // et on recommence.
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
  const totpSecret = generateTotpSecret();

  await prisma.adminUser.upsert({
    where: { login },
    create: { login, passwordHash, totpSecret },
    // Un reset remet aussi les compteurs : un compte verrouille dont on vient
    // de changer le mot de passe n'a aucune raison de le rester.
    update: {
      passwordHash,
      totpSecret,
      lastTotpStep: null,
      failedCount: 0,
      lockedUntil: null,
      disabledAt: null,
    },
  });

  const uri = totpProvisioningUri(totpSecret, login, 'Questbook');

  console.log('');
  console.log(existing ? `Compte "${login}" reinitialise.` : `Compte "${login}" cree.`);
  console.log('');
  console.log("A scanner dans une application d'authentification, maintenant :");
  console.log('');

  // Le QR plutot que la seule URI : le secret doit passer dans un telephone,
  // et recopier trente-deux caracteres en base32 a la main est le genre de
  // geste qu'on rate deux fois avant d'abandonner.
  console.log(await toString(uri, { type: 'terminal', small: true }));

  console.log('  Si le QR passe mal, saisie manuelle de la cle :');
  console.log('');
  console.log(`    compte : Questbook:${login}`);
  console.log(`    cle    : ${totpSecret}`);
  console.log(`    type   : par temps (TOTP), 6 chiffres, 30 secondes`);
  console.log('');
  console.log('Rien de tout ceci ne sera reaffiche.');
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
