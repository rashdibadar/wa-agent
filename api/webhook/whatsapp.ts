import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';
import { AgentOrchestrator } from '../../src/agent/orchestrator.js';
import { OpenAiEmbeddingClient } from '../../src/ai/embeddings.js';
import { OpenAiLlmClient } from '../../src/ai/llm.js';
import { loadEnv, type AppConfig } from '../../src/config/env.js';
import { createNotificationRouterFromConfig } from '../../src/notifications/router.js';
import { createRepositoryFromConfig } from '../../src/repositories/factory.js';
import { extractInboundMessages } from '../../src/server.js';
import { MetaWhatsAppClient } from '../../src/whatsapp/client.js';
import { verifyMetaSignature } from '../../src/whatsapp/signature.js';
import type { MetaWebhookPayload } from '../../src/whatsapp/types.js';

interface RuntimeContext {
  config: AppConfig;
  orchestrator: AgentOrchestrator;
}

let cachedRuntimePromise: Promise<RuntimeContext> | null = null;

async function getRuntime(): Promise<RuntimeContext> {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = (async () => {
      const config = loadEnv();
      const repoHandle = await createRepositoryFromConfig(config);
      const whatsapp = new MetaWhatsAppClient({
        phoneNumberId: config.META_PHONE_NUMBER_ID,
        accessToken: config.META_ACCESS_TOKEN,
      });
      const embeddings = new OpenAiEmbeddingClient({
        apiKey: config.OPENAI_API_KEY,
        model: config.EMBEDDING_MODEL,
      });
      const llm = new OpenAiLlmClient({
        apiKey: config.OPENAI_API_KEY,
        model: config.LLM_MODEL,
      });
      const notifier = createNotificationRouterFromConfig(config);
      const orchestrator = new AgentOrchestrator({
        repository: repoHandle.repository,
        whatsapp,
        embeddings,
        llm,
        notifier,
      });
      return { config, orchestrator };
    })().catch((error: unknown) => {
      cachedRuntimePromise = null;
      throw error;
    });
  }
  return cachedRuntimePromise;
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { config, orchestrator } = await getRuntime();

  if (req.method === 'GET') {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const mode = url.searchParams.get('hub.mode');
    const verifyToken = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');

    if (
      mode === 'subscribe' &&
      verifyToken !== null &&
      challenge !== null &&
      tokensMatch(verifyToken, config.META_VERIFY_TOKEN)
    ) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(challenge);
      return;
    }

    sendJson(res, 403, { error: 'Webhook verification failed' });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const rawBody = await readRawBody(req);
  const signatureHeader = req.headers['x-hub-signature-256'];
  const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;

  if (!verifyMetaSignature(rawBody, signature, config.META_APP_SECRET)) {
    sendJson(res, 401, { error: 'Invalid signature' });
    return;
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as MetaWebhookPayload;
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON payload' });
    return;
  }

  const events = extractInboundMessages(payload);
  if (events.length > 0) {
    waitUntil(
      Promise.all(
        events.map((event) =>
          orchestrator.handleInboundEvent(event).catch((err: unknown) => {
            console.error('Failed to process inbound WhatsApp message', {
              messageId: event.messageId,
              from: event.from,
              err,
            });
          }),
        ),
      ),
    );
  }

  sendJson(res, 200, { status: 'ok' });
}
