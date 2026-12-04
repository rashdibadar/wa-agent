import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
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
  created_at: string;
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
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
}

interface KbChunkRow {
  id: number;
  url: string;
  title: string;
  chunk_index: number;
  content: string;
  embedding_json: string;
  created_at: string;
}

function mapMessageRow(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    waId: row.wa_id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  };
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
  };
}

function parseEmbedding(rawJson: string): number[] {
  const parsed: unknown = JSON.parse(rawJson);
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'number')) {
    throw new Error('Invalid embedding_json stored in kb_chunks');
  }
  return parsed;
}

function mapKbChunkRow(row: KbChunkRow): KbChunkRecord {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    chunkIndex: row.chunk_index,
    content: row.content,
    embedding: parseEmbedding(row.embedding_json),
    createdAt: row.created_at,
  };
}

/**
 * SQLite-backed implementation of {@link AgentRepository} using `better-sqlite3`.
 */
export class SqliteAgentRepository implements AgentRepository {
  private readonly stmtMarkProcessed: Database.Statement<[string, string]>;
  private readonly stmtUpsertConversation: Database.Statement<[string, string, string]>;
  private readonly stmtInsertMessage: Database.Statement<[string, MessageRole, string, string]>;
  private readonly stmtGetRecentMessages: Database.Statement<[string, number], MessageRow>;
  private readonly stmtGetActiveLead: Database.Statement<[string], LeadRow>;
  private readonly stmtGetLeadById: Database.Statement<[string], LeadRow>;
  private readonly stmtInsertLead: Database.Statement<
    [
      string,
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string,
      string,
    ]
  >;
  private readonly stmtUpdateLead: Database.Statement<
    [
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string,
      string,
    ]
  >;
  private readonly stmtMarkLeadSubmitted: Database.Statement<[string, string, string, string]>;
  private readonly stmtDeleteKbChunks: Database.Statement<[]>;
  private readonly stmtInsertKbChunk: Database.Statement<
    [string, string, number, string, string, string]
  >;
  private readonly stmtGetAllKbChunks: Database.Statement<[], KbChunkRow>;
  private readonly stmtPurgeOldMessages: Database.Statement<[string]>;

  constructor(private readonly db: Database.Database) {
    this.stmtMarkProcessed = db.prepare(
      `INSERT OR IGNORE INTO processed_messages (message_id, processed_at) VALUES (?, ?)`,
    );
    this.stmtUpsertConversation = db.prepare(
      `INSERT INTO conversations (wa_id, created_at, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(wa_id) DO UPDATE SET updated_at = excluded.updated_at`,
    );
    this.stmtInsertMessage = db.prepare(
      `INSERT INTO messages (wa_id, role, content, created_at) VALUES (?, ?, ?, ?)`,
    );
    this.stmtGetRecentMessages = db.prepare(
      `SELECT id, wa_id, role, content, created_at
       FROM messages
       WHERE wa_id = ?
       ORDER BY id DESC
       LIMIT ?`,
    );
    this.stmtGetActiveLead = db.prepare(
      `SELECT id, wa_id, status, name, company, email, region, service_interest,
              project_summary, handoff_reason, created_at, updated_at, submitted_at
       FROM leads
       WHERE wa_id = ? AND status = 'open'
       ORDER BY created_at DESC
       LIMIT 1`,
    );
    this.stmtGetLeadById = db.prepare(
      `SELECT id, wa_id, status, name, company, email, region, service_interest,
              project_summary, handoff_reason, created_at, updated_at, submitted_at
       FROM leads
       WHERE id = ?
       LIMIT 1`,
    );
    this.stmtInsertLead = db.prepare(
      `INSERT INTO leads (
         id, wa_id, status, name, company, email, region,
         service_interest, project_summary, created_at, updated_at
       ) VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.stmtUpdateLead = db.prepare(
      `UPDATE leads
       SET name = ?, company = ?, email = ?, region = ?,
           service_interest = ?, project_summary = ?, updated_at = ?
       WHERE id = ?`,
    );
    this.stmtMarkLeadSubmitted = db.prepare(
      `UPDATE leads
       SET status = 'submitted', handoff_reason = ?, updated_at = ?, submitted_at = ?
       WHERE id = ?`,
    );
    this.stmtDeleteKbChunks = db.prepare(`DELETE FROM kb_chunks`);
    this.stmtInsertKbChunk = db.prepare(
      `INSERT INTO kb_chunks (url, title, chunk_index, content, embedding_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    this.stmtGetAllKbChunks = db.prepare(
      `SELECT id, url, title, chunk_index, content, embedding_json, created_at
       FROM kb_chunks
       ORDER BY id ASC`,
    );
    this.stmtPurgeOldMessages = db.prepare(`DELETE FROM messages WHERE created_at < ?`);
  }

  markMessageProcessed(messageId: string): boolean {
    const info = this.stmtMarkProcessed.run(messageId, new Date().toISOString());
    return info.changes > 0;
  }

  appendMessage(waId: string, role: MessageRole, content: string): void {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.stmtUpsertConversation.run(waId, now, now);
      this.stmtInsertMessage.run(waId, role, content, now);
    });
    tx();
  }

