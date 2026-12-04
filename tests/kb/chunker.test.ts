import { describe, expect, it } from 'vitest';
import { chunkDocument } from '../../src/kb/chunker.js';

describe('chunkDocument', () => {
  it('returns an empty array for blank or whitespace-only text', () => {
    expect(
      chunkDocument({
        url: 'https://thisiscrowd.com/empty',
        title: 'Empty',
        text: '   \n\t  ',
      }),
    ).toEqual([]);
  });

  it('returns a single chunk when normalized text fits within maxChars', () => {
    const chunks = chunkDocument(
      {
        url: 'https://thisiscrowd.com/about',
        title: 'About Crowd',
        text: '  Crowd is a global   creative agency.\n\nWe build brands.  ',
      },
      200,
      40,
    );

    expect(chunks).toEqual([
      {
        url: 'https://thisiscrowd.com/about',
        title: 'About Crowd',
        chunkIndex: 0,
        content: 'Crowd is a global creative agency.\n\nWe build brands.',
      },
    ]);
  });

  it('splits long text into overlapping chunks <= maxChars preserving url and title', () => {
    const paragraphs = Array.from({ length: 8 }, (_, idx) =>
      `Paragraph ${idx + 1}: Crowd delivers creative strategy, digital campaigns, and web experiences for global brands.`,
    );
    const text = paragraphs.join('\n\n');

    const maxChars = 220;
    const overlap = 50;
    const chunks = chunkDocument(
      {
        url: 'https://thisiscrowd.com/services',
        title: 'Services',
        text,
      },
      maxChars,
      overlap,
    );

    expect(chunks.length).toBeGreaterThan(2);

    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      expect(chunk.url).toBe('https://thisiscrowd.com/services');
      expect(chunk.title).toBe('Services');
      expect(chunk.chunkIndex).toBe(i);
      expect(chunk.content.length).toBeGreaterThan(0);
      expect(chunk.content.length).toBeLessThanOrEqual(maxChars);

      if (i > 0) {
        const prev = chunks[i - 1].content;
        const tailWords = prev.slice(-overlap).trim().split(/\s+/);
        const hasOverlap = tailWords.some(
          (word) => word.length >= 4 && chunk.content.includes(word),
        );
        expect(hasOverlap).toBe(true);
      }
    }
  });

  it('handles very long unbroken tokens without exceeding maxChars', () => {
    const text = 'A'.repeat(250);
    const chunks = chunkDocument(
      {
        url: 'https://thisiscrowd.com/long',
        title: 'Long Token',
        text,
      },
      100,
      20,
    );

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(100);
      expect(chunk.url).toBe('https://thisiscrowd.com/long');
      expect(chunk.title).toBe('Long Token');
    }
  });

  it('works when maxChars is smaller than the default overlap if overlap is omitted', () => {
    const text = 'Word '.repeat(60).trim();
    const chunks = chunkDocument(
      {
        url: 'https://thisiscrowd.com/small',
        title: 'Small MaxChars',
        text,
      },
      80,
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(80);
    }
  });

  it('throws when maxChars <= 0 or overlap >= maxChars or overlap < 0', () => {
    const doc = { url: 'https://thisiscrowd.com', title: 'Home', text: 'Hello world' };
    expect(() => chunkDocument(doc, 0, 0)).toThrow();
    expect(() => chunkDocument(doc, 100, -1)).toThrow();
    expect(() => chunkDocument(doc, 100, 100)).toThrow();
  });
});
