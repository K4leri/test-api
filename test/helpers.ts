import type { Document } from '../src/modules/documents/model.ts';

export function article(articleId: string, title = 'Пример'): Document {
  return {
    article_id: articleId,
    title,
    url: `https://example.com/${articleId}`,
    text: 'Текст',
  };
}

export function jsonLines(...documents: Document[]): string {
  return documents.map((document) => JSON.stringify(document)).join('\n');
}

export function textStream(text: string, chunkSize = 7): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;

  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }

      const end = offset + chunkSize;
      controller.enqueue(bytes.slice(offset, end));
      offset = end;
    },
  });
}

export function quiet() {}
