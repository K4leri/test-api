import { Elysia } from 'elysia';
import type { Logger } from '../../logger.ts';
import {
  DocumentSchema,
  DocumentParamsSchema,
  DocumentListQuerySchema,
  DocumentListSchema,
  ImportReportSchema,
  ErrorSchema,
} from './model.ts';
import type { DocumentRepository } from './repository.ts';
import { importDocuments } from './service.ts';

export function documentRoutes(repository: DocumentRepository, log: Logger) {
  return new Elysia({ name: 'documents', prefix: '/documents' })
    .get(
      '/',
      ({ query: { page = 1, limit = 20, title } }) => {
        const result = repository.list(page, limit, title);
        log('documents.list', {
          page,
          limit,
          filtered: title !== undefined,
          total: result.total,
          returned: result.items.length,
        });
        return result;
      },
      {
        query: DocumentListQuerySchema,
        response: { 200: DocumentListSchema, 400: ErrorSchema },
      },
    )
    .get(
      '/:article_id',
      ({ params, status }) => {
        const document = repository.get(params.article_id);
        log('documents.get', { article_id: params.article_id, found: document !== null });
        if (!document) {
          return status(404, { error: 'Document not found' });
        }
        return document;
      },
      {
        params: DocumentParamsSchema,
        response: { 200: DocumentSchema, 404: ErrorSchema },
      },
    )
    .post(
      '/import',
      ({ request, status }) => {
        const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/x-ndjson' && contentType !== 'application/jsonl') {
          return status(415, { error: 'Send a raw JSONL file (application/x-ndjson)' });
        }
        if (!request.body) {
          return status(400, { error: 'Request body required' });
        }
        return importDocuments(request.body, repository, log);
      },
      {
        parse: 'none',
        response: {
          200: ImportReportSchema,
          400: ErrorSchema,
          415: ErrorSchema,
        },
      },
    );
}
