import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { OpenAiEmbeddingClient, type EmbeddingClient } from '../ai/embeddings.js';
import { createRepositoryFromConfig } from '../repositories/factory.js';
import type { AgentRepository, KbChunkInput } from '../repositories/types.js';
import { chunkDocument, type TextChunk } from './chunker.js';

export const DEFAULT_SEED_PATHS = [
  '/',
  '/services',
  '/work',
  '/locations',
  '/about',
  '/contact',
] as const;

const DEFAULT_BASE_URL = 'https://thisiscrowd.com';
const DEFAULT_BATCH_SIZE = 64;
const DEFAULT_MAX_PAGES = 100;
const DEFAULT_MAX_CHILD_SITEMAPS = 10;

const SKIPPED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.svg',
  '.webp',
  '.ico',
  '.xml',
  '.css',
  '.js',
  '.json',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.mp4',
  '.webm',
  '.mp3',
  '.zip',
]);

export interface IngestSiteOptions {
  baseUrl: string;
  repo: AgentRepository;
  embeddings: EmbeddingClient;
  fetchFn?: typeof fetch;
  batchSize?: number;
  maxChars?: number;
  overlap?: number;
  maxPages?: number;
}

export interface ExtractedPage {
  url: string;
  title: string;
  text: string;
}

