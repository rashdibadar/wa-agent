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

export interface AgentRepository {
  markMessageProcessed(messageId: string): boolean;
  appendMessage(waId: string, role: MessageRole, content: string): void;
  getRecentMessages(waId: string, limit: number): ChatMessage[];
  upsertActiveLead(waId: string, patch: Partial<LeadFields>): LeadRecord;
  markLeadSubmitted(leadId: string, reason: string): LeadRecord;
  getActiveLead(waId: string): LeadRecord | null;
  replaceKbChunks(chunks: KbChunkInput[]): void;
  getAllKbChunks(): KbChunkRecord[];
  purgeOldMessages(olderThanIso: string): number;
}
