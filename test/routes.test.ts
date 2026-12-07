import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { createApp } from '../src/app.ts';
import type { Logger } from '../src/logger.ts';
import { openDatabase } from '../src/db/database.ts';
import { DocumentRepository } from '../src/modules/documents/repository.ts';
import { article, jsonLines, quiet } from './helpers.ts';

let database: Database;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  database = openDatabase(':memory:');
  app = createApp(new DocumentRepository(database), quiet);
});

afterEach(() => database.close());

function request(path: string, options?: RequestInit) {
  return app.handle(new Request(`http://localhost${path}`, options));
}

function upload(body: string, contentType = 'application/x-ndjson') {
  return request('/documents/import', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
}

test('imports documents through Elysia', async () => {
  const payload = jsonLines(article('1', 'Статья'));
  const first = await upload(payload);
  const second = await upload(payload);
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ inserted: 1 });
  expect(await second.json()).toMatchObject({ duplicates: 1 });
});

test('retrieves a document and returns 404 for an unknown ID', async () => {
  await upload(jsonLines(article('1')));
  expect(await (await request('/documents/1')).json()).toEqual(article('1'));
  expect((await request('/documents/2')).status).toBe(404);
});

test('filters and paginates documents through Elysia', async () => {
  await upload(jsonLines(article('1', 'Статья')));
  const title = encodeURIComponent('СТАТЬЯ');
  const response = await request(`/documents?page=1&limit=1&title=${title}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 1, page: 1, limit: 1 });
});

test('returns 400 for invalid pagination and 415 for an unsupported content type', async () => {
  expect((await request('/documents?page=0')).status).toBe(400);
  expect((await upload('bad', 'application/json')).status).toBe(415);
});

test('returns service health', async () => {
  const response = await request('/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('validates response documents against the shared TypeBox model', async () => {
  await upload(jsonLines(article('1')));
  database.run('UPDATE documents SET url = ? WHERE article_id = ?', ['bad-url', '1']);
  const response = await request('/documents/1');
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'Internal server error' });
});

test('validates pagination boundaries and converts query strings', async () => {
  const response = await request('/documents?page=2&limit=100');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ page: 2, limit: 100 });
  for (const query of ['page=1000000001', 'limit=0', 'page=1.5', 'limit=1.5']) {
    expect((await request(`/documents?${query}`)).status).toBe(400);
  }
});

test('logs document reads, filters, missing documents and HTTP errors', async () => {
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  const log: Logger = (event, fields) => events.push({ event, fields });
  const repository = new DocumentRepository(database);
  repository.insertBatch([article('1')]);
  app = createApp(repository, log);

  expect((await request('/documents?page=1&limit=1')).status).toBe(200);
  expect((await request('/documents?title=secret')).status).toBe(200);
  expect((await request('/documents/1')).status).toBe(200);
  expect((await request('/documents/2')).status).toBe(404);
  expect((await request('/documents?page=0')).status).toBe(400);
  expect((await request('/health')).status).toBe(200);
  expect((await request('/unknown')).status).toBe(404);

  expect(events).toEqual([
    {
      event: 'documents.list',
      fields: { page: 1, limit: 1, filtered: false, total: 1, returned: 1 },
    },
    {
      event: 'documents.list',
      fields: { page: 1, limit: 20, filtered: true, total: 0, returned: 0 },
    },
    { event: 'documents.get', fields: { article_id: '1', found: true } },
    { event: 'documents.get', fields: { article_id: '2', found: false } },
    { event: 'http.error', fields: { code: 'VALIDATION', status: 400 } },
    { event: 'health.checked', fields: {} },
    { event: 'http.error', fields: { code: 'NOT_FOUND', status: 404 } },
  ]);
});
