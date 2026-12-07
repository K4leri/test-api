import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { openDatabase } from '../src/db/database.ts';
import { importDocuments } from '../src/modules/documents/service.ts';
import { DocumentRepository } from '../src/modules/documents/repository.ts';
import { article, jsonLines, quiet, textStream } from './helpers.ts';

let database: Database;
let repository: DocumentRepository;

beforeEach(() => {
  database = openDatabase(':memory:');
  repository = new DocumentRepository(database);
});

afterEach(() => database.close());

async function importText(text: string, chunkSize?: number) {
  return importDocuments(textStream(text, chunkSize), repository, quiet);
}

test('imports valid records and reports invalid line numbers', async () => {
  const payload = [
    JSON.stringify(article('1')),
    '{',
    JSON.stringify({ article_id: 'bad' }),
    JSON.stringify(article('2', 'Другая статья')),
    JSON.stringify(article('1', 'changed')),
    '',
  ].join('\r\n');

  const report = await importText(payload);
  expect(report).toMatchObject({ lines: 5, inserted: 2, duplicates: 1, invalid: 2 });
  expect(report.errors.map((error) => error.line)).toEqual([2, 3]);

  const repeated = await importText(payload);
  expect(repeated).toMatchObject({ inserted: 0, duplicates: 3 });
  expect(repository.get('1')).toEqual(article('1'));
});

test('retrieves a document or returns null for an unknown ID', () => {
  repository.insertBatch([article('1')]);
  expect(repository.get('1')).toEqual(article('1'));
  expect(repository.get('missing')).toBeNull();
});

test('lists documents in stable order without the full text', () => {
  repository.insertBatch([article('2'), article('1')]);
  expect(repository.list(1, 1)).toMatchObject({ total: 2, pages: 2 });
  expect(repository.list(2, 1).items[0].article_id).toBe('2');
  expect(repository.list(3, 1).items).toEqual([]);
  expect(repository.list(1, 1).items[0]).not.toHaveProperty('text');
});

test('filters titles case-insensitively and treats SQL as plain text', () => {
  repository.insertBatch([article('1'), article('2', 'Другая статья')]);
  expect(repository.list(1, 20, 'ПРИМЕР').total).toBe(1);
  expect(repository.list(1, 20, "' OR 1=1 --").total).toBe(0);
});

test('rejects invalid pagination', () => {
  expect(() => repository.list(0, 20)).toThrow('Invalid pagination');
  expect(() => repository.list(1, 101)).toThrow('Invalid pagination');
  expect(() => repository.list(1.5, 20)).toThrow('Invalid pagination');
});

test('skips an oversized line and imports the next record', async () => {
  const payload = 'a'.repeat(1024 * 1024 + 1) + '\n' + jsonLines(article('3'));
  const report = await importText(payload, 65536);
  expect(report).toMatchObject({ lines: 2, invalid: 1, inserted: 1 });
  expect(repository.get('3')).toEqual(article('3'));
});

test('limits the number of errors in the import report', async () => {
  const report = await importText('{}\n'.repeat(105));
  expect(report).toMatchObject({ lines: 105, invalid: 105, errors_truncated: true });
  expect(report.errors).toHaveLength(100);
});

test('rolls back the entire failing batch', async () => {
  repository.insertBatch([article('existing')]);
  database.exec(`
    CREATE TRIGGER reject_test BEFORE INSERT ON documents
    WHEN NEW.article_id = 'reject'
    BEGIN SELECT RAISE(ABORT, 'test failure'); END
  `);

  await expect(importText(jsonLines(article('4'), article('reject')))).rejects.toThrow();
  expect(repository.get('4')).toBeNull();
  expect(repository.list(1, 100).total).toBe(1);
});

test('keeps already committed batches when a later batch fails', async () => {
  database.exec(`
    CREATE TRIGGER reject_test BEFORE INSERT ON documents
    WHEN NEW.article_id = 'reject'
    BEGIN SELECT RAISE(ABORT, 'test failure'); END
  `);
  const documents = Array.from({ length: 100 }, (_, index) => article(String(index)));
  documents.push(article('reject'));

  await expect(importText(jsonLines(...documents))).rejects.toThrow();
  expect(repository.list(1, 100).total).toBe(100);
  expect(repository.get('reject')).toBeNull();
});

test('imports the original dataset without duplicates', async () => {
  const file = Bun.file('data/articles.jsonl');
  const first = await importDocuments(file.stream(), repository, quiet);
  const second = await importDocuments(file.stream(), repository, quiet);

  expect(first).toMatchObject({ lines: 1000, inserted: 1000, duplicates: 0, invalid: 0 });
  expect(second).toMatchObject({ lines: 1000, inserted: 0, duplicates: 1000, invalid: 0 });
  expect(repository.list(1, 100).total).toBe(1000);
});

test('rejects invalid field types, blank strings and non-HTTP URLs', async () => {
  const valid = article('valid');
  const invalidRecords = [
    null,
    [],
    { ...valid, article_id: 123 },
    { ...valid, title: '   ' },
    { ...valid, url: 'not a URL' },
    { ...valid, url: 'ftp://example.com' },
    { ...valid, text: '' },
  ];
  const payload = [...invalidRecords, valid].map((record) => JSON.stringify(record)).join('\n');
  const report = await importText(payload);
  expect(report).toMatchObject({ lines: 8, invalid: 7, inserted: 1 });
  // TypeBox supplies the error messages; the import report keeps the field path.
  expect(report.errors.map((error) => error.reason.split(':')[0])).toEqual([
    '/',
    '/',
    '/article_id',
    '/title',
    '/url',
    '/url',
    '/text',
  ]);
  expect(report.errors.every((error) => error.reason.includes(': '))).toBe(true);
});

test('accepts valid HTTP(S) URLs and rejects malformed URLs', async () => {
  const urls = [
    'http://localhost:3000',
    'HTTP://127.0.0.1:8080',
    'https://пример.рф/статья',
    'https://example.com:99999',
    'https://',
    'ftp://example.com',
  ];
  const documents = urls.map((url, index) => ({ ...article(String(index)), url }));
  const report = await importText(jsonLines(...documents));
  expect(report).toMatchObject({ inserted: 3, invalid: 3 });
  expect(report.errors.map((error) => error.line)).toEqual([4, 5, 6]);
  expect(repository.get('0')?.url).toBe(urls[0]);
});

test('commits a batch at the byte limit before reaching 100 documents', async () => {
  database.exec(`
    CREATE TRIGGER reject_test BEFORE INSERT ON documents
    WHEN NEW.article_id = 'reject'
    BEGIN SELECT RAISE(ABORT, 'test failure'); END
  `);
  const text = 'a'.repeat(700_000);
  const documents = ['1', '2', '3'].map((id) => ({ ...article(id), text }));
  documents.push(article('reject'));

  await expect(importText(jsonLines(...documents), 65536)).rejects.toThrow();
  expect(repository.list(1, 100).total).toBe(3);
  expect(repository.get('reject')).toBeNull();
});
