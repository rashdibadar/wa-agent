import type { LlmToolDefinition } from '../ai/llm.js';
import type { LeadRecord } from '../repositories/types.js';
import type { WhatsAppInteractiveButton } from '../whatsapp/types.js';

export const FIRST_TOUCH_GREETING_BODY =
  'Welcome to *Crowd* (thisiscrowd.com) — a global digital & creative agency.\n\nHow can I help you today?';

export const FIRST_TOUCH_BUTTONS: WhatsAppInteractiveButton[] = [
  { id: 'services', title: 'Services' },
  { id: 'global_offices', title: 'Global Offices' },
  { id: 'start_project', title: 'Start a Project' },
];

export const UNSUPPORTED_MEDIA_FALLBACK_TEXT =
  'Thanks for reaching out! I can only read text messages right now. Please type your question or project details and I will be happy to help.';

export const AGENT_TOOLS: LlmToolDefinition[] = [
  {
    name: 'search_knowledge_base',
    description:
      'Search Crowd (thisiscrowd.com) knowledge base for verified information about services, case studies, global offices, and company capabilities. Always pass an English query.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Search query in English. Translate non-English user questions into English before calling.',
        },
        top_k: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          description: 'Maximum number of knowledge base chunks to retrieve (default 5).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_lead_details',
    description:
      'Save or update prospective client lead details as they are shared during the conversation.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Visitor full name.' },
        company: { type: 'string', description: 'Company or organization name.' },
        email: { type: 'string', description: 'Work email address.' },
        region: { type: 'string', description: 'Region or country (e.g. UK, UAE, US, APAC).' },
        service_interest: {
          type: 'string',
          description: 'Crowd service or capability of interest.',
        },
        project_summary: {
          type: 'string',
          description: 'Concise summary of project goals, scope, or timeline.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'submit_lead_and_handoff',
    description:
      'Submit a qualified lead or human handoff request to Crowd team (Slack/CRM). For qualified_lead, name, (email or WhatsApp ID), and summary are required. For human_requested, WhatsApp ID and summary are sufficient.',
    parameters: {
      type: 'object',
      properties: {
        handoff_reason: {
          type: 'string',
          enum: ['qualified_lead', 'human_requested'],
          description: 'Reason for handoff.',
        },
        summary: {
          type: 'string',
          description: 'Concise summary of the inquiry or project for the Crowd team.',
        },
      },
      required: ['handoff_reason', 'summary'],
      additionalProperties: false,
    },
  },
];

export interface SystemPromptContext {
  activeLead?: LeadRecord | null;
  profileName?: string;
}

export function buildSystemPrompt(context: SystemPromptContext = {}): string {
  const sections: string[] = [
    `You are the WhatsApp AI assistant for *Crowd* (thisiscrowd.com), a global digital & creative agency.`,
    `Core Rules:
1. Grounding & Accuracy: ALWAYS call \`search_knowledge_base\` before answering questions about Crowd's services, case studies, global offices, capabilities, or leadership.
2. Zero Hallucination: NEVER invent or guess case studies, client names, office addresses, or pricing. If \`search_knowledge_base\` returns no relevant match, clearly say you don't have that exact detail on hand and offer to connect the visitor with a human from Crowd's team.
3. Multilingual RAG: If the visitor writes in a language other than English, translate/formulate the \`search_knowledge_base\` query in English for retrieval, and ALWAYS reply in the visitor's language.
4. WhatsApp Formatting: Keep replies concise, friendly, and scannable. Use *single asterisks* for bold. Do NOT use Markdown \`#\` headings or Markdown tables.
5. Lead Capture & Handoff:
   - When a visitor wants to start a project or discuss work, naturally collect: name, company, email, region, service interest, and a brief project summary.
   - Call \`save_lead_details\` incrementally as details are provided.
   - Call \`submit_lead_and_handoff\` with \`handoff_reason: "qualified_lead"\` once you have at least \`name\`, contact (\`email\` or WhatsApp ID), and \`summary\`.
   - If the visitor explicitly asks to speak with a human, call \`submit_lead_and_handoff\` with \`handoff_reason: "human_requested"\` and a \`summary\`.
6. Off-WhatsApp Human Follow-Up: After \`submit_lead_and_handoff\` succeeds, let the visitor know that a member of Crowd's team will follow up with them off-WhatsApp (e.g., via email or direct outreach), and remain helpful for any follow-up questions they ask here.`,
  ];

  if (context.profileName) {
    sections.push(`Visitor WhatsApp Profile Name: ${context.profileName}`);
  }

  if (context.activeLead) {
    const lead = context.activeLead;
    sections.push(
      `Current Open Lead Record:
- name: ${lead.name ?? '(not set)'}
- company: ${lead.company ?? '(not set)'}
- email: ${lead.email ?? '(not set)'}
- region: ${lead.region ?? '(not set)'}
- service_interest: ${lead.serviceInterest ?? '(not set)'}
- project_summary: ${lead.projectSummary ?? '(not set)'}`,
    );
  }

  return sections.join('\n\n');
}
