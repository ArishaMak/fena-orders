import type { WorkerLogger } from '../queue/outbox.consumer';
import type { ExpireOrdersRunResult } from './expireOrders.job';

export interface ExpirySchedulerOptions {
  intervalSeconds?: number;
  now?: () => Date;
  logger?: WorkerLogger;
}

export interface ExpiryScheduler {
  runOnce(now?: Date): Promise<ExpireOrdersRunResult>;
  start(): void;
  stop(): Promise<void>;
}

const noopLogger: WorkerLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

export function createExpiryScheduler(
  runExpireOrders: (now?: Date) => Promise<ExpireOrdersRunResult>,
  options: ExpirySchedulerOptions = {},
): ExpiryScheduler {
  const intervalMs = Math.max(100, (options.intervalSeconds ?? 30) * 1000);
  const nowFn = options.now ?? (() => new Date());
  const log = options.logger ?? noopLogger;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let activeRun: Promise<void> | null = null;

  async function runOnce(overrideNow?: Date): Promise<ExpireOrdersRunResult> {
    const result = await runExpireOrders(overrideNow ?? nowFn());
    if (result.expiredCount > 0) {
      log.info(
        {
          scanned: result.scanned,
          expiredCount: result.expiredCount,
          expiredOrderIds: result.expiredOrderIds,
        },
        'Expired unpaid orders past deadline',
      );
    }
    return result;
  }

  const scheduleNext = () => {
    if (!running) return;
    timer = setTimeout(() => {
      activeRun = (async () => {
        try {
          await runOnce();
        } catch (err: unknown) {
          log.error({ err }, 'Error while running order expiry scheduler');
        } finally {
          scheduleNext();
        }
      })();
    }, intervalMs);
  };

  return {
    runOnce,
    start(): void {
      if (running) return;
      running = true;
      scheduleNext();
    },
    async stop(): Promise<void> {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeRun) {
        await activeRun;
      }
    },
  };
}
