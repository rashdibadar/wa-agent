import type { ChatMessage, LeadRecord } from '../repositories/types.js';
import { postWebhookJson } from './http.js';
import type {
  LeadNotificationPayload,
  NotificationAdapterOptions,
  NotificationResult,
} from './types.js';

export type CrmWebhookEventType = 'lead.submitted' | 'lead.handoff';

export interface CrmWebhookPayload {
  event: CrmWebhookEventType;
  sentAt: string;
  reason: string;
  lead: LeadRecord;
  conversationSummary?: string;
  recentMessages?: ReadonlyArray<Pick<ChatMessage, 'role' | 'content' | 'createdAt'>>;
}

/**
 * Formats a lead or handoff notification into a structured JSON payload for CRM webhooks.
 */
export function formatCrmPayload(payload: LeadNotificationPayload): CrmWebhookPayload {
  const { lead } = payload;
  const reason = payload.reason ?? lead.handoffReason ?? 'qualified_lead';
  const event: CrmWebhookEventType =
    reason === 'human_requested' ? 'lead.handoff' : 'lead.submitted';

  return {
    event,
    sentAt: new Date().toISOString(),
    reason,
    lead: { ...lead },
    ...(payload.conversationSummary !== undefined
      ? { conversationSummary: payload.conversationSummary }
      : {}),
    ...(payload.recentMessages !== undefined
      ? { recentMessages: payload.recentMessages.map((message) => ({ ...message })) }
      : {}),
  };
}

/**
 * Sends a structured lead notification to a generic CRM JSON webhook.
 */
export async function sendCrmWebhookNotification(
  payload: LeadNotificationPayload,
  options: NotificationAdapterOptions,
): Promise<NotificationResult> {
  const body = formatCrmPayload(payload);
  return postWebhookJson('crm', body, options);
}
