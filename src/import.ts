import { openDatabase } from './db/database.ts';
import { DocumentRepository } from './modules/documents/repository.ts';
import { importDocuments } from './modules/documents/service.ts';

const path = Bun.argv[2] ?? 'data/articles.jsonl';
const file = Bun.file(path);

if (!(await file.exists())) {
  throw new Error('JSONL file not found');
}

const database = openDatabase();

try {
  const repository = new DocumentRepository(database);
  const report = await importDocuments(file.stream(), repository);
  console.log(JSON.stringify(report, null, 2));
} finally {
  database.close();
}
