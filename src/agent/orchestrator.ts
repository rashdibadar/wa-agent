import { z } from 'zod';
import type { EmbeddingClient } from '../ai/embeddings.js';
import type { LlmClient, LlmMessage, LlmToolCall } from '../ai/llm.js';
import { searchKnowledgeBase } from '../kb/search.js';
import type { NotificationRouter } from '../notifications/router.js';
import type { AgentRepository, LeadFields } from '../repositories/types.js';
import type { WhatsAppClient } from '../whatsapp/client.js';
import { formatForWhatsApp } from '../whatsapp/format.js';
import type {
  InboundInteractiveMessage,
  InboundWhatsAppMessage,
} from '../whatsapp/types.js';
import {
  AGENT_TOOLS,
  buildSystemPrompt,
  FIRST_TOUCH_BUTTONS,
  FIRST_TOUCH_GREETING_BODY,
  UNSUPPORTED_MEDIA_FALLBACK_TEXT,
} from './prompt.js';

export interface AgentOrchestratorOptions {
  repository: AgentRepository;
  whatsapp: WhatsAppClient;
  embeddings: EmbeddingClient;
  llm: LlmClient;
  notifier: NotificationRouter;
  historyLimit?: number;
  maxToolIterations?: number;
  kbTopK?: number;
}

const DEFAULT_HISTORY_LIMIT = 20;
const DEFAULT_MAX_TOOL_ITERATIONS = 5;
const DEFAULT_KB_TOP_K = 5;
const FALLBACK_ERROR_REPLY =
  'Sorry, I could not complete that response right now. Please try again or ask to speak with our team.';

const GREETING_PATTERN =
  /^(?:hi+|hello+|hey+|hola|bonjour|hallo|ciao|salut|salam|good\s+(?:morning|afternoon|evening)|start|menu)(?:[\s!.,?]*)$/i;

const searchKbArgsSchema = z.object({
  query: z.string().trim().min(1, 'query is required'),
  top_k: z.number().int().min(1).max(10).optional(),
});

const saveLeadArgsSchema = z.object({
  name: z.string().trim().min(1).optional(),
  company: z.string().trim().min(1).optional(),
  email: z.string().trim().min(1).optional(),
  region: z.string().trim().min(1).optional(),
  service_interest: z.string().trim().min(1).optional(),
  project_summary: z.string().trim().min(1).optional(),
});

const submitLeadArgsSchema = z.object({
  handoff_reason: z.enum(['qualified_lead', 'human_requested']),
  summary: z.string().trim().min(1, 'summary is required'),
});

function isGreetingMessage(text: string): boolean {
  return GREETING_PATTERN.test(text.trim());
}

function formatInteractiveUserText(event: InboundInteractiveMessage): string {
  switch (event.replyId) {
    case 'services':
      return 'Tell me about Crowd services.';
    case 'global_offices':
      return 'Where are Crowd global offices located?';
    case 'start_project':
      return 'I would like to start a project with Crowd.';
    default:
      return event.replyTitle.trim() || event.replyId;
  }
}

function parseJsonArgs(rawJson: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(rawJson) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON arguments';
    return { ok: false, error: message };
  }
}

/**
 * Orchestrates inbound WhatsApp events: idempotency, unsupported media fallback,
 * first-touch quick replies, multilingual RAG, lead capture, and human handoff.
 */
export class AgentOrchestrator {
  private readonly repository: AgentRepository;
  private readonly whatsapp: WhatsAppClient;
  private readonly embeddings: EmbeddingClient;
  private readonly llm: LlmClient;
  private readonly notifier: NotificationRouter;
  private readonly historyLimit: number;
  private readonly maxToolIterations: number;
  private readonly kbTopK: number;
  private readonly turnQueues = new Map<string, Promise<void>>();

  constructor(options: AgentOrchestratorOptions) {
    this.repository = options.repository;
    this.whatsapp = options.whatsapp;
    this.embeddings = options.embeddings;
    this.llm = options.llm;
    this.notifier = options.notifier;
    this.historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
    this.maxToolIterations = options.maxToolIterations ?? DEFAULT_MAX_TOOL_ITERATIONS;
    this.kbTopK = options.kbTopK ?? DEFAULT_KB_TOP_K;
  }

  async handleInboundEvent(event: InboundWhatsAppMessage): Promise<void> {
    if (!(await this.repository.markMessageProcessed(event.messageId))) {
      return;
    }

    const waId = event.from;
    const previous = this.turnQueues.get(waId) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => this.processInboundEvent(event));

