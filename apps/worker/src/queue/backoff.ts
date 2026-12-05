export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
}

/**
 * Exponential backoff with bounded jitter for outbox retries.
 * Attempt 1 -> ~baseDelayMs, attempt 2 -> ~2x, attempt 3 -> ~4x, capped at maxDelayMs.
 */
export function calculateBackoffMs(attempt: number, options: BackoffOptions = {}): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 60_000;
  const jitterRatio = options.jitterRatio ?? 0.25;
  const random = options.random ?? Math.random;

  const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (safeAttempt - 1));
  if (jitterRatio <= 0 || exponentialDelay <= 0) {
    return Math.round(exponentialDelay);
  }

  // Random factor in [1 - jitterRatio, 1 + jitterRatio]
  const u = Math.min(1, Math.max(0, random()));
  const factor = 1 + (u * 2 - 1) * jitterRatio;

  return Math.max(0, Math.round(exponentialDelay * factor));
}

export function computeNextAttemptAt(
  attempt: number,
  now: Date,
  options: BackoffOptions = {},
): Date {
  const delayMs = calculateBackoffMs(attempt, options);
  return new Date(now.getTime() + delayMs);
}
