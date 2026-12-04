import { describe, it, expect } from 'vitest';
import { formatForWhatsApp } from '../../src/whatsapp/format.js';

describe('formatForWhatsApp', () => {
  it('converts markdown headings to WhatsApp *bold*', () => {
    const input = '## Global Offices\n\n### London Studio\nWe are based in **Shoreditch**.';
    const chunks = formatForWhatsApp(input);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain('*Global Offices*');
    expect(chunks[0]).toContain('*London Studio*');
    expect(chunks[0]).toContain('*Shoreditch*');
    expect(chunks[0]).not.toMatch(/^#{1,6}\s/m);
  });

  it('strips unsupported markdown tables while preserving cell content', () => {
    const input = [
      '## Global Offices',
      '',
      '| Office | Region |',
      '| :--- | :--- |',
      '| London | EMEA |',
      '| Dubai | MENA |',
    ].join('\n');

    const chunks = formatForWhatsApp(input);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain('*Global Offices*');
    expect(chunks[0]).toContain('London');
    expect(chunks[0]).toContain('EMEA');
    expect(chunks[0]).toContain('Dubai');
    expect(chunks[0]).toContain('MENA');
    expect(chunks[0]).not.toContain('|');
    expect(chunks[0]).not.toContain(':---');
  });

  it('splits a 9,000-char string into chunks each <= 4096 chars without losing content', () => {
    const words = Array.from({ length: 950 }, (_, i) => `word${String(i).padStart(5, '0')}`);
    const input = words.join(' ');
    expect(input.length).toBeGreaterThan(9000);

    const chunks = formatForWhatsApp(input);

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4096);
      expect(chunk.length).toBeGreaterThan(0);
    }

    const reconstructed = chunks.join(' ');
    expect(reconstructed).toBe(input);
  });

  it('prefers paragraph (\\n\\n), then line (\\n), then space before hard-splitting at 4096', () => {
    const para1 = 'A'.repeat(2500);
    const para2 = 'B'.repeat(2500);
    const input = `${para1}\n\n${para2}`;

    const chunks = formatForWhatsApp(input);
    expect(chunks).toEqual([para1, para2]);

    const line1 = 'C'.repeat(2500);
    const line2 = 'D'.repeat(2500);
    const lineChunks = formatForWhatsApp(`${line1}\n${line2}`);
    expect(lineChunks).toEqual([line1, line2]);

    const unbroken = 'X'.repeat(9000);
    const hardChunks = formatForWhatsApp(unbroken);
    expect(hardChunks.map((c) => c.length)).toEqual([4096, 4096, 808]);
    expect(hardChunks.join('')).toBe(unbroken);
  });

  it('returns an empty array for empty or whitespace-only input', () => {
    expect(formatForWhatsApp('')).toEqual([]);
    expect(formatForWhatsApp('   \n\n  ')).toEqual([]);
  });
});
