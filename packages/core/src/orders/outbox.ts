import { ObjectId, type ClientSession } from 'mongodb';
import type { OutboxEventType } from '@fena/shared';
import type { Collections } from '../db/client';
import type { OutboxEventDoc } from '../db/types';

/**
 * One event per business fact per order: `dedupeKey` (unique index) makes a duplicate impossible
 * even if a code path ran twice (ADR-04).
 */
export function buildOutboxEvent(
  type: OutboxEventType,
  aggregateId: ObjectId,
  payload: Record<string, unknown>,
  now: Date,
): OutboxEventDoc {
  return {
    _id: new ObjectId(),
    type,
    aggregateId,
    payload,
    dedupeKey: `${type}:${aggregateId.toHexString()}`,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: now,
    lockedUntil: null,
    createdAt: now,
  };
}

/** Must be called with the SAME session as the business change (Transactional Outbox). */
export async function enqueueOutboxEvent(
  col: Collections,
  session: ClientSession,
  event: OutboxEventDoc,
): Promise<void> {
  await col.outbox.insertOne(event, { session });
}
