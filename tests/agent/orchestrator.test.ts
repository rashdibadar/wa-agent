import { describe, expect, it, vi } from 'vitest';
import { AgentOrchestrator } from '../../src/agent/orchestrator.js';
import type { EmbeddingClient } from '../../src/ai/embeddings.js';
import type { LlmClient, LlmCompletionRequest, LlmCompletionResponse } from '../../src/ai/llm.js';
import { openDatabase } from '../../src/db/sqlite.js';
import { NotificationRouter } from '../../src/notifications/router.js';
import { SqliteAgentRepository } from '../../src/repositories/sqlite-repo.js';
import type { WhatsAppClient } from '../../src/whatsapp/client.js';
import type { InboundWhatsAppMessage } from '../../src/whatsapp/types.js';

function createTestContext() {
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
    complete: vi.fn<LlmClient['complete']>(),
  };

  const notifier = new NotificationRouter();
  const notifySpy = vi.spyOn(notifier, 'notify').mockResolvedValue([]);

  const orchestrator = new AgentOrchestrator({
    repository,
    whatsapp,
    embeddings,
    llm,
    notifier,
  });

  return {
    db,
    repository,
    whatsapp,
    embeddings,
    llm,
    notifier,
    notifySpy,
    orchestrator,
  };
}

describe('AgentOrchestrator', () => {
  it('sends a polite text-only fallback for unsupported media without calling the LLM', async () => {
    const { db, whatsapp, llm, orchestrator } = createTestContext();
    try {
      const mediaEvents: InboundWhatsAppMessage[] = [
        {
          type: 'unsupported',
          messageId: 'wamid-audio-1',
          from: '15550001111',
          mediaType: 'audio',
        },
        {
          type: 'unsupported',
          messageId: 'wamid-doc-1',
          from: '15550001111',
          mediaType: 'document',
        },
        {
          type: 'unsupported',
          messageId: 'wamid-img-1',
          from: '15550001111',
          mediaType: 'image',
        },
      ];

      for (const event of mediaEvents) {
        await orchestrator.handleInboundEvent(event);
      }

      expect(llm.complete).not.toHaveBeenCalled();
      expect(whatsapp.sendText).toHaveBeenCalledTimes(3);
      for (const call of vi.mocked(whatsapp.sendText).mock.calls) {
        expect(call[0]).toBe('15550001111');
        expect(call[1].toLowerCase()).toContain('text');
      }
    } finally {
      db.close();
    }
  });

  it('sends interactive quick-reply buttons on first-touch greeting', async () => {
    const { db, whatsapp, llm, orchestrator } = createTestContext();
    try {
      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-greet-1',
        from: '15550002222',
        profileName: 'Alex',
        text: 'Hi',
      });

      expect(llm.complete).not.toHaveBeenCalled();
      expect(whatsapp.sendInteractiveButtons).toHaveBeenCalledTimes(1);
      const [to, body, buttons] = vi.mocked(whatsapp.sendInteractiveButtons).mock.calls[0];
      expect(to).toBe('15550002222');
      expect(body.length).toBeGreaterThan(0);
      expect(buttons.map((b) => b.title)).toEqual([
        'Services',
        'Global Offices',
        'Start a Project',
      ]);
    } finally {
      db.close();
    }
  });

  it('retrieves KB chunks for agency Q&A and sends a WhatsApp-formatted grounded reply', async () => {
    const { db, repository, whatsapp, embeddings, llm, orchestrator } = createTestContext();
    try {
      repository.replaceKbChunks([
        {
          url: 'https://thisiscrowd.com/services',
          title: 'Crowd Services',
          chunkIndex: 0,
          content: 'Crowd delivers digital strategy, creative campaigns, and web engineering.',
          embedding: [1, 0, 0],
        },
      ]);

      vi.mocked(llm.complete)
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-kb-1',
              name: 'search_knowledge_base',
              argumentsJson: JSON.stringify({ query: 'Crowd services' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content:
            '# Services\n\nCrowd offers **digital strategy**, creative campaigns, and web engineering.',
          toolCalls: [],
        });

      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-qa-1',
        from: '15550003333',
        text: 'What services does Crowd offer?',
      });

      expect(embeddings.embed).toHaveBeenCalledWith(['Crowd services']);
      expect(llm.complete).toHaveBeenCalledTimes(2);

      const secondCallArgs = vi.mocked(llm.complete).mock.calls[1][0] as LlmCompletionRequest;
      const toolMsg = secondCallArgs.messages.find((m) => m.role === 'tool');
      expect(toolMsg).toBeDefined();
      expect(toolMsg?.content).toContain('digital strategy');

      expect(whatsapp.sendText).toHaveBeenCalledTimes(1);
      const [to, sentText] = vi.mocked(whatsapp.sendText).mock.calls[0];
      expect(to).toBe('15550003333');
      expect(sentText).not.toContain('# Services');
      expect(sentText).toContain('*Services*');
      expect(sentText).toContain('*digital strategy*');
    } finally {
      db.close();
    }
  });

  it('captures lead, submits handoff with notification, and keeps bot active for follow-up Q&A', async () => {
    const { db, repository, whatsapp, llm, notifySpy, orchestrator } = createTestContext();
    try {
      repository.replaceKbChunks([
        {
          url: 'https://thisiscrowd.com/offices',
          title: 'Global Offices',
          chunkIndex: 0,
          content: 'Crowd has studios in London, Dubai, and Sydney.',
          embedding: [1, 0, 0],
        },
      ]);

      vi.mocked(llm.complete)
        // Turn 1: Save lead details and submit handoff
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-save-1',
              name: 'save_lead_details',
              argumentsJson: JSON.stringify({
                name: 'Samir Patel',
                company: 'Acme Global',
                email: 'samir@acme.example',
                region: 'UAE',
                service_interest: 'Brand & Digital',
                project_summary: 'Regional campaign launch in Q3',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-submit-1',
              name: 'submit_lead_and_handoff',
              argumentsJson: JSON.stringify({
                handoff_reason: 'qualified_lead',
                summary: 'Samir Patel from Acme Global wants a UAE regional campaign launch in Q3.',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content:
            'Thanks Samir! Our team will follow up with you directly via email shortly. Feel free to ask if you have any other questions.',
          toolCalls: [],
        })
        // Turn 2: Follow-up Q&A from the same waId after handoff
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-kb-followup',
              name: 'search_knowledge_base',
              argumentsJson: JSON.stringify({ query: 'Crowd global offices' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'Crowd has studios in London, Dubai, and Sydney.',
          toolCalls: [],
        });

      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-lead-1',
        from: '971500001111',
        profileName: 'Samir',
        text: 'Hi, I am Samir Patel from Acme Global (samir@acme.example) in UAE. We need a brand & digital campaign for Q3.',
      });

      expect(notifySpy).toHaveBeenCalledTimes(1);
      const notifyPayload = notifySpy.mock.calls[0][0];
      expect(notifyPayload.lead.status).toBe('submitted');
      expect(notifyPayload.lead.name).toBe('Samir Patel');
      expect(notifyPayload.lead.email).toBe('samir@acme.example');
      expect(notifyPayload.lead.region).toBe('UAE');
      expect(notifyPayload.reason).toBe('qualified_lead');
      expect(repository.getActiveLead('971500001111')).toBeNull();

      // Follow-up Q&A must still be answered by the bot
      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-followup-1',
        from: '971500001111',
        text: 'Also, where are your offices located?',
      });

      expect(whatsapp.sendText).toHaveBeenCalledTimes(2);
      expect(vi.mocked(whatsapp.sendText).mock.calls[1][1]).toContain('London, Dubai, and Sydney');
    } finally {
      db.close();
    }
  });

  it('rejects qualified_lead submission without name and allows human_requested with waId + summary', async () => {
    const { db, llm, notifySpy, whatsapp, orchestrator } = createTestContext();
    try {
      vi.mocked(llm.complete)
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-submit-invalid',
              name: 'submit_lead_and_handoff',
              argumentsJson: JSON.stringify({
                handoff_reason: 'qualified_lead',
                summary: 'Wants a website redesign',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-submit-human',
              name: 'submit_lead_and_handoff',
              argumentsJson: JSON.stringify({
                handoff_reason: 'human_requested',
                summary: 'Visitor asked to speak directly with a human about a website redesign.',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'Got it — I have passed your request to our team to follow up.',
          toolCalls: [],
        });

      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-human-1',
        from: '447700900123',
        text: 'Can I please speak with a human about a website redesign?',
      });

      const secondCall = vi.mocked(llm.complete).mock.calls[1][0] as LlmCompletionRequest;
      const invalidToolResult = secondCall.messages.find(
        (m): m is Extract<typeof m, { role: 'tool' }> =>
          m.role === 'tool' && m.toolCallId === 'call-submit-invalid',
      );
      expect(invalidToolResult).toBeDefined();
      expect(JSON.parse(invalidToolResult!.content).ok).toBe(false);

      expect(notifySpy).toHaveBeenCalledTimes(1);
      expect(notifySpy.mock.calls[0][0].reason).toBe('human_requested');
      expect(whatsapp.sendText).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('ignores duplicate messageId deliveries idempotently and handles interactive button replies', async () => {
    const { db, llm, whatsapp, orchestrator } = createTestContext();
    try {
      vi.mocked(llm.complete).mockResolvedValueOnce({
        content: 'Crowd offers digital strategy, creative, and performance marketing.',
        toolCalls: [],
      });

      const interactiveEvent: InboundWhatsAppMessage = {
        type: 'interactive',
        messageId: 'wamid-interactive-1',
        from: '15550004444',
        interactiveType: 'button_reply',
        replyId: 'services',
        replyTitle: 'Services',
      };

      await orchestrator.handleInboundEvent(interactiveEvent);
      await orchestrator.handleInboundEvent(interactiveEvent);

      expect(llm.complete).toHaveBeenCalledTimes(1);
      expect(whatsapp.sendText).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('serializes concurrent turns per waId so the second turn sees the first turn history', async () => {
    const { db, llm, whatsapp, orchestrator } = createTestContext();
    try {
      let releaseFirstTurn!: (value: LlmCompletionResponse) => void;
      const firstTurnDeferred = new Promise<LlmCompletionResponse>((resolve) => {
        releaseFirstTurn = resolve;
      });

      vi.mocked(llm.complete)
        .mockReturnValueOnce(firstTurnDeferred)
        .mockResolvedValueOnce({
          content: 'Second reply',
          toolCalls: [],
        });

      const firstPromise = orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-seq-1',
        from: '15550005555',
        text: 'First question',
      });

      const secondPromise = orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-seq-2',
        from: '15550005555',
        text: 'Second question',
      });

      // Let microtasks flush; second turn must wait for the first turn to finish.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(llm.complete).toHaveBeenCalledTimes(1);

      releaseFirstTurn({
        content: 'First reply',
        toolCalls: [],
      });

      await Promise.all([firstPromise, secondPromise]);

      expect(llm.complete).toHaveBeenCalledTimes(2);
      expect(whatsapp.sendText).toHaveBeenNthCalledWith(1, '15550005555', 'First reply');
      expect(whatsapp.sendText).toHaveBeenNthCalledWith(2, '15550005555', 'Second reply');

      const secondCallArgs = vi.mocked(llm.complete).mock.calls[1][0] as LlmCompletionRequest;
      expect(secondCallArgs.messages.map((m) => [m.role, m.content])).toContainEqual([
        'assistant',
        'First reply',
      ]);
    } finally {
      db.close();
    }
  });

  it('returns tool error JSON when embeddings fail and sends fallback reply when LLM fails', async () => {
    const { db, repository, embeddings, llm, whatsapp, orchestrator } = createTestContext();
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      repository.replaceKbChunks([
        {
          url: 'https://thisiscrowd.com/services',
          title: 'Crowd Services',
          chunkIndex: 0,
          content: 'Crowd delivers digital strategy.',
          embedding: [1, 0, 0],
        },
      ]);

      vi.mocked(embeddings.embed).mockRejectedValueOnce(new Error('Embedding API timeout'));
      vi.mocked(llm.complete)
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-kb-err',
              name: 'search_knowledge_base',
              argumentsJson: JSON.stringify({ query: 'services' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'I could not search our docs right now, but I can connect you with our team.',
          toolCalls: [],
        })
        .mockRejectedValueOnce(new Error('OpenAI 503 Service Unavailable'));

      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-embed-err-1',
        from: '15550006666',
        text: 'What services do you offer?',
      });

      const secondCallArgs = vi.mocked(llm.complete).mock.calls[1][0] as LlmCompletionRequest;
      const toolMsg = secondCallArgs.messages.find((m) => m.role === 'tool');
      expect(toolMsg).toBeDefined();
      expect(JSON.parse(toolMsg!.content)).toEqual({
        ok: false,
        error: 'Embedding API timeout',
      });
      expect(whatsapp.sendText).toHaveBeenNthCalledWith(
        1,
        '15550006666',
        'I could not search our docs right now, but I can connect you with our team.',
      );

      await orchestrator.handleInboundEvent({
        type: 'text',
        messageId: 'wamid-llm-err-1',
        from: '15550006666',
        text: 'Are you still there?',
      });

      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      expect(whatsapp.sendText).toHaveBeenNthCalledWith(
        2,
        '15550006666',
        'Sorry, I could not complete that response right now. Please try again or ask to speak with our team.',
      );
    } finally {
      consoleErrorSpy.mockRestore();
      db.close();
    }
  });
});
