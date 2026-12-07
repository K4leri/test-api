const MAX_LINE_LENGTH = 1024 * 1024;

// null marks an oversized line until its next newline.
function appendPart(pendingLine: string | null, part: string): string | null {
  if (pendingLine === null || pendingLine.length + part.length > MAX_LINE_LENGTH) {
    return null;
  }

  return pendingLine + part;
}

function processChunk(
  chunk: string,
  pendingLine: string | null,
  onLine: (line: string | null) => void,
): string | null {
  const parts = chunk.split('\n');
  const remainder = parts.pop() ?? '';

  for (const part of parts) {
    onLine(appendPart(pendingLine, part));
    pendingLine = '';
  }

  return appendPart(pendingLine, remainder);
}

export async function readLines(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string | null) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let pendingLine: string | null = '';

  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true });
    pendingLine = processChunk(text, pendingLine, onLine);
  }

  pendingLine = processChunk(decoder.decode(), pendingLine, onLine);

  if (pendingLine !== '') {
    onLine(pendingLine);
  }
}
