import { z } from 'zod';

const regionalRouteValueSchema = z.union([
  z.string().url(),
  z.object({
    slackWebhookUrl: z.string().url().optional(),
    crmWebhookUrl: z.string().url().optional(),
  }),
]);

export type RegionalRouteTarget = z.infer<typeof regionalRouteValueSchema>;
export type RegionalRoutesMap = Record<string, RegionalRouteTarget>;

const regionalRoutesMapSchema = z.record(z.string().min(1), regionalRouteValueSchema);

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

const optionalUrlSchema = z.preprocess(emptyToUndefined, z.string().url().optional());

const envSchema = z.object({
  PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(65535).default(3000),
  ),
  META_APP_SECRET: z.string().min(1, 'META_APP_SECRET is required'),
  META_VERIFY_TOKEN: z.string().min(1, 'META_VERIFY_TOKEN is required'),
  META_ACCESS_TOKEN: z.string().min(1, 'META_ACCESS_TOKEN is required'),
  META_PHONE_NUMBER_ID: z.string().min(1, 'META_PHONE_NUMBER_ID is required'),
  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY is required'),
  LLM_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('gpt-4o-mini')),
  EMBEDDING_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default('text-embedding-3-small'),
  ),
  DB_PATH: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default('./data/wa-agent.sqlite'),
  ),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  DATABASE_URL_UNPOOLED: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  SLACK_WEBHOOK_URL: optionalUrlSchema,
  CRM_WEBHOOK_URL: optionalUrlSchema,
  REGIONAL_ROUTES_JSON: z.preprocess(emptyToUndefined, z.string().optional()),
  TRANSCRIPT_RETENTION_DAYS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(30),
  ),
});

export interface AppConfig {
  PORT: number;
  META_APP_SECRET: string;
  META_VERIFY_TOKEN: string;
  META_ACCESS_TOKEN: string;
  META_PHONE_NUMBER_ID: string;
  OPENAI_API_KEY: string;
  LLM_MODEL: string;
  EMBEDDING_MODEL: string;
  DB_PATH: string;
  DATABASE_URL?: string;
  DATABASE_URL_UNPOOLED?: string;
  SLACK_WEBHOOK_URL?: string;
  CRM_WEBHOOK_URL?: string;
  REGIONAL_ROUTES_JSON?: string;
  REGIONAL_ROUTES: RegionalRoutesMap;
  TRANSCRIPT_RETENTION_DAYS: number;
}

function parseRegionalRoutes(rawJson: string | undefined): RegionalRoutesMap {
  if (!rawJson) {
    return {};
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON';
    throw new Error(`Invalid REGIONAL_ROUTES_JSON: ${message}`);
  }

  return regionalRoutesMapSchema.parse(parsedJson);
}

/**
 * Validates environment variables and returns a strongly-typed application configuration.
 */
export function loadEnv(
  raw: Record<string, string | undefined> = process.env,
): AppConfig {
  const parsed = envSchema.parse(raw);
  const REGIONAL_ROUTES = parseRegionalRoutes(parsed.REGIONAL_ROUTES_JSON);

  return {
    PORT: parsed.PORT,
    META_APP_SECRET: parsed.META_APP_SECRET,
    META_VERIFY_TOKEN: parsed.META_VERIFY_TOKEN,
    META_ACCESS_TOKEN: parsed.META_ACCESS_TOKEN,
    META_PHONE_NUMBER_ID: parsed.META_PHONE_NUMBER_ID,
    OPENAI_API_KEY: parsed.OPENAI_API_KEY,
    LLM_MODEL: parsed.LLM_MODEL,
    EMBEDDING_MODEL: parsed.EMBEDDING_MODEL,
    DB_PATH: parsed.DB_PATH,
    DATABASE_URL: parsed.DATABASE_URL,
    DATABASE_URL_UNPOOLED: parsed.DATABASE_URL_UNPOOLED,
    SLACK_WEBHOOK_URL: parsed.SLACK_WEBHOOK_URL,
    CRM_WEBHOOK_URL: parsed.CRM_WEBHOOK_URL,
    REGIONAL_ROUTES_JSON: parsed.REGIONAL_ROUTES_JSON,
    REGIONAL_ROUTES,
    TRANSCRIPT_RETENTION_DAYS: parsed.TRANSCRIPT_RETENTION_DAYS,
  };
}
