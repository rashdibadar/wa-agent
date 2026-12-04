import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { openDatabase } from '../../src/db/sqlite.js';
import { SqliteAgentRepository } from '../../src/repositories/sqlite-repo.js';

describe('SqliteAgentRepository', () => {
  let db: Database.Database;
  let repo: SqliteAgentRepository;

  beforeEach(() => {
    db = openDatabase(':memory:');
    repo = new SqliteAgentRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  describe('markMessageProcessed', () => {
    it('returns true on first insert and false for duplicates', () => {
      expect(repo.markMessageProcessed('wamid.1')).toBe(true);
      expect(repo.markMessageProcessed('wamid.1')).toBe(false);
      expect(repo.markMessageProcessed('wamid.2')).toBe(true);
    });
  });

  describe('leads lifecycle', () => {
    it('creates an open lead, updates incrementally, and starts fresh after submission', () => {
      const waId = '447700900123';

      expect(repo.getActiveLead(waId)).toBeNull();

      const created = repo.upsertActiveLead(waId, {
        name: 'Ada Lovelace',
        company: 'Analytical Engines Ltd',
      });

      expect(created.waId).toBe(waId);
      expect(created.status).toBe('open');
      expect(created.name).toBe('Ada Lovelace');
      expect(created.company).toBe('Analytical Engines Ltd');
      expect(created.email).toBeNull();
      expect(created.submittedAt).toBeNull();

      const updated = repo.upsertActiveLead(waId, {
        email: 'ada@analytical.example',
        region: 'UK',
        serviceInterest: 'Brand Strategy',
      });

      expect(updated.id).toBe(created.id);
      expect(updated.name).toBe('Ada Lovelace');
      expect(updated.company).toBe('Analytical Engines Ltd');
      expect(updated.email).toBe('ada@analytical.example');
      expect(updated.region).toBe('UK');
      expect(updated.serviceInterest).toBe('Brand Strategy');

      const active = repo.getActiveLead(waId);
      expect(active).not.toBeNull();
      expect(active?.id).toBe(created.id);

      const submitted = repo.markLeadSubmitted(created.id, 'qualified_lead');
      expect(submitted.id).toBe(created.id);
      expect(submitted.status).toBe('submitted');
      expect(submitted.handoffReason).toBe('qualified_lead');
      expect(submitted.submittedAt).toEqual(expect.any(String));

      expect(repo.getActiveLead(waId)).toBeNull();

      const nextLead = repo.upsertActiveLead(waId, {
        name: 'Ada Lovelace',
        projectSummary: 'New Q3 campaign',
      });

      expect(nextLead.id).not.toBe(created.id);
      expect(nextLead.status).toBe('open');
      expect(nextLead.projectSummary).toBe('New Q3 campaign');
      expect(nextLead.email).toBeNull();
    });

    it('throws when marking an unknown lead id as submitted', () => {
      expect(() => repo.markLeadSubmitted('missing-id', 'qualified_lead')).toThrow();
    });
  });

  describe('messages and retention', () => {
    it('returns recent messages in chronological order capped at limit', () => {
      const waId = '447700900456';
      const otherWaId = '447700900999';

      repo.appendMessage(waId, 'user', 'First');
      repo.appendMessage(waId, 'assistant', 'Second');
      repo.appendMessage(otherWaId, 'user', 'Unrelated');
      repo.appendMessage(waId, 'user', 'Third');
      repo.appendMessage(waId, 'assistant', 'Fourth');

      const recent = repo.getRecentMessages(waId, 3);
      expect(recent).toHaveLength(3);
      expect(recent.map((m) => ({ role: m.role, content: m.content }))).toEqual([
        { role: 'assistant', content: 'Second' },
        { role: 'user', content: 'Third' },
        { role: 'assistant', content: 'Fourth' },
      ]);
      expect(repo.getRecentMessages(waId, 0)).toEqual([]);
    });

    it('purges messages older than the provided ISO timestamp', () => {
      const waId = '447700900789';
      db.prepare(
        `INSERT INTO messages (wa_id, role, content, created_at) VALUES (?, ?, ?, ?)`,
      ).run(waId, 'user', 'Old message', '2026-01-01T00:00:00.000Z');
      db.prepare(
        `INSERT INTO messages (wa_id, role, content, created_at) VALUES (?, ?, ?, ?)`,
      ).run(waId, 'assistant', 'Recent message', '2026-12-01T00:00:00.000Z');

      const deleted = repo.purgeOldMessages('2026-06-01T00:00:00.000Z');
      expect(deleted).toBe(1);

      const remaining = repo.getRecentMessages(waId, 10);
      expect(remaining.map((m) => m.content)).toEqual(['Recent message']);
    });
  });

  describe('kb chunks', () => {
    it('replaces and retrieves knowledge base chunks with parsed embeddings', () => {
      repo.replaceKbChunks([
        {
          url: 'https://thisiscrowd.com/old',
          title: 'Old Page',
          chunkIndex: 0,
          content: 'Old content',
          embedding: [0.1, 0.2],
        },
      ]);

      repo.replaceKbChunks([
        {
          url: 'https://thisiscrowd.com/services',
          title: 'Services',
          chunkIndex: 0,
          content: 'Global creative and digital agency services.',
          embedding: [0.5, 0.6, 0.7],
        },
        {
          url: 'https://thisiscrowd.com/locations',
          title: 'Locations',
          chunkIndex: 1,
          content: 'London, Dubai, San Francisco, Sydney.',
          embedding: [0.8, 0.1, 0.2],
        },
      ]);

      const chunks = repo.getAllKbChunks();
      expect(chunks).toHaveLength(2);
      expect(chunks[0]).toMatchObject({
        url: 'https://thisiscrowd.com/services',
        title: 'Services',
        chunkIndex: 0,
        content: 'Global creative and digital agency services.',
        embedding: [0.5, 0.6, 0.7],
      });
      expect(chunks[1]).toMatchObject({
        url: 'https://thisiscrowd.com/locations',
        title: 'Locations',
        chunkIndex: 1,
        content: 'London, Dubai, San Francisco, Sydney.',
        embedding: [0.8, 0.1, 0.2],
      });
    });
  });
});
