import { describe, it, expect } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const baseValidEnv = {
  META_APP_SECRET: 'app-secret',
  META_VERIFY_TOKEN: 'verify-token',
  META_ACCESS_TOKEN: 'access-token',
  META_PHONE_NUMBER_ID: '1234567890',
  OPENAI_API_KEY: 'sk-test-key',
};

describe('loadEnv', () => {
  it('applies sensible defaults and treats empty optional values as undefined', () => {
    const config = loadEnv({
      ...baseValidEnv,
      PORT: '',
      SLACK_WEBHOOK_URL: '',
      CRM_WEBHOOK_URL: '',
      REGIONAL_ROUTES_JSON: '',
      TRANSCRIPT_RETENTION_DAYS: '',
    });

    expect(config.PORT).toBe(3000);
    expect(config.LLM_MODEL).toBe('gpt-4o-mini');
    expect(config.EMBEDDING_MODEL).toBe('text-embedding-3-small');
    expect(config.DB_PATH).toBe('./data/wa-agent.sqlite');
    expect(config.SLACK_WEBHOOK_URL).toBeUndefined();
    expect(config.CRM_WEBHOOK_URL).toBeUndefined();
    expect(config.REGIONAL_ROUTES_JSON).toBeUndefined();
    expect(config.REGIONAL_ROUTES).toEqual({});
    expect(config.TRANSCRIPT_RETENTION_DAYS).toBe(30);
  });

  it('parses REGIONAL_ROUTES_JSON and numeric overrides', () => {
    const routesJson = JSON.stringify({
      dubai: 'https://hooks.slack.com/services/T000/B000/DUBAI',
      uk: {
        slackWebhookUrl: 'https://hooks.slack.com/services/T000/B000/UK',
        crmWebhookUrl: 'https://crm.example.com/uk',
      },
    });

    const config = loadEnv({
      ...baseValidEnv,
      PORT: '8080',
      TRANSCRIPT_RETENTION_DAYS: '14',
      SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T000/B000/DEFAULT',
      CRM_WEBHOOK_URL: 'https://crm.example.com/default',
      REGIONAL_ROUTES_JSON: routesJson,
    });

    expect(config.PORT).toBe(8080);
    expect(config.TRANSCRIPT_RETENTION_DAYS).toBe(14);
    expect(config.REGIONAL_ROUTES).toEqual({
      dubai: 'https://hooks.slack.com/services/T000/B000/DUBAI',
      uk: {
        slackWebhookUrl: 'https://hooks.slack.com/services/T000/B000/UK',
        crmWebhookUrl: 'https://crm.example.com/uk',
      },
    });
  });

  it('throws when required secrets or invalid REGIONAL_ROUTES_JSON are provided', () => {
    expect(() => loadEnv({})).toThrow();
    expect(() =>
      loadEnv({
        ...baseValidEnv,
        REGIONAL_ROUTES_JSON: '{not-valid-json',
      }),
    ).toThrow(/REGIONAL_ROUTES_JSON/);
  });
});
