import { AgentOrchestrator } from './agent/orchestrator.js';
import { OpenAiEmbeddingClient } from './ai/embeddings.js';
import { OpenAiLlmClient } from './ai/llm.js';
import { loadEnv } from './config/env.js';
import { openDatabase } from './db/sqlite.js';
import { startRetentionJob } from './jobs/retention.js';
import { createNotificationRouterFromConfig } from './notifications/router.js';
import { SqliteAgentRepository } from './repositories/sqlite-repo.js';
import { buildServer } from './server.js';
import { MetaWhatsAppClient } from './whatsapp/client.js';

async function main(): Promise<void> {
  const config = loadEnv();
  const db = openDatabase(config.DB_PATH);
  const repository = new SqliteAgentRepository(db);

  const whatsapp = new MetaWhatsAppClient({
    phoneNumberId: config.META_PHONE_NUMBER_ID,
    accessToken: config.META_ACCESS_TOKEN,
  });

  const embeddings = new OpenAiEmbeddingClient({
    apiKey: config.OPENAI_API_KEY,
    model: config.EMBEDDING_MODEL,
  });

  const llm = new OpenAiLlmClient({
    apiKey: config.OPENAI_API_KEY,
    model: config.LLM_MODEL,
  });

  const notifier = createNotificationRouterFromConfig(config);

  const orchestrator = new AgentOrchestrator({
    repository,
    whatsapp,
    embeddings,
    llm,
    notifier,
  });

  const app = buildServer({
    verifyToken: config.META_VERIFY_TOKEN,
    appSecret: config.META_APP_SECRET,
    orchestrator,
  });

  const retentionJob = startRetentionJob({
    repository,
    retentionDays: config.TRANSCRIPT_RETENTION_DAYS,
    logger: {
      info: (msg) => app.log.info(msg),
      error: (err, msg) => app.log.error({ err }, msg),
    },
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    let exitCode = 0;
    try {
      app.log.info({ signal }, 'Shutting down WhatsApp agent server');
      retentionJob.stop();
      await app.close();
    } catch (error: unknown) {
      exitCode = 1;
      app.log.error({ err: error }, 'Error during server shutdown');
    } finally {
      try {
        db.close();
      } catch (dbError: unknown) {
        exitCode = 1;
        app.log.error({ err: dbError }, 'Error closing SQLite database');
      }
      process.exit(exitCode);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: config.PORT, host: '0.0.0.0' });
}

main().catch((error: unknown) => {
  console.error('Fatal error starting Crowd WhatsApp agent:', error);
  process.exit(1);
});
