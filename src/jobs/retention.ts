import type { AgentRepository } from '../repositories/types.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_INTERVAL_MS = MS_PER_DAY;

export interface RetentionSweepLogger {
  info?: (msg: string) => void;
  error?: (err: unknown, msg: string) => void;
}

export interface RetentionJobOptions {
  repository: Pick<AgentRepository, 'purgeOldMessages'>;
  retentionDays: number;
  intervalMs?: number;
  logger?: RetentionSweepLogger;
}

export interface RetentionJobHandle {
  runNow: () => Promise<number>;
  stop: () => void;
}

/**
 * Purges transcript messages older than `retentionDays` relative to `now`.
 */
export async function runRetentionSweep(
  repository: Pick<AgentRepository, 'purgeOldMessages'>,
  retentionDays: number,
  now: Date = new Date(),
): Promise<number> {
  const cutoffIso = new Date(now.getTime() - retentionDays * MS_PER_DAY).toISOString();
  return repository.purgeOldMessages(cutoffIso);
}

/**
 * Runs an initial transcript retention sweep and schedules periodic sweeps.
 */
export function startRetentionJob(options: RetentionJobOptions): RetentionJobHandle {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;

  const runNow = async (): Promise<number> => {
    try {
      const purged = await runRetentionSweep(options.repository, options.retentionDays);
      if (purged > 0) {
        options.logger?.info?.(`Purged ${purged} expired transcript message(s)`);
      }
      return purged;
    } catch (error) {
      options.logger?.error?.(error, 'Transcript retention sweep failed');
      return 0;
    }
  };

  void runNow();

  const timer = setInterval(() => {
    void runNow();
  }, intervalMs);
  timer.unref();

  return {
    runNow,
    stop: () => {
      clearInterval(timer);
    },
  };
}
