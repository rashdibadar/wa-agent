export interface MetaWebhookProfile {
  name?: string;
}

export interface MetaWebhookContact {
  wa_id: string;
  profile?: MetaWebhookProfile;
}

export interface MetaWebhookText {
  body: string;
}

export interface MetaWebhookButtonReply {
  id: string;
  title: string;
}

export interface MetaWebhookListReply {
  id: string;
  title: string;
  description?: string;
}

export interface MetaWebhookInteractive {
  type: 'button_reply' | 'list_reply' | string;
  button_reply?: MetaWebhookButtonReply;
  list_reply?: MetaWebhookListReply;
}

export interface MetaWebhookMediaRef {
  id: string;
  mime_type?: string;
  sha256?: string;
  caption?: string;
  filename?: string;
}

export interface MetaWebhookMessage {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text?: MetaWebhookText;
  interactive?: MetaWebhookInteractive;
  image?: MetaWebhookMediaRef;
  audio?: MetaWebhookMediaRef;
  document?: MetaWebhookMediaRef;
  video?: MetaWebhookMediaRef;
  sticker?: MetaWebhookMediaRef;
}

export interface MetaWebhookStatus {
  id: string;
  status: string;
  timestamp?: string;
  recipient_id?: string;
}

export interface MetaWebhookMetadata {
  display_phone_number?: string;
  phone_number_id?: string;
}

export interface MetaWebhookValue {
  messaging_product?: string;
  metadata?: MetaWebhookMetadata;
  contacts?: MetaWebhookContact[];
  messages?: MetaWebhookMessage[];
  statuses?: MetaWebhookStatus[];
}

export interface MetaWebhookChange {
  field: string;
  value: MetaWebhookValue;
}

export interface MetaWebhookEntry {
  id: string;
  changes?: MetaWebhookChange[];
}

export interface MetaWebhookPayload {
  object: string;
  entry?: MetaWebhookEntry[];
}

export interface InboundTextMessage {
  type: 'text';
  messageId: string;
  from: string;
  timestamp?: string;
  profileName?: string;
  text: string;
}

export interface InboundInteractiveMessage {
  type: 'interactive';
  messageId: string;
  from: string;
  timestamp?: string;
  profileName?: string;
  interactiveType: 'button_reply' | 'list_reply';
  replyId: string;
  replyTitle: string;
}

export interface InboundUnsupportedMessage {
  type: 'unsupported';
  messageId: string;
  from: string;
  timestamp?: string;
  profileName?: string;
  mediaType: string;
}

export type InboundWhatsAppMessage =
  | InboundTextMessage
  | InboundInteractiveMessage
  | InboundUnsupportedMessage;

export interface WhatsAppInteractiveButton {
  id: string;
  title: string;
}

export interface MetaSendTextRequest {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
  type: 'text';
  text: {
    preview_url: boolean;
    body: string;
  };
}

export interface MetaSendInteractiveButtonsRequest {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
  type: 'interactive';
  interactive: {
    type: 'button';
    body: {
      text: string;
    };
    action: {
      buttons: Array<{
        type: 'reply';
        reply: {
          id: string;
          title: string;
        };
      }>;
    };
  };
}