    this.turnQueues.set(waId, current);

    try {
      await current;
    } finally {
      if (this.turnQueues.get(waId) === current) {
        this.turnQueues.delete(waId);
      }
    }
  }

  private async processInboundEvent(event: InboundWhatsAppMessage): Promise<void> {

    if (event.type === 'unsupported') {
      await this.whatsapp.sendText(event.from, UNSUPPORTED_MEDIA_FALLBACK_TEXT);
      return;
    }

    const history = await this.repository.getRecentMessages(event.from, this.historyLimit);

    if (event.type === 'text' && history.length === 0 && isGreetingMessage(event.text)) {
      await this.repository.appendMessage(event.from, 'user', event.text);
      await this.whatsapp.sendInteractiveButtons(
        event.from,
        FIRST_TOUCH_GREETING_BODY,
        FIRST_TOUCH_BUTTONS,
      );
      await this.repository.appendMessage(event.from, 'assistant', FIRST_TOUCH_GREETING_BODY);
      return;
    }

    const userText =
      event.type === 'text' ? event.text : formatInteractiveUserText(event);

    await this.repository.appendMessage(event.from, 'user', userText);

    const activeLead = await this.repository.getActiveLead(event.from);
    const messages: LlmMessage[] = [
      {
        role: 'system',
        content: buildSystemPrompt({
          activeLead,
          profileName: event.profileName,
        }),
      },
      ...history.map((item) => ({
        role: item.role,
        content: item.content,
      })),
      { role: 'user', content: userText },
    ];

    let rawReply: string;
    let isErrorFallback = false;
    try {
      rawReply = await this.runToolLoop(event, messages);
    } catch (error) {
      console.error('Failed to generate LLM response for inbound WhatsApp message', {
        messageId: event.messageId,
        from: event.from,
        error,
      });
      rawReply = FALLBACK_ERROR_REPLY;
      isErrorFallback = true;
    }

    const formattedChunks = formatForWhatsApp(rawReply);
    const chunksToSend =
      formattedChunks.length > 0 ? formattedChunks : [FALLBACK_ERROR_REPLY];

    for (const chunk of chunksToSend) {
      try {
        await this.whatsapp.sendText(event.from, chunk);
      } catch (sendError) {
        if (!isErrorFallback) {
          throw sendError;
        }
        console.error('Failed to send fallback error reply', {
          messageId: event.messageId,
          from: event.from,
          error: sendError,
        });
      }
    }

    if (!isErrorFallback) {
      await this.repository.appendMessage(event.from, 'assistant', chunksToSend.join('\n\n'));
    }
  }

  private async runToolLoop(
    event: Exclude<InboundWhatsAppMessage, { type: 'unsupported' }>,
    messages: LlmMessage[],
  ): Promise<string> {
    for (let iteration = 0; iteration < this.maxToolIterations; iteration += 1) {
      const response = await this.llm.complete({
        messages,
        tools: AGENT_TOOLS,
      });

      if (response.toolCalls.length === 0) {
        return response.content?.trim() || FALLBACK_ERROR_REPLY;
      }

      messages.push({
        role: 'assistant',
        content: response.content,
        toolCalls: response.toolCalls,
      });

      for (const toolCall of response.toolCalls) {
        const toolResult = await this.executeToolCall(event, toolCall);
        messages.push({
          role: 'tool',
          toolCallId: toolCall.id,
          name: toolCall.name,
          content: toolResult,
        });
      }
    }

    const finalResponse = await this.llm.complete({ messages });
    return finalResponse.content?.trim() || FALLBACK_ERROR_REPLY;
  }

  private async executeToolCall(
    event: Exclude<InboundWhatsAppMessage, { type: 'unsupported' }>,
    toolCall: LlmToolCall,
  ): Promise<string> {
    const parsedJson = parseJsonArgs(toolCall.argumentsJson);
    if (!parsedJson.ok) {
      return JSON.stringify({ ok: false, error: parsedJson.error });
    }

    try {
      switch (toolCall.name) {
        case 'search_knowledge_base':
          return await this.handleSearchKnowledgeBase(parsedJson.value);
        case 'save_lead_details':
          return await this.handleSaveLeadDetails(event.from, parsedJson.value);
        case 'submit_lead_and_handoff':
          return await this.handleSubmitLeadAndHandoff(event, parsedJson.value);
        default:
          return JSON.stringify({ ok: false, error: `Unknown tool: ${toolCall.name}` });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tool execution failed';
      return JSON.stringify({ ok: false, error: message });
    }
  }

  private async handleSearchKnowledgeBase(rawArgs: unknown): Promise<string> {
    const parsed = searchKbArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return JSON.stringify({ ok: false, error: parsed.error.message });
    }

    const allChunks = await this.repository.getAllKbChunks();
    if (allChunks.length === 0) {
      return JSON.stringify({
        ok: true,
        matches: [],
        note: 'Knowledge base is empty. Do not invent details; offer human handoff.',
      });
    }

    try {
      const [queryEmbedding] = await this.embeddings.embed([parsed.data.query]);
      const results = searchKnowledgeBase(
        queryEmbedding ?? [],
        parsed.data.query,
        allChunks,
        parsed.data.top_k ?? this.kbTopK,
      );

      if (results.length === 0) {
        return JSON.stringify({
          ok: true,
          matches: [],
          note: 'No matching knowledge base entries found. Do not invent details; offer human handoff.',
        });
      }

      return JSON.stringify({
        ok: true,
        matches: results.map((result) => ({
          title: result.chunk.title,
          url: result.chunk.url,
          score: Number(result.score.toFixed(4)),
          content: result.chunk.content,
        })),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Knowledge base search failed';
      return JSON.stringify({ ok: false, error: message });
    }
  }

  private async handleSaveLeadDetails(waId: string, rawArgs: unknown): Promise<string> {
    const parsed = saveLeadArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return JSON.stringify({ ok: false, error: parsed.error.message });
    }

    const patch: Partial<LeadFields> = {};
    if (parsed.data.name !== undefined) {
      patch.name = parsed.data.name;
    }
    if (parsed.data.company !== undefined) {
      patch.company = parsed.data.company;
    }
    if (parsed.data.email !== undefined) {
      patch.email = parsed.data.email;
    }
    if (parsed.data.region !== undefined) {
      patch.region = parsed.data.region;
    }
    if (parsed.data.service_interest !== undefined) {
      patch.serviceInterest = parsed.data.service_interest;
    }
    if (parsed.data.project_summary !== undefined) {
      patch.projectSummary = parsed.data.project_summary;
    }

    const lead = await this.repository.upsertActiveLead(waId, patch);
    return JSON.stringify({ ok: true, lead });
  }

  private async handleSubmitLeadAndHandoff(
    event: Exclude<InboundWhatsAppMessage, { type: 'unsupported' }>,
    rawArgs: unknown,
  ): Promise<string> {
    const parsed = submitLeadArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return JSON.stringify({ ok: false, error: parsed.error.message });
    }

    const waId = event.from.trim();
    const { handoff_reason: handoffReason, summary } = parsed.data;
    let lead = await this.repository.getActiveLead(waId);

    if (handoffReason === 'qualified_lead') {
      const hasName = Boolean(lead?.name && lead.name.trim().length > 0);
      const hasContact = Boolean(
        (lead?.email && lead.email.trim().length > 0) || waId.length > 0,
      );
      if (!hasName || !hasContact || !summary) {
        return JSON.stringify({
          ok: false,
          error:
            'qualified_lead requires name, (email or wa_id), and summary. Collect missing details with save_lead_details first.',
        });
      }
    } else if (!waId || !summary) {
      return JSON.stringify({
        ok: false,
        error: 'human_requested requires wa_id and summary.',
      });
    }

    lead = await this.repository.upsertActiveLead(waId, {
      projectSummary: summary,
      ...(handoffReason === 'human_requested' && !lead?.name && event.profileName
        ? { name: event.profileName }
        : {}),
    });

    const submittedLead = await this.repository.markLeadSubmitted(lead.id, handoffReason);
    const recentMessages = await this.repository.getRecentMessages(waId, 10);

    try {
      const notifications = await this.notifier.notify({
        lead: submittedLead,
        reason: handoffReason,
        conversationSummary: summary,
        recentMessages,
      });

      return JSON.stringify({
        ok: true,
        leadId: submittedLead.id,
        status: submittedLead.status,
        handoffReason: submittedLead.handoffReason,
        notifications,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Notification delivery failed';
      return JSON.stringify({ ok: false, error: message });
    }
  }
}
