import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { housekeep } from './lib/housekeeping.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const app = await buildApp({ env });

  // Docker sends SIGTERM on `stop`; draining lets in-flight requests finish
  // and closes the Prisma pool cleanly.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, 'Shutting down');
      void app.close().then(() => process.exit(0));
    });
  }

  await app.listen({ host: env.HOST, port: env.PORT });

  // Ici plutot que dans `buildApp`, que les tests construisent cent fois : une
  // purge par processus d'API, au demarrage puis chaque jour.
  const runHousekeeping = (): void => {
    housekeep(app.prisma)
      .then((result) => app.log.info(result, 'Housekeeping done'))
      .catch((error: unknown) => app.log.error({ err: error }, 'Housekeeping failed'));
  };
  runHousekeeping();
  setInterval(runHousekeeping, 24 * 60 * 60 * 1000).unref();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
