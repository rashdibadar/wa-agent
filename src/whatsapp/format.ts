export const MAX_WHATSAPP_MESSAGE_LENGTH = 4096;

const TABLE_SEPARATOR_REGEX =
  /^\s*\|?\s*(?::?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;
const TABLE_ROW_REGEX = /^\s*\|(.*)\|\s*$/;
const HEADING_REGEX = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const HORIZONTAL_RULE_REGEX = /^\s{0,3}(?:[-*_]\s*){3,}$/;

function stripMarkdownTableLine(line: string): string | null {
  if (TABLE_SEPARATOR_REGEX.test(line)) {
    return null;
  }

  const rowMatch = line.match(TABLE_ROW_REGEX);
  if (!rowMatch) {
    return line;
  }

  const cells = rowMatch[1]
    .split('|')
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0);

  return cells.join(' — ');
}

function normalizeMarkdownToWhatsApp(markdown: string): string {
  const normalizedNewlines = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalizedNewlines.split('\n');
  const outputLines: string[] = [];

  for (const rawLine of rawLines) {
    const tableProcessed = stripMarkdownTableLine(rawLine);
    if (tableProcessed === null) {
      continue;
    }

    if (HORIZONTAL_RULE_REGEX.test(tableProcessed)) {
      outputLines.push('');
      continue;
    }

    const headingMatch = tableProcessed.match(HEADING_REGEX);
    if (headingMatch) {
      const inner = headingMatch[1]
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .replace(/^\*(.+?)\*$/, '$1')
        .replace(/^_(.+?)_$/, '$1')
        .trim();
      outputLines.push(inner ? `*${inner}*` : '');
      continue;
    }

    let line = tableProcessed;
    line = line.replace(/\*\*(.+?)\*\*/g, '*$1*');
    line = line.replace(/__(.+?)__/g, '*$1*');
    line = line.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) =>
      label.trim() === url.trim() ? url : `${label} (${url})`,
    );

    outputLines.push(line);
  }

  return outputLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findSplitBoundary(text: string, maxLength: number): { end: number; nextStart: number } {
  const paragraphBreak = text.lastIndexOf('\n\n', maxLength);
  if (paragraphBreak > 0) {
    return { end: paragraphBreak, nextStart: paragraphBreak + 2 };
  }

  const lineBreak = text.lastIndexOf('\n', maxLength);
  if (lineBreak > 0) {
    return { end: lineBreak, nextStart: lineBreak + 1 };
  }

  const spaceBreak = text.lastIndexOf(' ', maxLength);
  if (spaceBreak > 0) {
    return { end: spaceBreak, nextStart: spaceBreak + 1 };
  }

  return { end: maxLength, nextStart: maxLength };
}

/**
 * Normalizes Markdown for WhatsApp (`#` headings to `*bold*`, strips unsupported tables)
 * and splits text into chunks of at most 4096 characters on `\n\n`, `\n`, `' '`, or hard boundary.
 */
export function formatForWhatsApp(markdown: string): string[] {
  const normalized = normalizeMarkdownToWhatsApp(markdown);
  if (!normalized) {
    return [];
  }

  if (normalized.length <= MAX_WHATSAPP_MESSAGE_LENGTH) {
    return [normalized];
  }

  const chunks: string[] = [];
  let remaining = normalized;

  while (remaining.length > MAX_WHATSAPP_MESSAGE_LENGTH) {
    const { end, nextStart } = findSplitBoundary(remaining, MAX_WHATSAPP_MESSAGE_LENGTH);
    const chunk = remaining.slice(0, end);
    if (chunk.length > 0) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(nextStart);
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
}
