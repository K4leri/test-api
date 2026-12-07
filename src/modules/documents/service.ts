import { TypeCompiler } from '@sinclair/typebox/compiler';
import { logger, type Logger } from '../../logger.ts';
import { readLines } from './lines.ts';
import { DocumentSchema, type Document, type ImportReport } from './model.ts';
import type { DocumentRepository } from './repository.ts';

const MAX_BATCH_DOCUMENTS = 100;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const MAX_REPORTED_ERRORS = 100;

const documentValidator = TypeCompiler.Compile(DocumentSchema);

type ImportBatch = {
  documents: Document[];
  bytes: number;
};

type ParsedLine = { document: Document; bytes: number } | { error: string };

function parseLine(line: string | null): ParsedLine {
  if (line === null) {
    return { error: 'Line exceeds size limit' };
  }

  let document: unknown;
  try {
    document = JSON.parse(line);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return { error: 'Invalid JSON' };
  }

  if (!documentValidator.Check(document)) {
    const error = documentValidator.Errors(document).First();
    return { error: error ? `${error.path || '/'}: ${error.message}` : 'Invalid document' };
  }

  return { document, bytes: line.length * 2 };
}

function recordError(report: ImportReport, reason: string, log: Logger): void {
  const entry = { line: report.lines, reason };
  report.invalid++;

  if (report.errors.length < MAX_REPORTED_ERRORS) {
    report.errors.push(entry);
  } else {
    report.errors_truncated = true;
  }

  log('import.invalid_record', entry);
}

function saveBatch(repository: DocumentRepository, batch: ImportBatch, report: ImportReport): void {
  const inserted = repository.insertBatch(batch.documents);
  report.inserted += inserted;
  report.duplicates += batch.documents.length - inserted;
  batch.documents = [];
  batch.bytes = 0;
}

function importLine(
  line: string | null,
  batch: ImportBatch,
  report: ImportReport,
  repository: DocumentRepository,
  log: Logger,
): void {
  report.lines++;
  const parsed = parseLine(line);

  if ('error' in parsed) {
    recordError(report, parsed.error, log);
    return;
  }

  batch.documents.push(parsed.document);
  batch.bytes += parsed.bytes;

  if (batch.documents.length >= MAX_BATCH_DOCUMENTS || batch.bytes >= MAX_BATCH_BYTES) {
    saveBatch(repository, batch, report);
  }
}

export async function importDocuments(
  stream: ReadableStream<Uint8Array>,
  repository: DocumentRepository,
  log: Logger = logger,
): Promise<ImportReport> {
  const report: ImportReport = {
    lines: 0,
    inserted: 0,
    duplicates: 0,
    invalid: 0,
    errors: [],
    errors_truncated: false,
  };
  const batch: ImportBatch = { documents: [], bytes: 0 };

  log('import.started', {});

  try {
    await readLines(stream, (line) => importLine(line, batch, report, repository, log));
    saveBatch(repository, batch, report);

    const { errors, ...summary } = report;
    log('import.completed', summary);
    return report;
  } catch (error) {
    log('import.failed', {
      lines: report.lines,
      committed: report.inserted,
      reason: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
