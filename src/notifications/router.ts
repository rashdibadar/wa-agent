import type { AppConfig, RegionalRouteTarget, RegionalRoutesMap } from '../config/env.js';
import { sendCrmWebhookNotification } from './crm-webhook.js';
import { toErrorMessage } from './http.js';
import { sendSlackNotification } from './slack.js';
import {
  DEFAULT_NOTIFICATION_TIMEOUT_MS,
  type LeadNotificationPayload,
  type NotificationResult,
  type NotificationTarget,
} from './types.js';

export interface NotificationRouterOptions {
  slackWebhookUrl?: string;
  crmWebhookUrl?: string;
  regionalRoutes?: RegionalRoutesMap;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface ResolvedNotificationTargets {
  slackWebhookUrl?: string;
  crmWebhookUrl?: string;
}

function normalizeOptionalUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function findRegionalRoute(
  region: string | null | undefined,
  regionalRoutes: RegionalRoutesMap,
): RegionalRouteTarget | undefined {
  if (!region) {
    return undefined;
  }

  const trimmed = region.trim();
  if (!trimmed) {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(regionalRoutes, region)) {
    return regionalRoutes[region];
  }
  if (Object.prototype.hasOwnProperty.call(regionalRoutes, trimmed)) {
    return regionalRoutes[trimmed];
  }

  const normalized = trimmed.toLowerCase();
  for (const [key, target] of Object.entries(regionalRoutes)) {
    if (key.trim().toLowerCase() === normalized) {
      return target;
    }
  }

  return undefined;
}

/**
 * Dispatches lead and human-handoff notifications across configured Slack and CRM webhooks,
 * applying regional routing overrides and isolating individual adapter failures.
 */
export class NotificationRouter {
  private readonly defaultSlackWebhookUrl?: string;
  private readonly defaultCrmWebhookUrl?: string;
  private readonly regionalRoutes: RegionalRoutesMap;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: NotificationRouterOptions = {}) {
    this.defaultSlackWebhookUrl = normalizeOptionalUrl(options.slackWebhookUrl);
    this.defaultCrmWebhookUrl = normalizeOptionalUrl(options.crmWebhookUrl);
    this.regionalRoutes = options.regionalRoutes ?? {};
    this.timeoutMs = options.timeoutMs ?? DEFAULT_NOTIFICATION_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  /**
   * Resolves the effective Slack and CRM webhook URLs for a given lead region.
   */
  resolveTargets(region: string | null | undefined): ResolvedNotificationTargets {
    let slackWebhookUrl = this.defaultSlackWebhookUrl;
    let crmWebhookUrl = this.defaultCrmWebhookUrl;

    const route = findRegionalRoute(region, this.regionalRoutes);
    if (typeof route === 'string') {
      slackWebhookUrl = normalizeOptionalUrl(route) ?? slackWebhookUrl;
    } else if (route) {
      slackWebhookUrl = normalizeOptionalUrl(route.slackWebhookUrl) ?? slackWebhookUrl;
      crmWebhookUrl = normalizeOptionalUrl(route.crmWebhookUrl) ?? crmWebhookUrl;
    }

    return { slackWebhookUrl, crmWebhookUrl };
  }

  /**
   * Sends the lead notification to all resolved targets in parallel without throwing on partial failures.
   */
  async notify(payload: LeadNotificationPayload): Promise<NotificationResult[]> {
    const targets = this.resolveTargets(payload.lead.region);
    const deliveries: Array<{
      target: NotificationTarget;
      run: () => Promise<NotificationResult>;
    }> = [];

    if (targets.slackWebhookUrl) {
      const webhookUrl = targets.slackWebhookUrl;
      deliveries.push({
        target: 'slack',
        run: () =>
          sendSlackNotification(payload, {
            webhookUrl,
            timeoutMs: this.timeoutMs,
            fetchFn: this.fetchFn,
          }),
      });
    }

    if (targets.crmWebhookUrl) {
      const webhookUrl = targets.crmWebhookUrl;
      deliveries.push({
        target: 'crm',
        run: () =>
          sendCrmWebhookNotification(payload, {
            webhookUrl,
            timeoutMs: this.timeoutMs,
            fetchFn: this.fetchFn,
          }),
      });
    }

    if (deliveries.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(deliveries.map((delivery) => delivery.run()));

    return settled.map((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        return outcome.value;
      }
      return {
        target: deliveries[index].target,
        ok: false,
        error: toErrorMessage(outcome.reason),
      };
    });
  }
}

/**
 * Creates a {@link NotificationRouter} from validated application environment configuration.
 */
export function createNotificationRouterFromConfig(
  config: Pick<AppConfig, 'SLACK_WEBHOOK_URL' | 'CRM_WEBHOOK_URL' | 'REGIONAL_ROUTES'>,
  overrides: Pick<NotificationRouterOptions, 'timeoutMs' | 'fetchFn'> = {},
): NotificationRouter {
  return new NotificationRouter({
    slackWebhookUrl: config.SLACK_WEBHOOK_URL,
    crmWebhookUrl: config.CRM_WEBHOOK_URL,
    regionalRoutes: config.REGIONAL_ROUTES,
    timeoutMs: overrides.timeoutMs,
    fetchFn: overrides.fetchFn,
  });
}
