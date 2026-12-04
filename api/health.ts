import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv } from '../src/config/env.js';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const config = loadEnv();
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      status: 'ok',
      database: config.DATABASE_URL ? 'postgres' : 'sqlite',
    }),
  );
}
