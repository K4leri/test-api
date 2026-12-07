import type { Database } from 'bun:sqlite';
import { Value } from '@sinclair/typebox/value';
import {
  PaginationSchema,
  type Document,
  type DocumentList,
  type DocumentSummary,
} from './model.ts';

function normalizeTitle(title: string): string {
  return title.normalize('NFC').toLowerCase();
}

export class DocumentRepository {
  constructor(private readonly database: Database) {}

  insertBatch(documents: readonly Document[]): number {
    if (documents.length === 0) {
      return 0;
    }

    const insert = this.database.query(`
      INSERT INTO documents (article_id, title, url, text, title_fold)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(article_id) DO NOTHING
    `);

    const insertDocuments = this.database.transaction(() => {
      let inserted = 0;

      for (const document of documents) {
        const result = insert.run(
          document.article_id,
          document.title,
          document.url,
          document.text,
          normalizeTitle(document.title),
        );
        inserted += result.changes;
      }

      return inserted;
    });

    return insertDocuments.immediate();
  }

  get(articleId: string): Document | null {
    return this.database
      .query<Document, [string]>(
        `
        SELECT article_id, title, url, text
        FROM documents
        WHERE article_id = ?
      `,
      )
      .get(articleId);
  }

  list(page: number, limit: number, title?: string): DocumentList {
    if (!Value.Check(PaginationSchema, { page, limit })) {
      throw new RangeError('Invalid pagination');
    }

    const offset = (page - 1) * limit;
    const filter = title === undefined ? '' : 'WHERE instr(title_fold, ?) > 0';
    const parameters = title === undefined ? [] : [normalizeTitle(title)];

    const count = this.database
      .query<{ total: number }, string[]>(`SELECT count(*) AS total FROM documents ${filter}`)
      .get(...parameters);
    const total = count?.total ?? 0;

    const items = this.database
      .query<DocumentSummary, (string | number)[]>(
        `
        SELECT article_id, title, url
        FROM documents
        ${filter}
        ORDER BY article_id
        LIMIT ? OFFSET ?
      `,
      )
      .all(...parameters, limit, offset);

    return { items, page, limit, total, pages: Math.ceil(total / limit) };
  }
}
