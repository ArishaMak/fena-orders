export interface BackoffPolicy {
  baseMs: number;
  factor: number;
  maxMs: number;
}

/**
 * Delay before retry number `attempt` (1 = first failure), exponential with "equal jitter":
 * the exponential value is capped, then the result is drawn uniformly from [exp/2, exp].
 *
 * Why jitter: after an outage every failed event would otherwise retry at the same instant and
 * hammer the provider again (thundering herd). Why keep half of it fixed: a floor guarantees the
 * provider actually gets time to recover. `random` is injectable for deterministic tests.
 */
export function computeBackoffMs(
  attempt: number,
  policy: BackoffPolicy,
  random: () => number = Math.random,
): number {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError(`attempt must be an integer >= 1, got ${attempt}`);
  }
  const exp = Math.min(policy.maxMs, policy.baseMs * policy.factor ** (attempt - 1));
  const half = exp / 2;
  return Math.round(half + random() * half);
}
