# Crowd (`thisiscrowd.com`) WhatsApp Agent — Design Document

**Date:** 2026-12-04  
**Status:** Approved (Defaults Accepted)  
**Target Workspace:** `/Volumes/Crucial SSD/Local Sites/wa-agent-new`

---

## 1. Intent & Why

Visitors on `thisiscrowd.com` often want quick answers about Crowd's services, global office locations, and relevant case studies without digging through pages or filling out a static contact form. Adding a WhatsApp entry point lets prospects chat naturally on a channel they already use, get immediate grounded answers, and convert into qualified leads routed to Crowd's new-business team.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Website-to-WhatsApp Entry:** Provide a lightweight website widget / `wa.me` deep-link snippet for `thisiscrowd.com` with optional pre-filled greeting context (e.g., page/service of origin).
- **Official WhatsApp Cloud API Integration:** Receive and reply to inbound visitor messages reliably via Meta's Cloud API, with webhook verification, `X-Hub-Signature-256` payload validation, and idempotent message deduplication.
- **Grounded Agency Q&A (RAG):** Index Crowd's public content (services, global offices/locations, case studies, company overview) so the agent answers accurately with links to relevant pages/case studies.
- **Conversational Lead Generation:** Detect buying/project intent and naturally collect key lead details (`name`, `company`, `email`, `region/office`, `service interest`, `project brief/timeline`) using structured LLM tool calls.
- **Lead Routing & Human Handoff:** Deliver captured leads and explicit "speak to a human" requests to Crowd's team via configurable Slack and/or generic CRM webhook adapters.

