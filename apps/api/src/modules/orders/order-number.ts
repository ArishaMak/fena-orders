import { randomInt } from 'node:crypto';

/** No 0/O/1/I/L to keep numbers readable over the phone. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** Human-readable, e.g. FN-7K3M9Q2A. Uniqueness is guaranteed by a unique index plus retry. */
export function generateOrderNumber(): string {
  let id = '';
  for (let i = 0; i < 8; i++) id += ALPHABET[randomInt(ALPHABET.length)];
  return `FN-${id}`;
}
