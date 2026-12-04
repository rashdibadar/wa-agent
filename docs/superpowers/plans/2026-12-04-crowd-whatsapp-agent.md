# Crowd (`thisiscrowd.com`) WhatsApp Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a production-ready WhatsApp AI agent for `thisiscrowd.com` using the Official Meta WhatsApp Cloud API that answers agency/location/case-study questions via RAG, qualifies leads conversationally, and routes them to Slack/CRM.

**Architecture:** A single-process Node.js 20+ TypeScript (Fastify) service backed by SQLite (`better-sqlite3`) for message deduplication, conversation history, lead state, and embedded `thisiscrowd.com` knowledge chunks. Incoming Meta webhooks are HMAC-verified, deduplicated, acknowledged immediately with `200 OK`, and processed asynchronously by an LLM orchestrator with tool-calling for KB search and lead handoff.

**Tech Stack:** Node.js 20+, TypeScript (strict), Fastify, `better-sqlite3`, Vitest, OpenAI-compatible LLM & Embeddings SDK, Official Meta WhatsApp Cloud API (`v21.0`).

**Spec:** `docs/superpowers/specs/2026-12-04-crowd-whatsapp-agent-design.md`

## Global Constraints
- Node.js 20+ with TypeScript `strict: true` and zero runtime `any` leaks on public boundaries.
- Every `POST /webhook/whatsapp` must validate `X-Hub-Signature-256` against the raw request body using `crypto.timingSafeEqual` and return `401` if invalid/missing.
- Every `POST /webhook/whatsapp` must deduplicate by `message.id` and return `200 OK` immediately before async AI processing.
- WhatsApp replies must use WhatsApp-compatible formatting (no `#` headings or markdown tables) and split cleanly at `<= 4096` characters.
- Never hallucinate case studies, office addresses, or pricing; fall back to offering human handoff when KB retrieval has no match.
- Off-WhatsApp human follow-up: bot remains active for Q&A after `submit_lead_and_handoff` fires.

## Review Focus
1. **Tampered or missing `X-Hub-Signature-256` (including multi-byte UTF-8 payloads):** Must reject with `401 Unauthorized` before parsing or queuing (pinned in Task 3 & Task 7).
2. **Duplicate Meta webhook delivery (`message.id` already recorded):** Must return `200 OK` idempotently without triggering a second LLM call or WhatsApp reply (pinned in Task 2 & Task 7).
3. **Status-only webhooks (`statuses[]`) and unsupported media (`audio`/`document`/`image`):** Status webhooks must be ignored silently (`200 OK`); media messages must trigger a polite text-only fallback reply (pinned in Task 6 & Task 7).
4. **Long or markdown-heavy LLM output (`> 4096` chars, `#` headings):** Must normalize formatting and split into `<= 4096`-char bubbles on paragraph/sentence boundaries (pinned in Task 3).
5. **Partial notification failure (Slack succeeds, CRM webhook returns `500` or times out):** Must isolate adapter failures, report per-target status, and never crash the agent turn (pinned in Task 5).

---

