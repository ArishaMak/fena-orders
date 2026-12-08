import { useRef } from 'react';

const newKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * One key per distinct checkout content. Retrying the SAME request (double click, flaky
 * network) reuses the key, so the server can return the original order instead of creating a
 * second one; changing the cart or coupon yields a fresh key, so it is never a "reused key with a
 * different request" error.
 */
export function useIdempotencyKey(fingerprint: string): string {
  const ref = useRef<{ fingerprint: string; key: string } | null>(null);
  if (ref.current === null || ref.current.fingerprint !== fingerprint) {
    ref.current = { fingerprint, key: newKey() };
  }
  return ref.current.key;
}
