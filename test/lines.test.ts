import { expect, test } from 'bun:test';
import { readLines } from '../src/modules/documents/lines.ts';
import { textStream } from './helpers.ts';

async function collectLines(text: string, chunkSize = 1) {
  const lines: (string | null)[] = [];
  await readLines(textStream(text, chunkSize), (line) => lines.push(line));
  return lines;
}

test('decodes UTF-8 characters split across chunks', async () => {
  expect(await collectLines('Привет\nмир🌍')).toEqual(['Привет', 'мир🌍']);
});

test('preserves empty lines and CRLF without inventing a final empty record', async () => {
  expect(await collectLines('\nfirst\r\n\nlast\n')).toEqual(['', 'first\r', '', 'last']);
  expect(await collectLines('')).toEqual([]);
  expect(await collectLines('\n')).toEqual(['']);
});

test('accepts a line at the limit and discards an oversized final line', async () => {
  const limit = 1024 * 1024;
  const valid = 'a'.repeat(limit);
  expect(await collectLines(valid + '\n' + valid + 'a', 8192)).toEqual([valid, null]);
});

test('cancels the input stream when processing fails', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('line\n'));
    },
    cancel() {
      cancelled = true;
    },
  });

  await expect(
    readLines(stream, () => {
      throw new Error('test failure');
    }),
  ).rejects.toThrow('test failure');
  expect(cancelled).toBe(true);
  expect(stream.locked).toBe(false);
});

test('discards an oversized line and resumes at the next newline in the same chunk', async () => {
  const oversized = 'a'.repeat(1024 * 1024 + 1);
  const payload = `${oversized}\nnext\n\nlast`;

  expect(await collectLines(payload, payload.length)).toEqual([null, 'next', '', 'last']);
});

test('keeps the oversized-line marker across chunk boundaries', async () => {
  const oversized = 'a'.repeat(1024 * 1024 + 37);
  const payload = `first\n${oversized}\nnext`;

  expect(await collectLines(payload, 65536)).toEqual(['first', null, 'next']);
});

test('handles chunk boundaries at and immediately after a newline', async () => {
  const payload = 'ab\ncd\nef\n';

  for (const chunkSize of [1, 2, 3, 4, 9]) {
    expect(await collectLines(payload, chunkSize)).toEqual(['ab', 'cd', 'ef']);
  }
});
