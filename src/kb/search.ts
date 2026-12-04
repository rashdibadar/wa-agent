import type { KbChunkRecord } from '../repositories/types.js';

export interface KbSearchResult {
  chunk: KbChunkRecord;
  score: number;
  vectorScore: number;
  keywordBoost: number;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'are',
  'with',
  'that',
  'this',
  'from',
  'have',
  'has',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'what',
  'when',
  'where',
  'which',
  'who',
  'how',
  'can',
  'you',
  'your',
  'our',
  'about',
  'into',
  'does',
  'did',
  'not',
  'but',
  'they',
  'them',
  'their',
  'there',
  'here',
  'in',
  'on',
  'at',
  'to',
  'of',
  'is',
  'it',
  'be',
  'as',
  'by',
  'or',
  'an',
  'do',
  'we',
  'us',
  'me',
  'my',
]);

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
}

function extractQueryTerms(queryText: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const token of tokenize(queryText)) {
    if (!STOPWORDS.has(token) && !seen.has(token)) {
      seen.add(token);
      terms.push(token);
    }
  }
  return terms;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function computeKeywordBoost(queryTerms: string[], chunk: KbChunkRecord): number {
  if (queryTerms.length === 0) {
    return 0;
  }

  const metadataTokens = new Set(tokenize(`${chunk.title} ${chunk.url}`));
  const allTokens = new Set([...metadataTokens, ...tokenize(chunk.content)]);

  let allMatches = 0;
  let metadataMatches = 0;

  for (const term of queryTerms) {
    if (allTokens.has(term)) {
      allMatches += 1;
    }
    if (metadataTokens.has(term)) {
      metadataMatches += 1;
    }
  }

  let boost = (allMatches / queryTerms.length) * 0.25 + (metadataMatches / queryTerms.length) * 0.1;

  if (queryTerms.length >= 2) {
    const normalizedHaystack = tokenize(`${chunk.title} ${chunk.url} ${chunk.content}`).join(' ');
    for (let i = 0; i < queryTerms.length - 1; i += 1) {
      const bigram = `${queryTerms[i]} ${queryTerms[i + 1]}`;
      if (normalizedHaystack.includes(bigram)) {
        boost += 0.05;
        break;
      }
    }
  }

  return boost;
}

/**
 * Ranks knowledge base chunks using cosine similarity combined with a
 * lightweight keyword boost for exact location, service, and case-study terms.
 */
export function searchKnowledgeBase(
  queryEmbedding: number[],
  queryText: string,
  chunks: KbChunkRecord[],
  topK = 5,
): KbSearchResult[] {
  if (chunks.length === 0 || topK <= 0) {
    return [];
  }

  const queryTerms = extractQueryTerms(queryText);

  const scored: KbSearchResult[] = chunks.map((chunk) => {
    const vectorScore = cosineSimilarity(queryEmbedding, chunk.embedding);
    const keywordBoost = computeKeywordBoost(queryTerms, chunk);
    return {
      chunk,
      score: vectorScore + keywordBoost,
      vectorScore,
      keywordBoost,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.vectorScore !== a.vectorScore) {
      return b.vectorScore - a.vectorScore;
    }
    return a.chunk.id - b.chunk.id;
  });

  return scored.slice(0, topK);
}
