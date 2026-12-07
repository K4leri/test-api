import process from 'node:process';
import { createApp } from './app.ts';
import { openDatabase } from './db/database.ts';
import { DocumentRepository } from './modules/documents/repository.ts';
import { logger } from './logger.ts';

const port = Number(Bun.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid PORT');
}

const database = openDatabase();
const repository = new DocumentRepository(database);
const app = createApp(repository).listen({ port, hostname: '127.0.0.1' });
logger('server.started', { port });

let stopping = false;

async function shutdown() {
  if (stopping) {
    return;
  }
  stopping = true;

  try {
    await app.stop();
    database.close();
    process.exit(0);
  } catch (error) {
    logger('server.shutdown_failed', { reason: String(error) });
    process.exit(1);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
