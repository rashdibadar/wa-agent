export type MessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: number;
  waId: string;
  role: MessageRole;
  content: string;
  createdAt: string;
}

export type LeadStatus = 'open' | 'submitted';

export interface LeadFields {
  name: string | null;
  company: string | null;
  email: string | null;
  region: string | null;
  serviceInterest: string | null;
  projectSummary: string | null;
}

export interface LeadRecord extends LeadFields {
  id: string;
  waId: string;
  status: LeadStatus;
  handoffReason: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
}

export interface KbChunkInput {
  url: string;
  title: string;
  chunkIndex?: number;
  content: string;
  embedding: number[];
}

export interface KbChunkRecord {
  id: number;
  url: string;
  title: string;
  chunkIndex: number;
  content: string;
  embedding: number[];
  createdAt: string;
}

export type MaybePromise<T> = T | Promise<T>;

export interface AgentRepository {
  markMessageProcessed(messageId: string): MaybePromise<boolean>;
  appendMessage(waId: string, role: MessageRole, content: string): MaybePromise<void>;
  getRecentMessages(waId: string, limit: number): MaybePromise<ChatMessage[]>;
  upsertActiveLead(waId: string, patch: Partial<LeadFields>): MaybePromise<LeadRecord>;
  markLeadSubmitted(leadId: string, reason: string): MaybePromise<LeadRecord>;
  getActiveLead(waId: string): MaybePromise<LeadRecord | null>;
  replaceKbChunks(chunks: KbChunkInput[]): MaybePromise<void>;
  getAllKbChunks(): MaybePromise<KbChunkRecord[]>;
  purgeOldMessages(olderThanIso: string): MaybePromise<number>;
}
