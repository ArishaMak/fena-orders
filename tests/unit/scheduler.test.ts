import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '@fena/core';
import { createPeriodicJob } from '../../apps/worker/src/scheduler/scheduler';
import { sleep } from '../helpers/wait';

const logger = () =>
  ({ error: vi.fn() }) as unknown as Logger & { error: ReturnType<typeof vi.fn> };

describe('createPeriodicJob', () => {
  it('runs repeatedly until stopped, and not afterwards', async () => {
    let runs = 0;
    const job = createPeriodicJob({
      name: 't',
      intervalMs: 10,
      run: async () => void runs++,
      logger: logger(),
    });
    job.start();
    await sleep(120);
    await job.stop();
    const atStop = runs;
    expect(atStop).toBeGreaterThanOrEqual(3);
    await sleep(60);
    expect(runs).toBe(atStop);
  });

  it('never overlaps runs of the same job, even when a run is slower than the interval', async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    const job = createPeriodicJob({
      name: 't',
      intervalMs: 5,
      logger: logger(),
      run: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await sleep(25);
        active--;
        runs++;
      },
    });
    job.start();
    await sleep(150);
    await job.stop();
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(maxActive).toBe(1);
  });

  it('survives a failing run: logs the error and keeps going', async () => {
    const log = logger();
    let runs = 0;
    const job = createPeriodicJob({
      name: 'flaky',
      intervalMs: 5,
      logger: log,
      run: async () => {
        runs++;
        if (runs <= 2) throw new Error('boom');
      },
    });
    job.start();
    await sleep(100);
    await job.stop();
    expect(runs).toBeGreaterThan(3);
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  it('stop() waits for the run that is in flight (graceful shutdown)', async () => {
    let finished = false;
    const job = createPeriodicJob({
      name: 'slow',
      intervalMs: 1000,
      logger: logger(),
      run: async () => {
        await sleep(80);
        finished = true;
      },
    });
    job.start();
    await sleep(20); // run has started
    await job.stop();
    expect(finished).toBe(true);
  });

  it('start() is idempotent and stop() can be called twice', async () => {
    let runs = 0;
    const job = createPeriodicJob({
      name: 't',
      intervalMs: 1000,
      run: async () => void runs++,
      logger: logger(),
    });
    job.start();
    job.start();
    await sleep(40);
    await job.stop();
    await job.stop();
    expect(runs).toBe(1);
  });
});
