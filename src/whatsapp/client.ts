import type {
  MetaSendInteractiveButtonsRequest,
  MetaSendTextRequest,
  WhatsAppInteractiveButton,
} from './types.js';

export interface WhatsAppClient {
  sendText(to: string, body: string): Promise<void>;
  sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsAppInteractiveButton[],
  ): Promise<void>;
}

export interface MetaWhatsAppClientOptions {
  phoneNumberId: string;
  accessToken: string;
  apiVersion?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const DEFAULT_API_VERSION = 'v21.0';
const DEFAULT_BASE_URL = 'https://graph.facebook.com';
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_BUTTON_TITLE_LENGTH = 20;

export class MetaWhatsAppClient implements WhatsAppClient {
  private readonly endpointUrl: string;
  private readonly accessToken: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: MetaWhatsAppClientOptions) {
    if (!options.phoneNumberId) {
      throw new Error('MetaWhatsAppClient requires phoneNumberId');
    }
    if (!options.accessToken) {
      throw new Error('MetaWhatsAppClient requires accessToken');
    }

    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    const apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;

    this.endpointUrl = `${baseUrl}/${apiVersion}/${options.phoneNumberId}/messages`;
    this.accessToken = options.accessToken;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  async sendText(to: string, body: string): Promise<void> {
    const payload: MetaSendTextRequest = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: false,
        body,
      },
    };

    await this.postMessage(payload);
  }

  async sendInteractiveButtons(
    to: string,
    body: string,
    buttons: WhatsAppInteractiveButton[],
  ): Promise<void> {
    if (buttons.length < 1 || buttons.length > 3) {
      throw new Error(
        `WhatsApp interactive button messages require 1 to 3 buttons, got ${buttons.length}`,
      );
    }

    const payload: MetaSendInteractiveButtonsRequest = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: body,
        },
        action: {
          buttons: buttons.map((button) => ({
            type: 'reply',
            reply: {
              id: button.id,
              title: button.title.trim().slice(0, MAX_BUTTON_TITLE_LENGTH),
            },
          })),
        },
      },
    };

    await this.postMessage(payload);
  }

  private async postMessage(
    payload: MetaSendTextRequest | MetaSendInteractiveButtonsRequest,
  ): Promise<void> {
    const response = await this.fetchFn(this.endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch {
        detail = response.statusText;
      }
      throw new Error(`Meta WhatsApp API error (${response.status}): ${detail}`);
    }
  }
}
