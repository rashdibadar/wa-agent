import type { ChatMessage, LeadRecord } from '../repositories/types.js';

export const DEFAULT_NOTIFICATION_TIMEOUT_MS = 5_000;

export type NotificationTarget = 'slack' | 'crm';

export interface LeadNotificationPayload {
  lead: LeadRecord;
  reason?: string;
  conversationSummary?: string;
  recentMessages?: ReadonlyArray<Pick<ChatMessage, 'role' | 'content' | 'createdAt'>>;
}

export interface NotificationResult {
  target: NotificationTarget;
  ok: boolean;
  statusCode?: number;
  error?: string;
}

export interface NotificationAdapterOptions {
  webhookUrl: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}