  getRecentMessages(waId: string, limit: number): ChatMessage[] {
    if (limit <= 0) {
      return [];
    }
    const rows = this.stmtGetRecentMessages.all(waId, limit);
    return rows.reverse().map(mapMessageRow);
  }

  upsertActiveLead(waId: string, patch: Partial<LeadFields>): LeadRecord {
    const tx = this.db.transaction((): LeadRecord => {
      const now = new Date().toISOString();
      const existing = this.stmtGetActiveLead.get(waId);

      if (!existing) {
        const id = crypto.randomUUID();
        this.stmtInsertLead.run(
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
        );
        const created = this.stmtGetLeadById.get(id);
        if (!created) {
          throw new Error(`Failed to load newly inserted lead: ${id}`);
        }
        return mapLeadRow(created);
      }

      const nextName = patch.name !== undefined ? patch.name : existing.name;
      const nextCompany = patch.company !== undefined ? patch.company : existing.company;
      const nextEmail = patch.email !== undefined ? patch.email : existing.email;
      const nextRegion = patch.region !== undefined ? patch.region : existing.region;
      const nextServiceInterest =
        patch.serviceInterest !== undefined ? patch.serviceInterest : existing.service_interest;
      const nextProjectSummary =
        patch.projectSummary !== undefined ? patch.projectSummary : existing.project_summary;

      this.stmtUpdateLead.run(
        nextName,
        nextCompany,
        nextEmail,
        nextRegion,
        nextServiceInterest,
        nextProjectSummary,
        now,
        existing.id,
      );

      const updated = this.stmtGetLeadById.get(existing.id);
      if (!updated) {
        throw new Error(`Failed to reload updated lead: ${existing.id}`);
      }
      return mapLeadRow(updated);
    });

    return tx();
  }

  markLeadSubmitted(leadId: string, reason: string): LeadRecord {
    const tx = this.db.transaction((): LeadRecord => {
      const now = new Date().toISOString();
      const info = this.stmtMarkLeadSubmitted.run(reason, now, now, leadId);
      if (info.changes === 0) {
        throw new Error(`Lead not found: ${leadId}`);
      }
      const updated = this.stmtGetLeadById.get(leadId);
      if (!updated) {
        throw new Error(`Failed to reload submitted lead: ${leadId}`);
      }
      return mapLeadRow(updated);
    });

    return tx();
  }

  getActiveLead(waId: string): LeadRecord | null {
    const row = this.stmtGetActiveLead.get(waId);
    return row ? mapLeadRow(row) : null;
  }

  replaceKbChunks(chunks: KbChunkInput[]): void {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.stmtDeleteKbChunks.run();
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        this.stmtInsertKbChunk.run(
          chunk.url,
          chunk.title,
          chunk.chunkIndex ?? i,
          chunk.content,
          JSON.stringify(chunk.embedding),
          now,
        );
      }
    });
    tx();
  }

  getAllKbChunks(): KbChunkRecord[] {
    return this.stmtGetAllKbChunks.all().map(mapKbChunkRow);
  }

  purgeOldMessages(olderThanIso: string): number {
    const info = this.stmtPurgeOldMessages.run(olderThanIso);
    return info.changes;
  }
}
