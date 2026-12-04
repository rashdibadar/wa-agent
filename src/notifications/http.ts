import {
  DEFAULT_NOTIFICATION_TIMEOUT_MS,
  type NotificationAdapterOptions,
  type NotificationResult,
  type NotificationTarget,
} from './types.js';

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.length > 0) {
    return error;
  }
  return 'Unknown notification error';
}

/**
 * Posts a JSON payload to a webhook endpoint with a bounded timeout and
 * translates HTTP/network failures into a {@link NotificationResult}.
 */
export async function postWebhookJson(
  target: NotificationTarget,
  body: unknown,
  options: NotificationAdapterOptions,
): Promise<NotificationResult> {
  if (!options.webhookUrl) {
    return {
      target,
      ok: false,
      error: `Missing webhookUrl for ${target} notification`,
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_NOTIFICATION_TIMEOUT_MS;

  try {
    const response = await fetchFn(options.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).trim();
      } catch {
        detail = response.statusText;
      }
      const suffix = detail ? `: ${detail}` : '';
      return {
        target,
        ok: false,
        statusCode: response.status,
        error: `HTTP ${response.status}${suffix}`,
      };
    }

    return {
      target,
      ok: true,
      statusCode: response.status,
    };
  } catch (error) {
    return {
      target,
      ok: false,
      error: toErrorMessage(error),
    };
  }
}
