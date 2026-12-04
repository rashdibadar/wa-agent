import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  AgentRepository,
  ChatMessage,
  KbChunkInput,
  KbChunkRecord,
  LeadFields,
  LeadRecord,
  LeadStatus,
  MessageRole,
} from './types.js';

interface MessageRow {
  id: number;
  wa_id: string;
  role: MessageRole;
  content: string;
  created_at: Date | string;
}

interface LeadRow {
  id: string;
  wa_id: string;
  status: LeadStatus;
  name: string | null;
  company: string | null;
  email: string | null;
  region: string | null;
  service_interest: string | null;
  project_summary: string | null;
  handoff_reason: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  submitted_at: Date | string | null;
}

interface KbChunkRow {
  id: number;
  url: string;
  title: string;
  chunk_index: number;
  content: string;
  embedding_json: string;
  created_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapLeadRow(row: LeadRow): LeadRecord {
  return {
    id: row.id,
    waId: row.wa_id,
    status: row.status,
    name: row.name,
    company: row.company,
    email: row.email,
    region: row.region,
    serviceInterest: row.service_interest,
    projectSummary: row.project_summary,
    handoffReason: row.handoff_reason,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    submittedAt: row.submitted_at ? toIso(row.submitted_at) : null,
  };
}

function parseEmbedding(raw: string): number[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'number')) {
    throw new Error('Invalid embedding_json stored in kb_chunks');
  }
  return parsed;
}

export class PostgresAgentRepository implements AgentRepository {
  constructor(private readonly pool: Pool) {}

  private async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async markMessageProcessed(messageId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const result = await this.pool.query(
      `INSERT INTO processed_messages (message_id, processed_at)
       VALUES ($1, $2)
       ON CONFLICT (message_id) DO NOTHING`,
      [messageId, now],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async appendMessage(waId: string, role: MessageRole, content: string): Promise<void> {
    const now = new Date().toISOString();
    await this.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO conversations (wa_id, created_at, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (wa_id) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
        [waId, now, now],
      );
      await client.query(
        `INSERT INTO messages (wa_id, role, content, created_at)
         VALUES ($1, $2, $3, $4)`,
        [waId, role, content, now],
      );
    });
  }

  async getRecentMessages(waId: string, limit: number): Promise<ChatMessage[]> {
    if (limit <= 0) {
      return [];
    }
    const result = await this.pool.query<MessageRow>(
      `SELECT id, wa_id, role, content, created_at
       FROM (
         SELECT id, wa_id, role, content, created_at
         FROM messages
         WHERE wa_id = $1
         ORDER BY id DESC
         LIMIT $2
       ) AS recent
       ORDER BY id ASC`,
      [waId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      waId: row.wa_id,
      role: row.role,
      content: row.content,
      createdAt: toIso(row.created_at),
    }));
  }

  async getActiveLead(waId: string): Promise<LeadRecord | null> {
    const result = await this.pool.query<LeadRow>(
      `SELECT id, wa_id, status, name, company, email, region, service_interest,
              project_summary, handoff_reason, created_at, updated_at, submitted_at
       FROM leads
       WHERE wa_id = $1 AND status = 'open'
       ORDER BY created_at DESC
       LIMIT 1`,
      [waId],
    );
    return result.rows[0] ? mapLeadRow(result.rows[0]) : null;
  }

  async upsertActiveLead(waId: string, patch: Partial<LeadFields>): Promise<LeadRecord> {
    const now = new Date().toISOString();
    return this.withTransaction(async (client) => {
      const existingResult = await client.query<LeadRow>(
        `SELECT id, wa_id, status, name, company, email, region, service_interest,
                project_summary, handoff_reason, created_at, updated_at, submitted_at
         FROM leads
         WHERE wa_id = $1 AND status = 'open'
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [waId],
      );
      const existing = existingResult.rows[0];

      if (!existing) {
        const id = randomUUID();
        const inserted = await client.query<LeadRow>(
          `INSERT INTO leads (
             id, wa_id, status, name, company, email, region, service_interest,
             project_summary, handoff_reason, created_at, updated_at, submitted_at
           ) VALUES ($1, $2, 'open', $3, $4, $5, $6, $7, $8, NULL, $9, $10, NULL)
           RETURNING *`,
          [
            id,
            waId,
            patch.name ?? null,
            patch.company ?? null,
            patch.email ?? null,
            patch.region ?? null,
            patch.serviceInterest ?? null,
            patch.projectSummary ?? null,
            now,
            now,
          ],
        );
        return mapLeadRow(inserted.rows[0]);
      }

      const updated = await client.query<LeadRow>(
        `UPDATE leads
         SET name = $1,
             company = $2,
             email = $3,
             region = $4,
             service_interest = $5,
             project_summary = $6,
             updated_at = $7
         WHERE id = $8
         RETURNING *`,
        [
          patch.name !== undefined ? patch.name : existing.name,
          patch.company !== undefined ? patch.company : existing.company,
          patch.email !== undefined ? patch.email : existing.email,
          patch.region !== undefined ? patch.region : existing.region,
          patch.serviceInterest !== undefined
            ? patch.serviceInterest
            : existing.service_interest,
          patch.projectSummary !== undefined
            ? patch.projectSummary
            : existing.project_summary,
          now,
          existing.id,
        ],
      );
      return mapLeadRow(updated.rows[0]);
    });
  }

  async markLeadSubmitted(leadId: string, reason: string): Promise<LeadRecord> {
    const now = new Date().toISOString();
    const result = await this.pool.query<LeadRow>(
      `UPDATE leads
       SET status = 'submitted',
           handoff_reason = $1,
           updated_at = $2,
           submitted_at = $3
       WHERE id = $4
       RETURNING *`,
      [reason, now, now, leadId],
    );
    if (!result.rows[0]) {
      throw new Error(`Lead not found: ${leadId}`);
    }
    return mapLeadRow(result.rows[0]);
  }

  async replaceKbChunks(chunks: KbChunkInput[]): Promise<void> {
    const now = new Date().toISOString();
    await this.withTransaction(async (client) => {
      await client.query('DELETE FROM kb_chunks');
      const batchSize = 100;
      for (let i = 0; i < chunks.length; i += batchSize) {
        const batch = chunks.slice(i, i + batchSize);
        const values: unknown[] = [];
        const placeholders: string[] = [];
        batch.forEach((chunk, idx) => {
          const offset = idx * 6;
          placeholders.push(
            `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6})`,
          );
          values.push(
            chunk.url,
            chunk.title,
            chunk.chunkIndex ?? i + idx,
            chunk.content,
            JSON.stringify(chunk.embedding),
            now,
          );
        });
        await client.query(
          `INSERT INTO kb_chunks (url, title, chunk_index, content, embedding_json, created_at)
           VALUES ${placeholders.join(', ')}`,
          values,
        );
      }
    });
  }

  async getAllKbChunks(): Promise<KbChunkRecord[]> {
    const result = await this.pool.query<KbChunkRow>(
      `SELECT id, url, title, chunk_index, content, embedding_json, created_at
       FROM kb_chunks
       ORDER BY id ASC`,
    );
    return result.rows.map((row) => ({
      id: row.id,
      url: row.url,
      title: row.title,
      chunkIndex: row.chunk_index,
      content: row.content,
      embedding: parseEmbedding(row.embedding_json),
      createdAt: toIso(row.created_at),
    }));
  }

  async purgeOldMessages(olderThanIso: string): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM messages WHERE created_at < $1`,
      [olderThanIso],
    );
    return result.rowCount ?? 0;
  }
}
