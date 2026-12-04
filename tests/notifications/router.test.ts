import { describe, it, expect, vi } from 'vitest';
import {
  NotificationRouter,
  createNotificationRouterFromConfig,
} from '../../src/notifications/router.js';
import type { LeadNotificationPayload } from '../../src/notifications/types.js';
import type { LeadRecord } from '../../src/repositories/types.js';

function makeLead(overrides: Partial<LeadRecord> = {}): LeadRecord {
  return {
    id: 'lead-123',
    waId: '447700900123',
    name: 'Alex Morgan',
    company: 'Acme Ventures',
    email: 'alex@acme.example',
    region: 'dubai',
    serviceInterest: 'Digital Marketing & Performance',
    projectSummary: 'Launching a regional brand campaign in Q2.',
    status: 'submitted',
    handoffReason: 'qualified_lead',
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:05:00.000Z',
    submittedAt: '2026-12-04T10:05:00.000Z',
    ...overrides,
  };
}

function makePayload(overrides: Partial<LeadNotificationPayload> = {}): LeadNotificationPayload {
  return {
    lead: makeLead(),
    reason: 'qualified_lead',
    conversationSummary: 'Visitor asked about Dubai office and performance marketing.',
    ...overrides,
  };
}

describe('NotificationRouter', () => {
  const defaultSlackUrl = 'https://hooks.slack.com/services/T000/B000/DEFAULT';
  const dubaiSlackUrl = 'https://hooks.slack.com/services/T000/B000/DUBAI';
  const ukSlackUrl = 'https://hooks.slack.com/services/T000/B000/UK';
  const defaultCrmUrl = 'https://crm.example.com/webhooks/default';
  const ukCrmUrl = 'https://crm.example.com/webhooks/uk';

  it('routes to region-specific Slack webhook when region matches REGIONAL_ROUTES and falls back to default', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const router = createNotificationRouterFromConfig(
      {
        SLACK_WEBHOOK_URL: defaultSlackUrl,
        CRM_WEBHOOK_URL: defaultCrmUrl,
        REGIONAL_ROUTES: {
          dubai: dubaiSlackUrl,
          uk: {
            slackWebhookUrl: ukSlackUrl,
            crmWebhookUrl: ukCrmUrl,
          },
        },
      },
      { fetchFn: fetchMock },
    );

    // 1. String route match (case-insensitive / trimmed)
    const dubaiResults = await router.notify(makePayload({ lead: makeLead({ region: ' Dubai ' }) }));
    expect(dubaiResults).toEqual([
      { target: 'slack', ok: true, statusCode: 200 },
      { target: 'crm', ok: true, statusCode: 200 },
    ]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      dubaiSlackUrl,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      defaultCrmUrl,
      expect.objectContaining({ method: 'POST' }),
    );

    fetchMock.mockClear();

    // 2. Object route match overrides both Slack and CRM
    const ukResults = await router.notify(makePayload({ lead: makeLead({ region: 'uk' }) }));
    expect(ukResults).toEqual([
      { target: 'slack', ok: true, statusCode: 200 },
      { target: 'crm', ok: true, statusCode: 200 },
    ]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      ukSlackUrl,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      ukCrmUrl,
      expect.objectContaining({ method: 'POST' }),
    );

    fetchMock.mockClear();

    // 3. Unmatched or null region falls back to default webhooks
    const fallbackResults = await router.notify(makePayload({ lead: makeLead({ region: 'sydney' }) }));
    expect(fallbackResults).toEqual([
      { target: 'slack', ok: true, statusCode: 200 },
      { target: 'crm', ok: true, statusCode: 200 },
    ]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      defaultSlackUrl,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      defaultCrmUrl,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('isolates adapter HTTP 500 failure and resolves with per-target statuses without throwing', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === defaultSlackUrl) {
        return new Response('invalid_payload', { status: 500, statusText: 'Internal Server Error' });
      }
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    });

    const router = new NotificationRouter({
      slackWebhookUrl: defaultSlackUrl,
      crmWebhookUrl: defaultCrmUrl,
      fetchFn: fetchMock,
    });

    const results = await router.notify(makePayload({ lead: makeLead({ region: null }) }));

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      target: 'slack',
      ok: false,
      statusCode: 500,
    });
    expect(results[0].error).toMatch(/500/);
    expect(results[1]).toEqual({
      target: 'crm',
      ok: true,
      statusCode: 200,
    });
  });

  it('isolates network errors and timeouts without throwing', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === defaultSlackUrl) {
        throw new DOMException('The operation timed out.', 'TimeoutError');
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    });

    const router = new NotificationRouter({
      slackWebhookUrl: defaultSlackUrl,
      crmWebhookUrl: defaultCrmUrl,
      fetchFn: fetchMock,
    });

    const results = await router.notify(makePayload({ lead: makeLead({ region: null }) }));

    expect(results).toEqual([
      {
        target: 'slack',
        ok: false,
        error: 'The operation timed out.',
      },
      {
        target: 'crm',
        ok: true,
        statusCode: 202,
      },
    ]);
  });

  it('sends formatted Slack and CRM JSON payloads with an AbortSignal timeout', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('ok', { status: 200 }),
    );

    const router = new NotificationRouter({
      slackWebhookUrl: defaultSlackUrl,
      crmWebhookUrl: defaultCrmUrl,
      fetchFn: fetchMock,
    });

    await router.notify(
      makePayload({
        recentMessages: [
          {
            role: 'user',
            content: 'We need help with a campaign in Dubai',
            createdAt: '2026-12-04T10:01:00.000Z',
          },
        ],
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [, slackInit] = fetchMock.mock.calls[0];
    expect(slackInit?.signal).toBeInstanceOf(AbortSignal);
    expect(slackInit?.headers).toEqual({ 'Content-Type': 'application/json' });
    const slackBody = JSON.parse(String(slackInit?.body)) as {
      text: string;
      blocks: Array<{ type: string }>;
    };
    expect(slackBody.text).toContain('Alex Morgan');
    expect(Array.isArray(slackBody.blocks)).toBe(true);

    const [, crmInit] = fetchMock.mock.calls[1];
    expect(crmInit?.signal).toBeInstanceOf(AbortSignal);
    expect(crmInit?.headers).toEqual({ 'Content-Type': 'application/json' });
    const crmBody = JSON.parse(String(crmInit?.body)) as {
      event: string;
      reason: string;
      lead: LeadRecord;
      recentMessages?: unknown[];
    };
    expect(crmBody.event).toBe('lead.submitted');
    expect(crmBody.reason).toBe('qualified_lead');
    expect(crmBody.lead.id).toBe('lead-123');
    expect(crmBody.recentMessages).toHaveLength(1);
  });

  it('returns an empty array when no notification targets are configured', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const router = new NotificationRouter({ fetchFn: fetchMock });

    const results = await router.notify(makePayload());

    expect(results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('formats human handoff events and escapes Slack mrkdwn special characters', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('ok', { status: 200 }),
    );

    const router = new NotificationRouter({
      slackWebhookUrl: defaultSlackUrl,
      crmWebhookUrl: defaultCrmUrl,
      regionalRoutes: {
        emea: { crmWebhookUrl: 'https://crm.example.com/emea' },
      },
      fetchFn: fetchMock,
    });

    const results = await router.notify(
      makePayload({
        reason: 'human_requested',
        lead: makeLead({
          name: null,
          company: 'R&D <Alpha>',
          email: null,
          region: 'emea',
          projectSummary: null,
          handoffReason: 'human_requested',
        }),
        conversationSummary: undefined,
      }),
    );

    expect(results).toEqual([
      { target: 'slack', ok: true, statusCode: 200 },
      { target: 'crm', ok: true, statusCode: 200 },
    ]);

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      defaultSlackUrl,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://crm.example.com/emea',
      expect.objectContaining({ method: 'POST' }),
    );

    const slackBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      text: string;
      blocks: Array<{ type: string; fields?: Array<{ text: string }> }>;
    };
    expect(slackBody.text).toContain('Human Handoff Requested (WhatsApp): 447700900123 (emea)');
    const companyField = slackBody.blocks[1].fields?.find((f) => f.text.includes('*Company:*'));
    expect(companyField?.text).toContain('R&amp;D &lt;Alpha&gt;');

    const crmBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as {
      event: string;
      reason: string;
    };
    expect(crmBody.event).toBe('lead.handoff');
    expect(crmBody.reason).toBe('human_requested');
  });
});