### Non-Goals (v1)
- Outbound cold messaging or bulk WhatsApp broadcast campaigns (v1 is strictly inbound, user-initiated within Meta's 24-hour customer service window).
- Multi-tenant agency SaaS UI or custom web admin dashboard.
- Full two-way live-chat inbox UI (team notifications go to Slack/email/CRM).

### Anti-Goals
- **No hallucinated facts:** Never invent case studies, client names, office addresses, or fixed pricing. When information is missing from the knowledge base, state that clearly and offer to connect the visitor with Crowd's team.
- **No form-like interrogation:** Do not dump a 6-question checklist in one message; ask for missing lead fields naturally, one or two at a time.
- **No webhook blocking:** Never block Meta's webhook HTTP response on LLM calls (Meta retries if responses take too long).

## 3. Approaches Considered

| Approach | GitHub / Ecosystem | Pros | Trade-offs | Decision |
| :--- | :--- | :--- | :--- | :--- |
| **1. Official Meta WhatsApp Cloud API** | Official Meta Graph API (Node/TS webhook service) | Zero ban risk, verified business profile, interactive quick-reply buttons & list menus, reliable webhooks, free user-initiated 24h service window | Requires Meta Business verification and a dedicated phone number | **Selected** |
| **2. `WhiskeySockets/Baileys`** | ~11.6k+ GitHub stars (pure TS WebSocket) | No Meta approval, ~50 MB RAM, fast setup | Unofficial protocol; Meta updates can break it; ban risk on automated public-facing replies | Rejected |
| **3. `wwebjs/whatsapp-web.js`** | ~22.7k+ GitHub stars (most-starred, Puppeteer) | Largest community, faithful to WhatsApp Web | ~400–500+ MB RAM per Chromium session; same unofficial ban risk | Rejected |

## 4. Architecture & How It Works

### Tech Stack & Deployment Defaults
- **Hosting Model:** Single always-on Node.js 20+ / Docker host with persistent disk (supports `better-sqlite3` and in-process async webhook processing; repository interfaces remain decoupled so Postgres/`pgvector` + external queue can be swapped in later).
- **Language & HTTP Server:** TypeScript (`strict` mode) + Fastify (schema-friendly, raw-body support for Meta HMAC signature verification).
- **Storage:** SQLite (`better-sqlite3`) for conversation state, message deduplication, lead records, and embedded knowledge-base chunks.
- **AI Layer:** Provider-agnostic LLM + Embeddings client interface (defaulting to OpenAI via env config, with clean adapter for Gemini) with tool-calling support.
- **Ingestion:** CLI script (`npm run ingest`) that crawls/parses `thisiscrowd.com` (sitemap + key pages: services, locations, case studies, about) or local markdown/JSON overrides into chunked embeddings.
- **Follow-Up & Notifications:** Off-WhatsApp human follow-up (email/phone). The bot remains available for Q&A after handoff/lead submission. Notifications are delivered via **Slack webhook** and a **generic CRM JSON webhook** (with optional regional routing config by office/region).
- **Non-Text & Multilingual Handling:** `text` and `interactive` (button/list) replies are processed; unsupported media (voice notes, PDFs, images) receive a polite text-only fallback. Non-English queries are translated to English for RAG retrieval and answered in the visitor's language.
- **Lead Rules & Retention:** `submit_lead_and_handoff` requires `name` + (`email` or `wa_id`) + `summary` for qualified leads, while explicit human-handoff requests can fire immediately with `wa_id` + conversation summary. Repeat `wa_id` messages update the active open lead or start a new lead if the prior one was submitted. Configurable `TRANSCRIPT_RETENTION_DAYS` supports periodic cleanup.

### Core Request Flow
1. **Webhook Verification (`GET /webhook/whatsapp`):** Validates `hub.mode === "subscribe"` and `hub.verify_token`, returning `hub.challenge`.
2. **Inbound Message (`POST /webhook/whatsapp`):**
   - Verifies `X-Hub-Signature-256` against the raw request body using `META_APP_SECRET`.
   - Extracts messages; ignores status updates/non-message events gracefully.
   - Deduplicates by `message.id` in SQLite.
   - Immediately returns `200 OK` and enqueues/triggers async message processing.
3. **Agent Turn Processing:**
   - Loads recent conversation history (windowed) and current lead-capture state for the visitor's `wa_id` (phone number).
   - Retrieves top-$k$ relevant knowledge chunks from the `thisiscrowd.com` knowledge base via hybrid/cosine similarity search.
   - Calls the LLM with system instructions (Crowd brand tone, concise mobile formatting, grounding rules), retrieved context, and tools:
     - `search_knowledge_base(query)` (for follow-up/specific case study or office lookups)
     - `save_lead_details(fields)` (incrementally persists `name`, `company`, `email`, `region`, `service_interest`, `project_summary`)
     - `submit_lead_and_handoff(reason)` (marks lead complete or requests human follow-up, triggers Slack/CRM webhook)
   - Sends the response via Meta Graph API (`POST /v21.0/{PHONE_NUMBER_ID}/messages`), using interactive quick-reply buttons on initial greeting or key branch points (e.g., *"Services"*, *"Global Offices"*, *"Case Studies"*, *"Start a Project"*).
4. **Website Snippet:**
   - A small embeddable HTML/JS snippet (`web/widget.html` / `web/crowd-wa-widget.js`) for `thisiscrowd.com` that renders a floating WhatsApp button and opens `https://wa.me/{PHONE}?text=...` with context.

## 5. Constraints
- **Signature Security:** Reject any `POST /webhook/whatsapp` with missing or invalid `X-Hub-Signature-256` with `401 Unauthorized` (using timing-safe comparison).
- **Idempotency:** Duplicate `message.id` deliveries from Meta must be ignored without sending duplicate replies.
- **Formatting:** WhatsApp replies must be concise, mobile-friendly (plain text + WhatsApp `*bold*`/`_italic_`, no markdown tables or `#` headings), and split cleanly if exceeding WhatsApp's 4096-character limit.
- **Graceful Degradation:** If the LLM or Meta API fails transiently, log structured error details and avoid crashing the webhook server.

## 6. Left to the Builder
- Exact system prompt copy and quick-reply button labels (consistent with Crowd's brand voice).
- Sitemap/crawler URL allowlist and chunking parameters (e.g., token/character overlap) for `thisiscrowd.com`.
- Exact SQLite table schemas and migration runner.
- Choice of test framework (Vitest recommended) with mocked Meta Graph API, LLM, and Slack/CRM transports.
