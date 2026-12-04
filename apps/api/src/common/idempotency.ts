import { createHash } from 'node:crypto';
import { AppError } from '@fena/core';

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** `Idempotency-Key` is optional; when present it must be 8-128 safe characters. */
export function parseIdempotencyKey(header: string | string[] | undefined): string | undefined {
  if (header === undefined) return undefined;
  const value = Array.isArray(header) ? header[0] : header;
  if (value === undefined || !KEY_PATTERN.test(value)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Idempotency-Key must be 8-128 characters: letters, digits, . _ : -',
    );
  }
  return value;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/** Stable hash of a request: a replay with the same key but another payload must be rejected. */
export function fingerprint(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}