## File Structure

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `Dockerfile` — Project setup, scripts, and container build.
- `src/config/env.ts` — Zod-validated environment configuration.
- `src/db/schema.ts`, `src/db/sqlite.ts` — SQLite connection and idempotent table migrations.
- `src/repositories/types.ts`, `src/repositories/sqlite-repo.ts` — Interfaces and SQLite implementation for deduplication, messages, leads, and KB chunks.
- `src/whatsapp/types.ts`, `src/whatsapp/signature.ts`, `src/whatsapp/format.ts`, `src/whatsapp/client.ts` — Meta Cloud API types, HMAC verification, message formatting/splitting, and Graph API sender.
- `src/ai/embeddings.ts`, `src/ai/llm.ts` — Provider-agnostic embeddings and tool-calling chat completion interfaces + OpenAI-compatible implementation.
- `src/kb/chunker.ts`, `src/kb/search.ts`, `src/kb/ingest.ts` — HTML/text chunking, cosine similarity search, and `thisiscrowd.com` sitemap/page ingestion CLI.
- `src/notifications/types.ts`, `src/notifications/slack.ts`, `src/notifications/crm-webhook.ts`, `src/notifications/router.ts` — Lead notification adapters with regional routing and failure isolation.
- `src/agent/prompt.ts`, `src/agent/orchestrator.ts` — System prompt, multilingual query translation, RAG retrieval, tool-call loop (`search_knowledge_base`, `save_lead_details`, `submit_lead_and_handoff`), and media fallback.
- `src/jobs/retention.ts` — Periodic cleanup of expired transcripts per `TRANSCRIPT_RETENTION_DAYS`.
- `src/server.ts`, `src/index.ts` — Fastify app factory (`GET/POST /webhook/whatsapp`, `GET /health`) and process entrypoint.
- `web/crowd-wa-widget.js`, `web/widget-demo.html` — Embeddable `thisiscrowd.com` floating WhatsApp chat widget.

---

### Task 1: Project Scaffolding, Env Config & SQLite Schema

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`
- Create: `src/config/env.ts`
- Create: `src/db/schema.ts`, `src/db/sqlite.ts`
- Test: `tests/db/sqlite.test.ts`

**Interfaces:**
- Produces:
  - `loadEnv(raw?: Record<string, string | undefined>): AppConfig` in `src/config/env.ts`
  - `openDatabase(dbPath: string): Database.Database` in `src/db/sqlite.ts`

- [ ] **Step 1: Initialize project files (`package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`)**

Create `package.json` with dependencies (`fastify`, `better-sqlite3`, `zod`, `openai`, `cheerio`) and devDependencies (`typescript`, `vitest`, `@types/node`, `@types/better-sqlite3`, `tsx`), plus scripts (`dev`, `build`, `start`, `test`, `ingest`). Configure `tsconfig.json` with `"strict": true`, `"module": "NodeNext"`, `"target": "ES2022"`.

- [ ] **Step 2: Write the failing test in `tests/db/sqlite.test.ts`**

```ts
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
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/db/sqlite.test.ts`
Expected: FAIL with module not found (`../../src/db/sqlite.js`).

- [ ] **Step 4: Implement `src/config/env.ts`, `src/db/schema.ts`, and `src/db/sqlite.ts`**

- `loadEnv(raw = process.env): AppConfig` validates `PORT`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `OPENAI_API_KEY`, `LLM_MODEL`, `EMBEDDING_MODEL`, `DB_PATH`, `SLACK_WEBHOOK_URL`, `CRM_WEBHOOK_URL`, `REGIONAL_ROUTES_JSON`, `TRANSCRIPT_RETENTION_DAYS`.
- `openDatabase(dbPath: string)` opens `better-sqlite3` with WAL mode (`pragma('journal_mode = WAL')`) and executes `CREATE TABLE IF NOT EXISTS` statements from `src/db/schema.ts`.

- [ ] **Step 5: Run test to verify it passes and commit**

Run: `npx vitest run tests/db/sqlite.test.ts`
Expected: PASS

```bash
git add package.json tsconfig.json vitest.config.ts .env.example src/config/env.ts src/db/schema.ts src/db/sqlite.ts tests/db/sqlite.test.ts
git commit -m "chore: scaffold project, env config, and sqlite schema"
```

---

### Task 2: Repositories (Deduplication, Messages, Leads & KB Chunks)

**Files:**
- Create: `src/repositories/types.ts`
- Create: `src/repositories/sqlite-repo.ts`
- Test: `tests/repositories/sqlite-repo.test.ts`

**Interfaces:**
- Consumes: `openDatabase` from `src/db/sqlite.ts`
- Produces:
  - `AgentRepository` interface in `src/repositories/types.ts`
  - `SqliteAgentRepository` class in `src/repositories/sqlite-repo.ts` with methods:
    - `markMessageProcessed(messageId: string): boolean` (returns `true` if newly inserted, `false` if duplicate)
    - `appendMessage(waId: string, role: 'user' | 'assistant', content: string): void`
    - `getRecentMessages(waId: string, limit: number): ChatMessage[]`
    - `upsertActiveLead(waId: string, patch: Partial<LeadFields>): LeadRecord`
    - `markLeadSubmitted(leadId: string, reason: string): LeadRecord`
    - `getActiveLead(waId: string): LeadRecord | null`
    - `replaceKbChunks(chunks: KbChunkInput[]): void`
    - `getAllKbChunks(): KbChunkRecord[]`
    - `purgeOldMessages(olderThanIso: string): number`

- [ ] **Step 1: Write the failing test in `tests/repositories/sqlite-repo.test.ts`**

Test:
1. `markMessageProcessed('wamid.1')` returns `true` first time, `false` second time.
2. `upsertActiveLead` creates an open lead, updates fields incrementally, and after `markLeadSubmitted` a subsequent `upsertActiveLead` for the same `waId` creates a fresh open lead.
3. `appendMessage` + `getRecentMessages` returns messages in chronological order capped at `limit`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/repositories/sqlite-repo.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/repositories/types.ts` and `src/repositories/sqlite-repo.ts`**

