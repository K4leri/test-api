import { FormatRegistry } from '@sinclair/typebox';
import { t } from 'elysia';

// Keep WHATWG HTTP(S) URL semantics, including localhost and Unicode URLs.
FormatRegistry.Set('http-url', (value) => {
  const url = URL.parse(value);
  return url?.protocol === 'http:' || url?.protocol === 'https:';
});

export const DocumentSchema = t.Object({
  article_id: t.String({ pattern: '\\S' }),
  title: t.String({ pattern: '\\S' }),
  url: t.String({ format: 'http-url' }),
  text: t.String({ pattern: '\\S' }),
});

export type Document = typeof DocumentSchema.static;

export const DocumentSummarySchema = t.Omit(DocumentSchema, ['text']);
export type DocumentSummary = typeof DocumentSummarySchema.static;

export const PaginationSchema = t.Object({
  page: t.Integer({ minimum: 1, maximum: 1_000_000_000 }),
  limit: t.Integer({ minimum: 1, maximum: 100 }),
});

export const DocumentListQuerySchema = t.Object({
  page: t.Optional(PaginationSchema.properties.page),
  limit: t.Optional(PaginationSchema.properties.limit),
  title: t.Optional(t.String({ maxLength: 500 })),
});

export const DocumentListSchema = t.Object({
  items: t.Array(DocumentSummarySchema),
  ...PaginationSchema.properties,
  total: t.Integer({ minimum: 0 }),
  pages: t.Integer({ minimum: 0 }),
});

export type DocumentList = typeof DocumentListSchema.static;

export const DocumentParamsSchema = t.Pick(DocumentSchema, ['article_id']);

export const ImportReportSchema = t.Object({
  lines: t.Integer({ minimum: 0 }),
  inserted: t.Integer({ minimum: 0 }),
  duplicates: t.Integer({ minimum: 0 }),
  invalid: t.Integer({ minimum: 0 }),
  errors: t.Array(t.Object({ line: t.Integer({ minimum: 1 }), reason: t.String() })),
  errors_truncated: t.Boolean(),
});

export type ImportReport = typeof ImportReportSchema.static;

export const ErrorSchema = t.Object({ error: t.String() });
