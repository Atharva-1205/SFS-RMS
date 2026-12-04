import { buildApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db/prisma.js';
import { wsHub } from './realtime/wsHub.js';

async function start() {
  const app = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down SEA.FIRE.SALT. RMS server cleanly...');
    wsHub.closeAll();
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await prisma.$connect();
    await app.listen({ host: env.SERVER_HOST, port: env.SERVER_PORT });
    app.log.info(
      `SEA.FIRE.SALT. RMS Server listening on http://${env.SERVER_HOST}:${env.SERVER_PORT}`
    );
  } catch (err) {
    app.log.error(err, 'Failed to start RMS server');
    await prisma.$disconnect();
    process.exit(1);
  }
}

void start();

