import type { Pool, PoolClient, QueryResult } from 'pg';
import { describe, it, expect, vi } from 'vitest';
import { PostgresAgentRepository } from '../../src/repositories/postgres-repo.js';

function createMockPool() {
  const queries: Array<{ sql: string; params: unknown[] | undefined }> = [];
  const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params });
    return { rows: [], rowCount: 1 } as unknown as QueryResult;
  });
  const release = vi.fn();

  const mockClient = {
    query: clientQuery,
    release,
  } as unknown as PoolClient;

  const poolQuery = vi.fn(async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params });
    return { rows: [], rowCount: 1 } as unknown as QueryResult;
  });

  const pool = {
    query: poolQuery,
    connect: vi.fn(async () => mockClient),
  } as unknown as Pool;

  return { pool, poolQuery, clientQuery, release, queries };
}

describe('PostgresAgentRepository', () => {
  it('marks new messages as processed and returns false for duplicates', async () => {
    const { pool, poolQuery } = createMockPool();
    poolQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 1 } as unknown as QueryResult)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as unknown as QueryResult);

    const repo = new PostgresAgentRepository(pool);
    expect(await repo.markMessageProcessed('wamid.1')).toBe(true);
    expect(await repo.markMessageProcessed('wamid.1')).toBe(false);
    expect(poolQuery).toHaveBeenCalledTimes(2);
  });

  it('appends messages inside a transaction and releases client', async () => {
    const { pool, queries, release } = createMockPool();
    const repo = new PostgresAgentRepository(pool);

    await repo.appendMessage('15550001234', 'user', 'Hello');
    expect(queries.map((q) => q.sql.trim().split(/\s+/)[0])).toEqual([
      'BEGIN',
      'INSERT',
      'INSERT',
      'COMMIT',
    ]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('replaces KB chunks in a transaction and reads them back', async () => {
    const { pool, poolQuery, queries } = createMockPool();
    const repo = new PostgresAgentRepository(pool);

    await repo.replaceKbChunks([
      {
        url: 'https://thisiscrowd.com/about',
        title: 'About Crowd',
        content: 'Global creative agency',
        embedding: [0.1, 0.2],
      },
    ]);

    expect(queries.some((q) => q.sql.includes('DELETE FROM kb_chunks'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO kb_chunks'))).toBe(true);

    poolQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          url: 'https://thisiscrowd.com/about',
          title: 'About Crowd',
          chunk_index: 0,
          content: 'Global creative agency',
          embedding_json: '[0.1,0.2]',
          created_at: new Date('2026-12-04T00:00:00.000Z'),
        },
      ],
      rowCount: 1,
    } as unknown as QueryResult);

    const chunks = await repo.getAllKbChunks();
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.embedding).toEqual([0.1, 0.2]);
  });
});
