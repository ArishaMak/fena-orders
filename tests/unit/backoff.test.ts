import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { computeBackoffMs } from '../../apps/worker/src/queue/backoff';

const policy = { baseMs: 30_000, factor: 4, maxMs: 3_600_000 };

describe('computeBackoffMs', () => {
  it('grows exponentially (x4) and is capped, at the upper end of the jitter range', () => {
    const upper = [1, 2, 3, 4, 5, 6].map((a) => computeBackoffMs(a, policy, () => 1));
    expect(upper).toEqual([30_000, 120_000, 480_000, 1_920_000, 3_600_000, 3_600_000]);
  });

  it('never goes below half of the exponential value (the provider always gets time to recover)', () => {
    const lower = [1, 2, 3, 4, 5].map((a) => computeBackoffMs(a, policy, () => 0));
    expect(lower).toEqual([15_000, 60_000, 240_000, 960_000, 1_800_000]);
  });

  it('is deterministic for a given random source', () => {
    expect(computeBackoffMs(3, policy, () => 0.5)).toBe(computeBackoffMs(3, policy, () => 0.5));
  });

  it('property: always within [exp/2, exp] and never above the cap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (attempt, r) => {
          const exp = Math.min(policy.maxMs, policy.baseMs * policy.factor ** (attempt - 1));
          const d = computeBackoffMs(attempt, policy, () => r);
          expect(d).toBeGreaterThanOrEqual(Math.floor(exp / 2));
          expect(d).toBeLessThanOrEqual(exp);
          expect(d).toBeLessThanOrEqual(policy.maxMs);
        },
      ),
    );
  });

  it('spreads retries: different random draws give different delays (no thundering herd)', () => {
    const delays = new Set(
      [0, 0.25, 0.5, 0.75, 1].map((r) => computeBackoffMs(3, policy, () => r)),
    );
    expect(delays.size).toBe(5);
  });

  it('rejects invalid attempt numbers', () => {
    for (const a of [0, -1, 1.5, Number.NaN])
      expect(() => computeBackoffMs(a, policy)).toThrow(RangeError);
  });
});
