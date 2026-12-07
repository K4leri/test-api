import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import type { Document } from '../src/modules/documents/model.ts';

function request(baseUrl: string, path: string, options?: RequestInit) {
  return fetch(baseUrl + path, { ...options, signal: AbortSignal.timeout(5000) });
}

function upload(baseUrl: string, body: string, contentType = 'application/x-ndjson') {
  return request(baseUrl, '/documents/import', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
}

function spawnServer(env: Record<string, string | undefined>) {
  return Bun.spawn([process.execPath, 'src/index.ts'], {
    env,
    stdout: 'ignore',
    stderr: 'inherit',
  });
}

async function waitForServer(baseUrl: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await request(baseUrl, '/health')).ok) {
        return;
      }
    } catch {
      // The socket may not be listening yet.
    }
    await Bun.sleep(50);
  }
  throw new Error('Server did not start');
}

// Exercise the real entry point, not just Elysia.handle().
test('HTTP and CLI share a persistent database across server restarts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'document-service-'));
  const listener = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = listener.port;
  await listener.stop();
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = { ...Bun.env, DB_PATH: join(directory, 'documents.sqlite'), PORT: String(port) };

  let server = spawnServer(env);
  try {
    await waitForServer(baseUrl);
    expect(await (await request(baseUrl, '/health')).json()).toEqual({ status: 'ok' });

    const payload = await Bun.file('data/articles.jsonl').text();
    const documents: Document[] = payload
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    const first = await upload(baseUrl, payload);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      lines: 1000,
      inserted: 1000,
      duplicates: 0,
      invalid: 0,
    });
    expect(await (await upload(baseUrl, payload)).json()).toMatchObject({
      inserted: 0,
      duplicates: 1000,
      invalid: 0,
    });

    const ids: string[] = [];
    for (let page = 1; page <= 10; page++) {
      const response = await request(baseUrl, `/documents?page=${page}&limit=100`);
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result).toMatchObject({ total: 1000, pages: 10, page, limit: 100 });
      expect(result.items).toHaveLength(100);
      ids.push(...result.items.map((item: Document) => item.article_id));
    }
    expect(ids).toEqual(documents.map((document) => document.article_id).sort());

    const document = documents[0];
    const documentPath = `/documents/${document.article_id}`;
    expect(await (await request(baseUrl, documentPath)).json()).toEqual(document);
    expect((await request(baseUrl, '/documents/not-existing')).status).toBe(404);

    for (const query of ['page=0', 'page=1.5', 'limit=101', 'limit=x']) {
      expect((await request(baseUrl, `/documents?${query}`)).status).toBe(400);
    }

    const title = encodeURIComponent(document.title.toUpperCase());
    const filtered = await (await request(baseUrl, `/documents?title=${title}`)).json();
    expect(filtered.items.map((item: Document) => item.article_id)).toContain(document.article_id);
    expect((await upload(baseUrl, '{}', 'application/json')).status).toBe(415);

    const invalid = await upload(baseUrl, `{\n{}\n${JSON.stringify(document)}`);
    expect(await invalid.json()).toMatchObject({
      lines: 3,
      inserted: 0,
      duplicates: 1,
      invalid: 2,
    });

    server.kill('SIGTERM');
    expect(await server.exited).toBe(0);

    const cli = Bun.spawn([process.execPath, 'src/import.ts'], {
      env,
      stdout: 'pipe',
      stderr: 'inherit',
    });
    const report = await new Response(cli.stdout).json();
    expect(await cli.exited).toBe(0);
    expect(report).toMatchObject({ inserted: 0, duplicates: 1000 });

    server = spawnServer(env);
    await waitForServer(baseUrl);
    expect(await (await request(baseUrl, documentPath)).json()).toEqual(document);
    expect(await (await request(baseUrl, '/documents')).json()).toMatchObject({ total: 1000 });
    server.kill('SIGTERM');
    expect(await server.exited).toBe(0);
  } finally {
    if (server.exitCode === null) {
      server.kill('SIGKILL');
      await server.exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
}, 15000);
