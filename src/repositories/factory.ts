import type { AppConfig } from '../config/env.js';
import { createPostgresPool, ensurePostgresSchema } from '../db/postgres.js';
import { openDatabase } from '../db/sqlite.js';
import { PostgresAgentRepository } from './postgres-repo.js';
import { SqliteAgentRepository } from './sqlite-repo.js';
import type { AgentRepository } from './types.js';

export interface RepositoryHandle {
  repository: AgentRepository;
  driver: 'postgres' | 'sqlite';
  close: () => Promise<void>;
}

export async function createRepositoryFromConfig(
  config: Pick<AppConfig, 'DATABASE_URL' | 'DB_PATH'>,
): Promise<RepositoryHandle> {
  if (config.DATABASE_URL) {
    const pool = createPostgresPool(config.DATABASE_URL);
    await ensurePostgresSchema(pool);
    return {
      repository: new PostgresAgentRepository(pool),
      driver: 'postgres',
      close: async () => {
        await pool.end();
      },
    };
  }

  const db = openDatabase(config.DB_PATH);
  return {
    repository: new SqliteAgentRepository(db),
    driver: 'sqlite',
    close: async () => {
      db.close();
    },
  };
}