Use parameterized `better-sqlite3` statements and `INSERT OR IGNORE` for atomic deduplication in `markMessageProcessed`.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `npx vitest run tests/repositories/sqlite-repo.test.ts`
Expected: PASS

```bash
git add src/repositories/types.ts src/repositories/sqlite-repo.ts tests/repositories/sqlite-repo.test.ts
git commit -m "feat: add sqlite repository for dedup, conversations, leads, and kb"
```

---

### Task 3: Meta WhatsApp Cloud API Client, Signature Verification & Formatting

**Files:**
- Create: `src/whatsapp/types.ts`, `src/whatsapp/signature.ts`, `src/whatsapp/format.ts`, `src/whatsapp/client.ts`
- Test: `tests/whatsapp/signature.test.ts`, `tests/whatsapp/format.test.ts`, `tests/whatsapp/client.test.ts`

**Interfaces:**
- Produces:
  - `verifyMetaSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string): boolean` in `src/whatsapp/signature.ts`
  - `formatForWhatsApp(markdown: string): string[]` in `src/whatsapp/format.ts` (converts `#` headings to `*bold*`, strips unsupported tables, splits into `<= 4096` char chunks)
  - `WhatsAppClient` interface & `MetaWhatsAppClient` class in `src/whatsapp/client.ts` with `sendText(to: string, body: string): Promise<void>` and `sendInteractiveButtons(to: string, body: string, buttons: Array<{ id: string; title: string }>): Promise<void>`

- [ ] **Step 1: Write failing tests (`signature.test.ts`, `format.test.ts`, `client.test.ts`)**