function isHtmlCandidateUrl(rawUrl: string, expectedOrigin: string): string | null {
  try {
    const parsed = new URL(rawUrl, expectedOrigin);
    if (parsed.origin !== expectedOrigin) {
      return null;
    }
    parsed.hash = '';
    const ext = path.posix.extname(parsed.pathname.toLowerCase());
    if (ext && SKIPPED_EXTENSIONS.has(ext)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchText(
  fetchFn: typeof fetch,
  url: string,
): Promise<{ ok: boolean; contentType: string; body: string }> {
  try {
    const response = await fetchFn(url, {
      headers: {
        'user-agent': 'crowd-whatsapp-agent-kb-ingest/1.0',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return { ok: false, contentType: '', body: '' };
    }
    const contentType = response.headers.get('content-type') ?? '';
    const body = await response.text();
    return { ok: true, contentType, body };
  } catch {
    return { ok: false, contentType: '', body: '' };
  }
}

function parseSitemapUrls(xml: string, expectedOrigin: string): {
  childSitemaps: string[];
  pageUrls: string[];
} {
  const $ = cheerio.load(xml, { xmlMode: true });
  const childSitemaps: string[] = [];
  const pageUrls: string[] = [];

  $('sitemap loc').each((_, el) => {
    const loc = $(el).text().trim();
    if (loc) {
      try {
        const parsed = new URL(loc, expectedOrigin);
        if (parsed.origin === expectedOrigin) {
          childSitemaps.push(parsed.toString());
        }
      } catch {
        // Ignore malformed sitemap loc
      }
    }
  });

  const urlSelector = $('url loc').length > 0 ? 'url loc' : 'loc';
  if (childSitemaps.length === 0 || $('url loc').length > 0) {
    $(urlSelector).each((_, el) => {
      const normalized = isHtmlCandidateUrl($(el).text().trim(), expectedOrigin);
      if (normalized) {
        pageUrls.push(normalized);
      }
    });
  }

  return { childSitemaps, pageUrls };
}

/**
 * Discovers crawlable page URLs from `sitemap.xml`, falling back to curated seed paths.
 */
export async function discoverSiteUrls(
  baseUrl: string,
  fetchFn: typeof fetch = fetch,
  maxPages = DEFAULT_MAX_PAGES,
): Promise<string[]> {
  const origin = new URL(baseUrl).origin;
  const sitemapUrl = new URL('/sitemap.xml', origin).toString();
  const discovered = new Set<string>();

  const rootSitemap = await fetchText(fetchFn, sitemapUrl);
  if (rootSitemap.ok && rootSitemap.body.trim().length > 0) {
    const { childSitemaps, pageUrls } = parseSitemapUrls(rootSitemap.body, origin);
    for (const url of pageUrls) {
      discovered.add(url);
      if (discovered.size >= maxPages) {
        break;
      }
    }

    for (const childUrl of childSitemaps.slice(0, DEFAULT_MAX_CHILD_SITEMAPS)) {
      if (discovered.size >= maxPages) {
        break;
      }
      const childRes = await fetchText(fetchFn, childUrl);
      if (!childRes.ok) {
        continue;
      }
      const parsedChild = parseSitemapUrls(childRes.body, origin);
      for (const url of parsedChild.pageUrls) {
        discovered.add(url);
        if (discovered.size >= maxPages) {
          break;
        }
      }
    }
  }

  if (discovered.size === 0) {
    for (const seedPath of DEFAULT_SEED_PATHS) {
      discovered.add(new URL(seedPath, origin).toString());
    }
  }

  return Array.from(discovered).slice(0, maxPages);
}

/**
 * Strips navigation, footer, and script boilerplate from HTML and extracts clean text.
 */
export function extractPageContent(html: string, url: string): ExtractedPage {
  const $ = cheerio.load(html);

  const title = $('title').first().text().trim() || $('h1').first().text().trim() || url;

  $(
    [
      'script',
      'style',
      'noscript',
      'svg',
      'nav',
      'footer',
      'header',
      'aside',
      'iframe',
      'form',
      '[role="navigation"]',
      '[role="banner"]',
      '[role="contentinfo"]',
    ].join(', '),
  ).remove();

  $('h1, h2, h3, h4, h5, h6, p, li, div, section, article, blockquote, pre, tr, td, th, br').after(
    '\n',
  );

  const mainText = $('main').first().text().trim();
  const bodyText = $('body').text().trim();
  const text = mainText.length >= 100 ? mainText : bodyText;

  return { url, title, text };
}

/**
 * Crawls `baseUrl`, strips HTML boilerplate, chunks documents, embeds them in batches,
 * and replaces all knowledge base chunks in `repo`.
 */
export async function ingestSite(options: IngestSiteOptions): Promise<number> {
  const fetchFn = options.fetchFn ?? fetch;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;

  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error('batchSize must be a positive integer');
  }

  const urls = await discoverSiteUrls(options.baseUrl, fetchFn, maxPages);
  const allChunks: TextChunk[] = [];

  for (const url of urls) {
    const res = await fetchText(fetchFn, url);
    if (!res.ok || res.body.trim().length === 0) {
      continue;
    }

    if (
      res.contentType &&
      !res.contentType.toLowerCase().includes('text/html') &&
      !res.contentType.toLowerCase().includes('application/xhtml+xml')
    ) {
      continue;
    }

    const page = extractPageContent(res.body, url);
    const chunks = chunkDocument(page, options.maxChars, options.overlap);
    allChunks.push(...chunks);
  }

  if (allChunks.length === 0) {
    throw new Error(
      `No knowledge base chunks extracted from ${options.baseUrl}; aborting KB replacement.`,
    );
  }

  const kbInputs: KbChunkInput[] = [];

  for (let i = 0; i < allChunks.length; i += batchSize) {
    const batch = allChunks.slice(i, i + batchSize);
    const embeddings = await options.embeddings.embed(batch.map((chunk) => chunk.content));
    if (embeddings.length !== batch.length) {
      throw new Error(
        `Embedding count mismatch: expected ${batch.length}, received ${embeddings.length}`,
      );
    }

    for (let j = 0; j < batch.length; j += 1) {
      const chunk = batch[j];
      kbInputs.push({
        url: chunk.url,
        title: chunk.title,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        embedding: embeddings[j],
      });
    }
  }

  if (kbInputs.length === 0) {
    throw new Error(
      `No knowledge base inputs generated from ${options.baseUrl}; aborting KB replacement.`,
    );
  }

  await options.repo.replaceKbChunks(kbInputs);
  return kbInputs.length;
}

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

const cliEnvSchema = z.object({
  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY is required'),
  EMBEDDING_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default('text-embedding-3-small'),
  ),
  DB_PATH: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default('./data/wa-agent.sqlite'),
  ),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  KB_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().default(DEFAULT_BASE_URL)),
});

function parseCliBaseUrl(argv: string[], fallbackUrl: string): string {
  for (const arg of argv) {
    if (arg.startsWith('--url=')) {
      return arg.slice('--url='.length);
    }
    if (!arg.startsWith('-')) {
      return arg;
    }
  }
  return fallbackUrl;
}

async function runCli(): Promise<void> {
  const env = cliEnvSchema.parse(process.env);
  const baseUrl = parseCliBaseUrl(process.argv.slice(2), env.KB_BASE_URL);
  const repoHandle = await createRepositoryFromConfig({
    DATABASE_URL: env.DATABASE_URL,
    DB_PATH: env.DB_PATH,
  });

  try {
    const embeddings = new OpenAiEmbeddingClient({
      apiKey: env.OPENAI_API_KEY,
      model: env.EMBEDDING_MODEL,
    });

    const count = await ingestSite({
      baseUrl,
      repo: repoHandle.repository,
      embeddings,
    });

    const target = repoHandle.driver === 'postgres' ? 'Neon Postgres (DATABASE_URL)' : env.DB_PATH;
    console.log(`Ingested ${count} knowledge base chunks from ${baseUrl} into ${target}`);
  } finally {
    await repoHandle.close();
  }
}

function isExecutedAsCli(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }

  const currentFile = fileURLToPath(import.meta.url);
  try {
    return fs.realpathSync(entry) === fs.realpathSync(currentFile);
  } catch {
    return path.resolve(entry) === currentFile;
  }
}

if (isExecutedAsCli()) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Knowledge base ingestion failed: ${message}`);
    process.exitCode = 1;
  });
}
