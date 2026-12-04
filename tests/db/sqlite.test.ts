import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../../src/db/sqlite.js';

describe('openDatabase', () => {
  it('creates all required tables idempotently', () => {
    const db = openDatabase(':memory:');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'processed_messages',
        'conversations',
        'messages',
        'leads',
        'kb_chunks',
      ]),
    );
    db.close();
  });

  it('enables WAL mode on disk and runs idempotently across reopens', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-db-'));
    const dbPath = path.join(tmpDir, 'nested', 'test.sqlite');

    try {
      const db1 = openDatabase(dbPath);
      const journalMode = db1.pragma('journal_mode', { simple: true });
      expect(journalMode).toBe('wal');
      db1.close();

      const db2 = openDatabase(dbPath);
      const tables = db2
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all() as { name: string }[];
      expect(tables.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          'processed_messages',
          'conversations',
          'messages',
          'leads',
          'kb_chunks',
        ]),
      );
      db2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