- `signature.test.ts`: valid HMAC-SHA256 over UTF-8 multi-byte payload returns `true`; tampered body, wrong secret, or missing `sha256=` prefix returns `false`.
- `format.test.ts`: converts `## Global Offices` to `*Global Offices*`, and splits a 9,000-char string into chunks each `<= 4096` chars without losing content.
- `client.test.ts`: mocks `fetch` and verifies `POST https://graph.facebook.com/v21.0/{phoneId}/messages` payload for text and interactive reply buttons.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/whatsapp`
Expected: FAIL.

- [ ] **Step 3: Implement `types.ts`, `signature.ts`, `format.ts`, and `client.ts`**

Use `crypto.timingSafeEqual` in `signature.ts`. Ensure `formatForWhatsApp` splits on `\n\n`, then `\n`, then space, before hard-splitting at 4096.

- [ ] **Step 4: Run tests to verify they pass and commit**

Run: `npx vitest run tests/whatsapp`
Expected: PASS

```bash
git add src/whatsapp tests/whatsapp
git commit -m "feat: add Meta Cloud API client, HMAC verification, and message formatter"
```

---

### Task 4: Knowledge Base Ingestion & Hybrid Search

**Files:**
- Create: `src/ai/embeddings.ts`
- Create: `src/kb/chunker.ts`, `src/kb/search.ts`, `src/kb/ingest.ts`
- Test: `tests/kb/chunker.test.ts`, `tests/kb/search.test.ts`

**Interfaces:**
- Consumes: `AgentRepository` (`replaceKbChunks`, `getAllKbChunks`)
- Produces:
  - `EmbeddingClient` interface (`embed(texts: string[]): Promise<number[][]>`) in `src/ai/embeddings.ts`
  - `chunkDocument(doc: { url: string; title: string; text: string }, maxChars?: number, overlap?: number): TextChunk[]` in `src/kb/chunker.ts`
  - `searchKnowledgeBase(queryEmbedding: number[], queryText: string, chunks: KbChunkRecord[], topK?: number): KbSearchResult[]` in `src/kb/search.ts`
  - `ingestSite(options: { baseUrl: string; repo: AgentRepository; embeddings: EmbeddingClient }): Promise<number>` in `src/kb/ingest.ts`

- [ ] **Step 1: Write failing tests (`chunker.test.ts`, `search.test.ts`)**

- `chunker.test.ts`: splits long text into overlapping chunks `<= maxChars` preserving `url` and `title`.
- `search.test.ts`: ranks chunks using cosine similarity + lightweight keyword boost so exact location/case-study matches surface in `topK`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/kb`
Expected: FAIL.

- [ ] **Step 3: Implement `embeddings.ts`, `chunker.ts`, `search.ts`, and `ingest.ts`**

In `ingest.ts`, fetch `sitemap.xml` (falling back to curated seed paths `/`, `/services`, `/work`, `/locations`, `/about`, `/contact`), strip nav/footer boilerplate with `cheerio`, chunk, embed in batches, and call `repo.replaceKbChunks`.

- [ ] **Step 4: Run tests to verify they pass and commit**

Run: `npx vitest run tests/kb`
Expected: PASS

```bash
git add src/ai/embeddings.ts src/kb tests/kb
git commit -m "feat: add KB chunker, hybrid vector search, and site ingestion CLI"
```

---

### Task 5: Lead Notification & Regional Routing Adapters

**Files:**
- Create: `src/notifications/types.ts`, `src/notifications/slack.ts`, `src/notifications/crm-webhook.ts`, `src/notifications/router.ts`
- Test: `tests/notifications/router.test.ts`

**Interfaces:**
- Produces:
  - `LeadNotificationPayload` in `src/notifications/types.ts`
  - `NotificationRouter` class in `src/notifications/router.ts` with `notify(payload: LeadNotificationPayload): Promise<NotificationResult[]>`

- [ ] **Step 1: Write failing test in `tests/notifications/router.test.ts`**

Test:
1. Routes to region-specific Slack webhook when `region` matches `REGIONAL_ROUTES_JSON`, falling back to default `SLACK_WEBHOOK_URL`.
2. When Slack returns `500` and CRM webhook returns `200`, `notify()` resolves with `[{ target: 'slack', ok: false, ... }, { target: 'crm', ok: true }]` without throwing.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/notifications/router.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `types.ts`, `slack.ts`, `crm-webhook.ts`, and `router.ts`**

Use `Promise.allSettled` across configured adapters with `AbortSignal.timeout(5000)` on `fetch`.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `npx vitest run tests/notifications/router.test.ts`
Expected: PASS

```bash
git add src/notifications tests/notifications
git commit -m "feat: add Slack and CRM webhook lead notification router"
```

---

### Task 6: Agent Orchestrator (Multilingual RAG, Lead Tools & Media Fallback)

**Files:**
- Create: `src/ai/llm.ts`
- Create: `src/agent/prompt.ts`, `src/agent/orchestrator.ts`
- Test: `tests/agent/orchestrator.test.ts`

