import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AgentOrchestrator } from '../src/agent/orchestrator.js';
import type { EmbeddingClient } from '../src/ai/embeddings.js';
import type { LlmClient } from '../src/ai/llm.js';
import { openDatabase } from '../src/db/sqlite.js';
import { runRetentionSweep } from '../src/jobs/retention.js';
import { NotificationRouter } from '../src/notifications/router.js';
import { SqliteAgentRepository } from '../src/repositories/sqlite-repo.js';
import { buildServer, type InboundEventHandler } from '../src/server.js';
import type { WhatsAppClient } from '../src/whatsapp/client.js';

const TEST_VERIFY_TOKEN = 'test-verify-token';
const TEST_APP_SECRET = 'test-app-secret';

function signPayload(rawBody: string, secret: string = TEST_APP_SECRET): string {
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

function createTestServer() {
  const handleInboundEvent = vi
    .fn<InboundEventHandler['handleInboundEvent']>()
    .mockResolvedValue(undefined);

  const app = buildServer({
    verifyToken: TEST_VERIFY_TOKEN,
    appSecret: TEST_APP_SECRET,
    orchestrator: { handleInboundEvent },
    logger: false,
  });

  return { handleInboundEvent, app };
}

describe('Fastify webhook server', () => {
  it('verifies GET /webhook/whatsapp challenge when hub.verify_token matches and returns 403 otherwise', async () => {
    const { app } = createTestServer();
    try {
      const okResponse = await app.inject({
        method: 'GET',
        url: '/webhook/whatsapp',
        query: {
          'hub.mode': 'subscribe',
          'hub.verify_token': TEST_VERIFY_TOKEN,
          'hub.challenge': 'challenge-12345',
        },
      });

      expect(okResponse.statusCode).toBe(200);
      expect(okResponse.body).toBe('challenge-12345');

      const badTokenResponse = await app.inject({
        method: 'GET',
        url: '/webhook/whatsapp',
        query: {
          'hub.mode': 'subscribe',
          'hub.verify_token': 'wrong-token',
          'hub.challenge': 'challenge-12345',
        },
      });

      expect(badTokenResponse.statusCode).toBe(403);

      const badModeResponse = await app.inject({
        method: 'GET',
        url: '/webhook/whatsapp',
        query: {
          'hub.mode': 'unsubscribe',
          'hub.verify_token': TEST_VERIFY_TOKEN,
          'hub.challenge': 'challenge-12345',
        },
      });

      expect(badModeResponse.statusCode).toBe(403);

      const missingModeResponse = await app.inject({
        method: 'GET',
        url: '/webhook/whatsapp',
        query: {
          'hub.verify_token': TEST_VERIFY_TOKEN,
          'hub.challenge': 'challenge-12345',
        },
      });

      expect(missingModeResponse.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('returns 401 on POST /webhook/whatsapp when X-Hub-Signature-256 is missing or invalid', async () => {
    const { app, handleInboundEvent } = createTestServer();
    try {
      const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });

      const missingSig = await app.inject({
        method: 'POST',
        url: '/webhook/whatsapp',
        headers: { 'content-type': 'application/json' },
        payload,
      });
      expect(missingSig.statusCode).toBe(401);

      const invalidSig = await app.inject({
        method: 'POST',
        url: '/webhook/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(payload, 'wrong-secret'),
        },
        payload,
      });
      expect(invalidSig.statusCode).toBe(401);
      expect(handleInboundEvent).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('returns 200 on valid statuses[] payload without invoking orchestrator', async () => {
    const { app, handleInboundEvent } = createTestServer();
    try {
      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  statuses: [
                    {
                      id: 'wamid.status.1',
                      status: 'delivered',
                      timestamp: '1700000000',
                      recipient_id: '15551234567',
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      const response = await app.inject({
        method: 'POST',
        url: '/webhook/whatsapp',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signPayload(payload),
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(handleInboundEvent).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('deduplicates duplicate message.id deliveries end-to-end with AgentOrchestrator and SqliteAgentRepository', async () => {
    const db = openDatabase(':memory:');
    const repository = new SqliteAgentRepository(db);
    const whatsapp: WhatsAppClient = {
      sendText: vi.fn<WhatsAppClient['sendText']>().mockResolvedValue(undefined),
      sendInteractiveButtons: vi
        .fn<WhatsAppClient['sendInteractiveButtons']>()
        .mockResolvedValue(undefined),
    };
    const embeddings: EmbeddingClient = {
      embed: vi.fn<EmbeddingClient['embed']>().mockResolvedValue([[1, 0, 0]]),
    };
    const llm: LlmClient = {
      complete: vi.fn<LlmClient['complete']>().mockResolvedValue({
        content: 'Crowd helps brands grow globally.',
        toolCalls: [],
      }),
    };
    const notifier = new NotificationRouter();
    vi.spyOn(notifier, 'notify').mockResolvedValue([]);

    const orchestrator = new AgentOrchestrator({
      repository,
      whatsapp,
      embeddings,
      llm,
      notifier,
    });

    const app = buildServer({
      verifyToken: TEST_VERIFY_TOKEN,
      appSecret: TEST_APP_SECRET,
      orchestrator,
      logger: false,
    });

    try {
      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  contacts: [{ wa_id: '15551234567', profile: { name: 'Alex' } }],
                  messages: [
                    {
                      id: 'wamid.msg.1',
                      from: '15551234567',
                      timestamp: '1700000001',
                      type: 'text',
                      text: { body: 'Tell me about Crowd services.' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      const headers = {
        'content-type': 'application/json',
        'x-hub-signature-256': signPayload(payload),
      };

      const first = await app.inject({
        method: 'POST',
        url: '/webhook/whatsapp',
        headers,
        payload,
      });
      expect(first.statusCode).toBe(200);

      const second = await app.inject({
        method: 'POST',
        url: '/webhook/whatsapp',
        headers,
        payload,
      });
      expect(second.statusCode).toBe(200);

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(llm.complete).toHaveBeenCalledTimes(1);
      expect(whatsapp.sendText).toHaveBeenCalledTimes(1);
      expect(whatsapp.sendText).toHaveBeenCalledWith(
        '15551234567',
        'Crowd helps brands grow globally.',
      );
      expect(repository.getRecentMessages('15551234567', 10)).toHaveLength(2);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('responds 200 on GET /health', async () => {
    const { app } = createTestServer();
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });

  it('purges expired transcript messages via runRetentionSweep', async () => {
    const db = openDatabase(':memory:');
    try {
      const repository = new SqliteAgentRepository(db);
      const oldDate = '2026-01-01T00:00:00.000Z';
      const recentDate = '2026-12-01T00:00:00.000Z';

      db.prepare(`INSERT INTO conversations (wa_id, created_at, updated_at) VALUES (?, ?, ?)`)
        .run('15551234567', oldDate, recentDate);
      db.prepare(`INSERT INTO messages (wa_id, role, content, created_at) VALUES (?, ?, ?, ?)`)
        .run('15551234567', 'user', 'expired message', oldDate);
      db.prepare(`INSERT INTO messages (wa_id, role, content, created_at) VALUES (?, ?, ?, ?)`)
        .run('15551234567', 'user', 'recent message', recentDate);

      const purged = await runRetentionSweep(repository, 30, new Date('2026-12-04T00:00:00.000Z'));
      expect(purged).toBe(1);
      expect(repository.getRecentMessages('15551234567', 10).map((m) => m.content)).toEqual([
        'recent message',
      ]);
    } finally {
      db.close();
    }
  });
});
