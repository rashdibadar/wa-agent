import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { OpenAiEmbeddingClient, type EmbeddingClient } from '../../src/ai/embeddings.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { DEFAULT_SEED_PATHS, ingestSite } from '../../src/kb/ingest.js';
import { SqliteAgentRepository } from '../../src/repositories/sqlite-repo.js';

function htmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function xmlResponse(xml: string): Response {
  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
}

describe('ingestSite', () => {
  let db: Database.Database;
  let repo: SqliteAgentRepository;

  beforeEach(() => {
    db = openDatabase(':memory:');
    repo = new SqliteAgentRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it('parses sitemap.xml, strips nav/footer boilerplate, embeds in batches, and replaces KB chunks', async () => {
    const fetchFn: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url === 'https://thisiscrowd.com/sitemap.xml') {
        return xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>
          <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <url><loc>https://thisiscrowd.com/services</loc></url>
            <url><loc>https://thisiscrowd.com/locations</loc></url>
            <url><loc>https://external.example.com/ignored</loc></url>
            <url><loc>https://thisiscrowd.com/brochure.pdf</loc></url>
          </urlset>`);
      }

      if (url === 'https://thisiscrowd.com/services') {
        return htmlResponse(`
          <html>
            <head><title>Crowd Services</title></head>
            <body>
              <nav><a href="/about">Nav Link Should Disappear</a></nav>
              <main>
                <h1>Global Creative Services</h1>
                <p>Crowd provides brand strategy, digital campaigns, web engineering, and social content for international clients across Europe, MENA, North America, and APAC.</p>
              </main>
              <footer>Copyright Crowd Footer Noise</footer>
            </body>
          </html>
        `);
      }

      if (url === 'https://thisiscrowd.com/locations') {
        return htmlResponse(`
          <html>
            <head><title>Crowd Locations</title></head>
            <body>
              <header>Site Header Menu</header>
              <main>
                <h1>Our Studios</h1>
                <p>Find Crowd teams in London, Bournemouth, Dubai, San Francisco, Amsterdam, and Sydney supporting local and global creative projects.</p>
              </main>
              <footer>Privacy Policy Footer</footer>
            </body>
          </html>
        `);
      }

      return new Response('Not Found', { status: 404 });
    });

    const embedSpy = vi.fn(async (texts: string[]) =>
      texts.map((_, idx) => [idx + 1, 0.5]),
    );
    const embeddings: EmbeddingClient = { embed: embedSpy };

    const count = await ingestSite({
      baseUrl: 'https://thisiscrowd.com',
      repo,
      embeddings,
      fetchFn,
      batchSize: 1,
    });

    expect(count).toBe(2);
    expect(embedSpy).toHaveBeenCalledTimes(2);

    const stored = repo.getAllKbChunks();
    expect(stored).toHaveLength(2);
    expect(stored[0].url).toBe('https://thisiscrowd.com/services');
    expect(stored[0].title).toBe('Crowd Services');
    expect(stored[0].content).toContain('Global Creative Services');
    expect(stored[0].content).not.toContain('Nav Link Should Disappear');
    expect(stored[0].content).not.toContain('Copyright Crowd Footer Noise');

    expect(stored[1].url).toBe('https://thisiscrowd.com/locations');
    expect(stored[1].title).toBe('Crowd Locations');
    expect(stored[1].content).toContain('Dubai');
    expect(stored[1].content).not.toContain('Site Header Menu');
    expect(stored[1].content).not.toContain('Privacy Policy Footer');
  });

  it('falls back to curated seed paths when sitemap.xml is unavailable', async () => {
    const requestedUrls: string[] = [];
    const fetchFn: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.endsWith('/sitemap.xml')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url === 'https://thisiscrowd.com/about') {
        return htmlResponse(`
          <html>
            <head><title>About Crowd</title></head>
            <body><p>Independent global creative agency founded in the UK.</p></body>
          </html>
        `);
      }
      return new Response('Not Found', { status: 404 });
    });

    const embeddings: EmbeddingClient = {
      embed: async (texts) => texts.map(() => [0.25, 0.75]),
    };

    const count = await ingestSite({
      baseUrl: 'https://thisiscrowd.com',
      repo,
      embeddings,
      fetchFn,
    });

    expect(count).toBe(1);
    for (const seed of DEFAULT_SEED_PATHS) {
      expect(requestedUrls).toContain(`https://thisiscrowd.com${seed}`);
    }
    const stored = repo.getAllKbChunks();
    expect(stored).toHaveLength(1);
    expect(stored[0].url).toBe('https://thisiscrowd.com/about');
  });

  it('throws and preserves existing KB chunks when a crawl produces 0 chunks', async () => {
    repo.replaceKbChunks([
      {
        url: 'https://thisiscrowd.com/existing',
        title: 'Existing Page',
        chunkIndex: 0,
        content: 'Existing knowledge base content that must remain intact.',
        embedding: [0.5, 0.5],
      },
    ]);

    const fetchFn: typeof fetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const embedSpy = vi.fn(async () => []);
    const embeddings: EmbeddingClient = { embed: embedSpy };

    await expect(
      ingestSite({
        baseUrl: 'https://thisiscrowd.com',
        repo,
        embeddings,
        fetchFn,
      }),
    ).rejects.toThrow();

    expect(embedSpy).not.toHaveBeenCalled();
    const stored = repo.getAllKbChunks();
    expect(stored).toHaveLength(1);
    expect(stored[0].url).toBe('https://thisiscrowd.com/existing');
    expect(stored[0].content).toBe('Existing knowledge base content that must remain intact.');
  });
});

describe('OpenAiEmbeddingClient', () => {
  it('returns embeddings ordered by response index and short-circuits empty input', async () => {
    const createMock = vi.fn(async () => ({
      data: [
        { index: 1, embedding: [0.2, 0.8] },
        { index: 0, embedding: [0.9, 0.1] },
      ],
    }));

    const client = new OpenAiEmbeddingClient({
      apiKey: 'test-key',
      model: 'text-embedding-3-small',
      embeddingsApi: { create: createMock },
    });

    expect(await client.embed([])).toEqual([]);
    expect(createMock).not.toHaveBeenCalled();

    const vectors = await client.embed(['first', 'second']);
    expect(createMock).toHaveBeenCalledWith({
      model: 'text-embedding-3-small',
      input: ['first', 'second'],
    });
    expect(vectors).toEqual([
      [0.9, 0.1],
      [0.2, 0.8],
    ]);
  });
});
