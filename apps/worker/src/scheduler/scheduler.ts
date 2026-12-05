import type { Logger } from '@fena/core';

export interface PeriodicJobOptions {
  name: string;
  intervalMs: number;
  run: () => Promise<unknown>;
  logger: Logger;
}

export interface PeriodicJob {
  start(): void;
  /** Stops scheduling and waits for a run that is already in flight (graceful shutdown). */
  stop(): Promise<void>;
}

/**
 * Runs `run` repeatedly. The next run is scheduled only after the previous one finished, so runs
 * of one job never overlap in a process, and an error is logged without killing the loop.
 */
export function createPeriodicJob({
  name,
  intervalMs,
  run,
  logger,
}: PeriodicJobOptions): PeriodicJob {
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> | undefined;
  let stopped = true;

  const schedule = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(tick, delay);
  };

  const tick = () => {
    timer = undefined;
    inFlight = (async () => {
      try {
        await run();
      } catch (err) {
        logger.error({ err, job: name }, 'job run failed');
      }
    })().finally(() => {
      inFlight = undefined;
      schedule(intervalMs);
    });
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      schedule(0);
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      await inFlight;
    },
  };
}
