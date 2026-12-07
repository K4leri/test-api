import { Database } from 'bun:sqlite';

export function openDatabase(path = Bun.env.DB_PATH ?? 'documents.sqlite'): Database {
  const database = new Database(path, { create: true, strict: true });

  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    database.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        article_id TEXT NOT NULL PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        text TEXT NOT NULL,
        title_fold TEXT NOT NULL
      )
    `);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