**Interfaces:**
- Consumes: `AgentRepository`, `WhatsAppClient`, `EmbeddingClient`, `searchKnowledgeBase`, `NotificationRouter`, `formatForWhatsApp`
- Produces:
  - `LlmClient` interface in `src/ai/llm.ts`
  - `AgentOrchestrator` class in `src/agent/orchestrator.ts` with `handleInboundEvent(event: InboundWhatsAppMessage): Promise<void>`

- [ ] **Step 1: Write failing test in `tests/agent/orchestrator.test.ts`**

Test with mocked `LlmClient`, `EmbeddingClient`, `WhatsAppClient`, and `NotificationRouter`:
1. **Unsupported media (`audio`/`document`/`image`):** Sends polite text-only fallback via `WhatsAppClient.sendText` without calling LLM.
2. **Agency Q&A:** Retrieves KB chunks and sends formatted reply; stays grounded.
3. **Lead capture & handoff:** Executes `save_lead_details` then `submit_lead_and_handoff` tool calls, persists lead, invokes `NotificationRouter.notify`, and still answers a follow-up Q&A message from the same `waId` (off-WhatsApp follow-up rule).
4. **First-touch greeting:** Sends interactive quick-reply buttons (`Services`, `Global Offices`, `Start a Project`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/agent/orchestrator.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/ai/llm.ts`, `src/agent/prompt.ts`, and `src/agent/orchestrator.ts`**

Include tool definitions (`search_knowledge_base`, `save_lead_details`, `submit_lead_and_handoff`), enforce `name` + (`email` or `wa_id`) + `summary` on qualified lead submission (while allowing `handoff_reason === 'human_requested'` with `wa_id` + summary), and instruct the LLM to translate non-English queries for KB lookup while replying in the visitor's language.

- [ ] **Step 4: Run test to verify it passes and commit**

Run: `npx vitest run tests/agent/orchestrator.test.ts`
Expected: PASS

```bash
git add src/ai/llm.ts src/agent tests/agent
git commit -m "feat: add agent orchestrator with RAG, lead tools, and media fallback"
```

---

### Task 7: Fastify Webhook Server, Retention Job, Website Widget & Docker

**Files:**
- Create: `src/jobs/retention.ts`, `src/server.ts`, `src/index.ts`
- Create: `web/crowd-wa-widget.js`, `web/widget-demo.html`
- Create: `Dockerfile`
- Test: `tests/server.test.ts`

**Interfaces:**
- Consumes: `loadEnv`, `openDatabase`, `SqliteAgentRepository`, `verifyMetaSignature`, `AgentOrchestrator`
- Produces: `buildServer(deps: ServerDeps): FastifyInstance` in `src/server.ts`

- [ ] **Step 1: Write failing test in `tests/server.test.ts`**

Use Fastify's `app.inject()` to test:
1. `GET /webhook/whatsapp` returns `200` with `hub.challenge` when `hub.verify_token` matches, and `403` otherwise.
2. `POST /webhook/whatsapp` with invalid/missing `X-Hub-Signature-256` returns `401`.
3. `POST /webhook/whatsapp` with valid signature and a `statuses[]` payload returns `200` without invoking orchestrator.
4. `POST /webhook/whatsapp` with valid signature and a new `message.id` returns `200` and invokes orchestrator once; re-posting the exact same `message.id` returns `200` without invoking orchestrator a second time.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/server.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `retention.ts`, `server.ts`, `index.ts`, `web/crowd-wa-widget.js`, `web/widget-demo.html`, and `Dockerfile`**

Configure Fastify raw-body capture on `/webhook/whatsapp` so HMAC verification runs against exact bytes. Dispatch `orchestrator.handleInboundEvent(...)` asynchronously with error logging after `markMessageProcessed` returns `true` and before/as `200 OK` is sent.

- [ ] **Step 4: Run full test suite and typecheck**

Run: `npx vitest run && npx tsc --noEmit`
Expected: All tests PASS, zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add src/jobs src/server.ts src/index.ts web Dockerfile tests/server.test.ts
git commit -m "feat: add Fastify webhook server, retention job, widget, and Dockerfile"
```
