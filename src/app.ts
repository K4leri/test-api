import { Elysia, t } from 'elysia';
import { documentRoutes } from './modules/documents/index.ts';
import type { DocumentRepository } from './modules/documents/repository.ts';
import { logger, type Logger } from './logger.ts';

export function createApp(repository: DocumentRepository, log: Logger = logger) {
  return new Elysia({ serve: { maxRequestBodySize: 64 * 1024 * 1024 } })
    .onError(({ code, error, status }) => {
      if (code === 'PARSE' || (code === 'VALIDATION' && error.type !== 'response')) {
        log('http.error', { code, status: 400 });
        return status(400, { error: 'Invalid request' });
      }
      if (code === 'NOT_FOUND') {
        log('http.error', { code, status: 404 });
        return status(404, { error: 'Not found' });
      }

      log('http.error', { code, status: 500 });
      return status(500, { error: 'Internal server error' });
    })
    .get(
      '/health',
      () => {
        log('health.checked', {});
        return { status: 'ok' as const };
      },
      { response: t.Object({ status: t.Literal('ok') }) },
    )
    .use(documentRoutes(repository, log));
}
