import { attachDatabasePool } from '@vercel/functions';
import { Pool } from 'pg';

export const POSTGRES_SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS processed_messages (
    message_id TEXT PRIMARY KEY,
    processed_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    wa_id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    wa_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_wa_id_id ON messages (wa_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at)`,
  `CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    wa_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'submitted')),
    name TEXT,
    company TEXT,
    email TEXT,
    region TEXT,
    service_interest TEXT,
    project_summary TEXT,
    handoff_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    submitted_at TIMESTAMPTZ
  )`,
  `CREATE INDEX IF NOT EXISTS idx_leads_wa_id_status ON leads (wa_id, status)`,
  `CREATE TABLE IF NOT EXISTS kb_chunks (
    id SERIAL PRIMARY KEY,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding_json TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_kb_chunks_url ON kb_chunks (url)`,
];

export function createPostgresPool(databaseUrl: string): Pool {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  attachDatabasePool(pool);
  return pool;
}

export async function ensurePostgresSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    for (const statement of POSTGRES_SCHEMA_STATEMENTS) {
      await client.query(statement);
    }
  } finally {
    client.release();
  }
}
