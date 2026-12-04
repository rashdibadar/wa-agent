import { postWebhookJson } from './http.js';
import type {
  LeadNotificationPayload,
  NotificationAdapterOptions,
  NotificationResult,
} from './types.js';

export interface SlackTextObject {
  type: 'plain_text' | 'mrkdwn';
  text: string;
  emoji?: boolean;
}

export type SlackBlock =
  | {
      type: 'header';
      text: {
        type: 'plain_text';
        text: string;
        emoji?: boolean;
      };
    }
  | {
      type: 'section';
      text?: SlackTextObject;
      fields?: SlackTextObject[];
    };

export interface SlackWebhookPayload {
  text: string;
  blocks: SlackBlock[];
}

const MAX_RECENT_MESSAGES = 5;
const MAX_SECTION_TEXT_LENGTH = 2800;

function escapeSlackMrkdwn(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength - 3)}...`;
}

/**
 * Formats a captured lead or human-handoff notification into a Slack Block Kit webhook body.
 */
export function formatSlackPayload(payload: LeadNotificationPayload): SlackWebhookPayload {
  const { lead } = payload;
  const reason = payload.reason ?? lead.handoffReason ?? 'qualified_lead';
  const isHumanHandoff = reason === 'human_requested';
  const headerText = isHumanHandoff
    ? 'Human Handoff Requested (WhatsApp)'
    : 'New WhatsApp Lead';
  const displayName = lead.name ?? lead.waId;
  const regionLabel = lead.region ?? 'Unspecified';

  const blocks: SlackBlock[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: headerText,
        emoji: false,
      },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Name:*\n${escapeSlackMrkdwn(lead.name ?? 'Not provided')}` },
        { type: 'mrkdwn', text: `*Company:*\n${escapeSlackMrkdwn(lead.company ?? 'Not provided')}` },
        { type: 'mrkdwn', text: `*Email:*\n${escapeSlackMrkdwn(lead.email ?? 'Not provided')}` },
        { type: 'mrkdwn', text: `*WhatsApp ID:*\n${escapeSlackMrkdwn(lead.waId)}` },
        { type: 'mrkdwn', text: `*Region:*\n${escapeSlackMrkdwn(lead.region ?? 'Not provided')}` },
        {
          type: 'mrkdwn',
          text: `*Service Interest:*\n${escapeSlackMrkdwn(lead.serviceInterest ?? 'Not provided')}`,
        },
        { type: 'mrkdwn', text: `*Reason:*\n${escapeSlackMrkdwn(reason)}` },
        { type: 'mrkdwn', text: `*Lead ID:*\n${escapeSlackMrkdwn(lead.id)}` },
      ],
    },
  ];

  if (lead.projectSummary) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Project Summary:*\n${escapeSlackMrkdwn(
          truncateText(lead.projectSummary, MAX_SECTION_TEXT_LENGTH),
        )}`,
      },
    });
  }

  if (payload.conversationSummary) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Conversation Summary:*\n${escapeSlackMrkdwn(
          truncateText(payload.conversationSummary, MAX_SECTION_TEXT_LENGTH),
        )}`,
      },
    });
  }

  if (payload.recentMessages && payload.recentMessages.length > 0) {
    const excerpt = payload.recentMessages
      .slice(-MAX_RECENT_MESSAGES)
      .map((msg) => {
        const speaker = msg.role === 'user' ? 'Visitor' : 'Agent';
        return `• *${speaker}:* ${escapeSlackMrkdwn(msg.content)}`;
      })
      .join('\n');

    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Recent Messages:*\n${truncateText(excerpt, MAX_SECTION_TEXT_LENGTH)}`,
      },
    });
  }

  return {
    text: `${headerText}: ${escapeSlackMrkdwn(displayName)} (${escapeSlackMrkdwn(regionLabel)})`,
    blocks,
  };
}

/**
 * Sends a formatted lead notification to a Slack incoming webhook.
 */
export async function sendSlackNotification(
  payload: LeadNotificationPayload,
  options: NotificationAdapterOptions,
): Promise<NotificationResult> {
  const body = formatSlackPayload(payload);
  return postWebhookJson('slack', body, options);
}
