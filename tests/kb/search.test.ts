import { describe, expect, it } from 'vitest';
import type { KbChunkRecord } from '../../src/repositories/types.js';
import { searchKnowledgeBase } from '../../src/kb/search.js';

function makeChunk(
  overrides: Partial<KbChunkRecord> & Pick<KbChunkRecord, 'id' | 'url' | 'title' | 'content' | 'embedding'>,
): KbChunkRecord {
  return {
    chunkIndex: 0,
    createdAt: '2026-12-04T00:00:00.000Z',
    ...overrides,
  };
}

describe('searchKnowledgeBase', () => {
  it('returns empty array when chunks are empty or topK <= 0', () => {
    const chunk = makeChunk({
      id: 1,
      url: 'https://thisiscrowd.com/',
      title: 'Home',
      content: 'Global creative agency',
      embedding: [1, 0, 0],
    });

    expect(searchKnowledgeBase([1, 0, 0], 'creative agency', [], 5)).toEqual([]);
    expect(searchKnowledgeBase([1, 0, 0], 'creative agency', [chunk], 0)).toEqual([]);
  });

  it('ranks chunks by cosine similarity and limits results to topK', () => {
    const chunks: KbChunkRecord[] = [
      makeChunk({
        id: 1,
        url: 'https://thisiscrowd.com/a',
        title: 'Page A',
        content: 'Unrelated generic text',
        embedding: [0, 1, 0],
      }),
      makeChunk({
        id: 2,
        url: 'https://thisiscrowd.com/b',
        title: 'Page B',
        content: 'Closest vector match',
        embedding: [0.95, 0.05, 0],
      }),
      makeChunk({
        id: 3,
        url: 'https://thisiscrowd.com/c',
        title: 'Page C',
        content: 'Moderate vector match',
        embedding: [0.6, 0.4, 0],
      }),
    ];

    const results = searchKnowledgeBase([1, 0, 0], 'unrelated query', chunks, 2);

    expect(results).toHaveLength(2);
    expect(results[0].chunk.id).toBe(2);
    expect(results[1].chunk.id).toBe(3);
    expect(results[0].score).toBeGreaterThan(results[1].score);
  });

  it('applies lightweight keyword boost so exact location and case-study matches surface in topK', () => {
    const chunks: KbChunkRecord[] = [
      makeChunk({
        id: 1,
        url: 'https://thisiscrowd.com/locations/london',
        title: 'London Office',
        content: 'Our UK headquarters in London serves European brands.',
        embedding: [0.9, 0.1, 0],
      }),
      makeChunk({
        id: 2,
        url: 'https://thisiscrowd.com/locations/sydney',
        title: 'Sydney Office',
        content: 'Our APAC studio in Sydney.',
        embedding: [0.89, 0.11, 0],
      }),
      makeChunk({
        id: 3,
        url: 'https://thisiscrowd.com/locations/dubai',
        title: 'Dubai Office',
        content: 'Crowd has a regional studio in Dubai serving MENA clients.',
        embedding: [0.82, 0.18, 0],
      }),
      makeChunk({
        id: 4,
        url: 'https://thisiscrowd.com/work/visit-dubai-case-study',
        title: 'Visit Dubai Campaign Case Study',
        content: 'Case study for Visit Dubai tourism campaign with global media reach.',
        embedding: [0.8, 0.2, 0],
      }),
    ];

    const results = searchKnowledgeBase(
      [1, 0, 0],
      'Do you have a Dubai office or Visit Dubai case study?',
      chunks,
      2,
    );

    const topIds = results.map((r) => r.chunk.id);
    expect(topIds).toContain(3);
    expect(topIds).toContain(4);
    expect(results[0].keywordBoost).toBeGreaterThan(0);
  });

  it('handles mismatched or zero-norm vectors safely without NaN', () => {
    const chunks: KbChunkRecord[] = [
      makeChunk({
        id: 1,
        url: 'https://thisiscrowd.com/bad-dim',
        title: 'Bad Dim',
        content: 'Dubai studio',
        embedding: [1, 0],
      }),
      makeChunk({
        id: 2,
        url: 'https://thisiscrowd.com/zero',
        title: 'Zero Vector',
        content: 'San Francisco studio',
        embedding: [0, 0, 0],
      }),
    ];

    const results = searchKnowledgeBase([1, 0, 0], 'Dubai', chunks, 2);
    expect(results).toHaveLength(2);
    for (const r of results) {
      expect(Number.isNaN(r.score)).toBe(false);
      expect(Number.isNaN(r.vectorScore)).toBe(false);
      expect(Number.isNaN(r.keywordBoost)).toBe(false);
    }
    expect(results[0].chunk.id).toBe(1);
  });
});
