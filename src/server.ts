import Fastify, { type FastifyInstance } from 'fastify';
import { verifyMetaSignature } from './whatsapp/signature.js';
import type {
  InboundWhatsAppMessage,
  MetaWebhookContact,
  MetaWebhookMessage,
  MetaWebhookPayload,
} from './whatsapp/types.js';

export interface InboundEventHandler {
  handleInboundEvent(event: InboundWhatsAppMessage): Promise<void>;
}

export interface ServerDeps {
  verifyToken: string;
  appSecret: string;
  orchestrator: InboundEventHandler;
  shouldProcessMessage?: (messageId: string) => boolean;
  logger?: boolean;
}

interface WebhookVerifyQuery {
  'hub.mode'?: string;
  'hub.verify_token'?: string;
  'hub.challenge'?: string;
}

function resolveProfileName(
  contacts: MetaWebhookContact[] | undefined,
  waId: string,
): string | undefined {
  if (!contacts || contacts.length === 0) {
    return undefined;
  }
  const exact = contacts.find((contact) => contact.wa_id === waId);
  return exact?.profile?.name ?? contacts[0]?.profile?.name;
}

function mapWebhookMessage(
  msg: MetaWebhookMessage,
  profileName: string | undefined,
): InboundWhatsAppMessage {
  if (msg.type === 'text' && msg.text && typeof msg.text.body === 'string') {
    return {
      type: 'text',
      messageId: msg.id,
      from: msg.from,
      timestamp: msg.timestamp,
      profileName,
      text: msg.text.body,
    };
  }

  if (msg.type === 'interactive' && msg.interactive) {
    if (msg.interactive.type === 'button_reply' && msg.interactive.button_reply) {
      return {
        type: 'interactive',
        messageId: msg.id,
        from: msg.from,
        timestamp: msg.timestamp,
        profileName,
        interactiveType: 'button_reply',
        replyId: msg.interactive.button_reply.id,
        replyTitle: msg.interactive.button_reply.title,
      };
    }

    if (msg.interactive.type === 'list_reply' && msg.interactive.list_reply) {
      return {
        type: 'interactive',
        messageId: msg.id,
        from: msg.from,
        timestamp: msg.timestamp,
        profileName,
        interactiveType: 'list_reply',
        replyId: msg.interactive.list_reply.id,
        replyTitle: msg.interactive.list_reply.title,
      };
    }

    return {
      type: 'unsupported',
      messageId: msg.id,
      from: msg.from,
      timestamp: msg.timestamp,
      profileName,
      mediaType: msg.interactive.type,
    };
  }

  return {
    type: 'unsupported',
    messageId: msg.id,
    from: msg.from,
    timestamp: msg.timestamp,
    profileName,
    mediaType: msg.type,
  };
}

function extractInboundMessages(payload: MetaWebhookPayload): InboundWhatsAppMessage[] {
  const events: InboundWhatsAppMessage[] = [];
  if (!Array.isArray(payload.entry)) {
    return events;
  }

  for (const entry of payload.entry) {
    if (!Array.isArray(entry.changes)) {
      continue;
    }

    for (const change of entry.changes) {
      const value = change.value;
      if (!value || !Array.isArray(value.messages)) {
        continue;
      }

      for (const message of value.messages) {
        if (!message.id || !message.from) {
          continue;
        }
        const profileName = resolveProfileName(value.contacts, message.from);
        events.push(mapWebhookMessage(message, profileName));
      }
    }
  }

  return events;
}

/**
 * Builds and configures the Fastify webhook server for Meta WhatsApp Cloud API.
 */
export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? true,
  });

  const shouldProcess = deps.shouldProcessMessage ?? (() => true);

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );

    webhookApp.get<{ Querystring: WebhookVerifyQuery }>(
      '/webhook/whatsapp',
      async (request, reply) => {
        const mode = request.query['hub.mode'];
        const verifyToken = request.query['hub.verify_token'];
        const challenge = request.query['hub.challenge'];

        if (mode !== undefined && mode !== 'subscribe') {
          return reply.status(403).send({ error: 'Forbidden' });
        }

        if (verifyToken === deps.verifyToken && challenge !== undefined) {
          return reply.status(200).type('text/plain').send(challenge);
        }

        return reply.status(403).send({ error: 'Forbidden' });
      },
    );

    webhookApp.post('/webhook/whatsapp', async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(
            typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {}),
            'utf8',
          );

      const signatureHeader = request.headers['x-hub-signature-256'];
      const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;

      if (!verifyMetaSignature(rawBody, signature, deps.appSecret)) {
        return reply.status(401).send({ error: 'Invalid signature' });
      }

      let payload: MetaWebhookPayload;
      try {
        payload = JSON.parse(rawBody.toString('utf8')) as MetaWebhookPayload;
      } catch {
        return reply.status(400).send({ error: 'Invalid JSON payload' });
      }

      const inboundEvents = extractInboundMessages(payload);
      for (const event of inboundEvents) {
        if (!shouldProcess(event.messageId)) {
          continue;
        }
        void deps.orchestrator.handleInboundEvent(event).catch((err: unknown) => {
          request.log.error(
            { err, messageId: event.messageId, from: event.from },
            'Failed to process inbound WhatsApp event',
          );
        });
      }

      return reply.status(200).send({ status: 'ok' });
    });
  });

  return app;
}
