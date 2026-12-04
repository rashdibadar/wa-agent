export interface ChunkableDocument {
  url: string;
  title: string;
  text: string;
}

export interface TextChunk {
  url: string;
  title: string;
  chunkIndex: number;
  content: string;
}

const DEFAULT_MAX_CHARS = 1000;
const DEFAULT_OVERLAP = 150;

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findSplitEnd(text: string, start: number, maxEnd: number, minEnd: number): number {
  const window = text.slice(start, maxEnd);
  const relativeMin = Math.max(1, minEnd - start);

  const paragraphIdx = window.lastIndexOf('\n\n');
  if (paragraphIdx >= relativeMin) {
    return start + paragraphIdx;
  }

  const newlineIdx = window.lastIndexOf('\n');
  if (newlineIdx >= relativeMin) {
    return start + newlineIdx;
  }

  for (let i = window.length - 1; i >= relativeMin; i -= 1) {
    const ch = window[i - 1];
    if ((ch === '.' || ch === '?' || ch === '!') && /\s/.test(window[i])) {
      return start + i;
    }
  }

  const spaceIdx = window.lastIndexOf(' ');
  if (spaceIdx >= relativeMin) {
    return start + spaceIdx;
  }

  return maxEnd;
}

function alignNextStart(text: string, candidate: number, prevStart: number, end: number): number {
  if (candidate <= prevStart) {
    return prevStart + 1;
  }

  // Advance to the next word boundary if we landed mid-word, while keeping meaningful overlap.
  if (candidate > 0 && !/\s/.test(text[candidate - 1]) && !/\s/.test(text[candidate])) {
    for (let i = candidate; i < end; i += 1) {
      if (/\s/.test(text[i])) {
        const nextWord = i + 1;
        if (nextWord < end) {
          return nextWord;
        }
        break;
      }
    }
  }

  return candidate;
}

/**
 * Splits a document's text into overlapping chunks capped at `maxChars`,
 * preserving source `url` and `title`.
 */
export function chunkDocument(
  doc: ChunkableDocument,
  maxChars = DEFAULT_MAX_CHARS,
  overlap?: number,
): TextChunk[] {
  if (!Number.isInteger(maxChars) || maxChars <= 0) {
    throw new Error('maxChars must be a positive integer');
  }

  const resolvedOverlap = overlap ?? Math.min(DEFAULT_OVERLAP, Math.floor(maxChars / 4));
  if (!Number.isInteger(resolvedOverlap) || resolvedOverlap < 0 || resolvedOverlap >= maxChars) {
    throw new Error('overlap must be an integer >= 0 and < maxChars');
  }

  const normalized = normalizeText(doc.text);
  if (normalized.length === 0) {
    return [];
  }

  if (normalized.length <= maxChars) {
    return [
      {
        url: doc.url,
        title: doc.title,
        chunkIndex: 0,
        content: normalized,
      },
    ];
  }

  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < normalized.length) {
    while (start < normalized.length && /\s/.test(normalized[start])) {
      start += 1;
    }
    if (start >= normalized.length) {
      break;
    }

    const remaining = normalized.length - start;
    const end =
      remaining <= maxChars
        ? normalized.length
        : findSplitEnd(
            normalized,
            start,
            start + maxChars,
            start + Math.max(resolvedOverlap + 1, Math.floor(maxChars * 0.5)),
          );

    const slice = normalized.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({
        url: doc.url,
        title: doc.title,
        chunkIndex: chunks.length,
        content: slice,
      });
    }

    if (end >= normalized.length) {
      break;
    }

    const rawNextStart = end - resolvedOverlap;
    start = alignNextStart(normalized, rawNextStart, start, end);
  }

  return chunks;
}
